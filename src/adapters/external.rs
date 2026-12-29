use std::{
    fs::File,
    io::{BufRead, BufReader, Seek},
    os::unix::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use anyhow::{Context, Result, bail, ensure};
use rustix::process::{Pid, Signal, kill_process_group};
use serde_json::Value;

use super::{Adapter, Emit, Info, Input};
use crate::model::Conversation;

pub struct External {
    pub path: PathBuf,
    pub timeout: Duration,
}

impl External {
    // Spool to a private anonymous file so nonzero exits cannot publish partial output.
    // This also avoids deadlock on filled stdout/stderr pipes.
    fn run(&self, action: &str, path: Option<&Path>) -> Result<File> {
        let mut output = tempfile::tempfile()?;
        let mut child = Command::new(&self.path)
            .arg(action)
            .args(path)
            .stdin(Stdio::null())
            .stdout(output.try_clone()?)
            .stderr(Stdio::null())
            .process_group(0)
            .spawn()
            .context("could not launch plugin")?;
        let start = Instant::now();
        loop {
            if let Some(status) = child.try_wait()? {
                ensure!(status.success(), "plugin {action} exited with {status}");
                break;
            }
            if start.elapsed() >= self.timeout {
                let _ = kill_process_group(Pid::from_child(&child), Signal::KILL);
                let _ = child.kill();
                let _ = child.wait();
                bail!("plugin {action} timed out");
            }
            thread::sleep(Duration::from_millis(10));
        }
        output.rewind()?;
        Ok(output)
    }
}

impl Adapter for External {
    fn info(&self) -> Result<Info> {
        let output = self.run("info", None)?;
        ensure!(
            output.metadata()?.len() <= 65536,
            "plugin info exceeds 64 KiB"
        );
        let info: Info = serde_json::from_reader(BufReader::new(output))?;
        ensure!(
            info.protocol == 1,
            "incompatible protocol {}",
            info.protocol
        );
        ensure!(
            !info.version.is_empty() && !info.scope.is_empty(),
            "missing plugin version or scope"
        );
        Ok(info)
    }

    fn inputs(&self, root: &Path) -> Result<Vec<Result<Input>>> {
        Ok(vec![Ok(Input::Direct(root.to_owned()))])
    }

    fn scan(&self, path: &Path, emit: &mut Emit<'_>) -> Result<()> {
        let output = self.run("scan", Some(path))?;
        for (i, line) in BufReader::new(output).split(b'\n').enumerate() {
            emit(decode(&line?).with_context(|| format!("plugin line {}", i + 1)))?;
        }
        Ok(())
    }
}

fn decode(line: &[u8]) -> Result<Conversation> {
    let obj: Value = serde_json::from_slice(line)?;
    if let Some(error) = obj.get("error") {
        bail!("{}", error.as_str().unwrap_or("plugin reported an error"));
    }
    Ok(serde_json::from_slice(line)?)
}
