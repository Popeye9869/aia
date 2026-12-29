use std::{fs, io::Write, os::unix::fs::MetadataExt, path::Path};

use anyhow::{Context, Result, ensure};

use crate::{
    adapters::{Adapter, Input, Registry},
    archive::{Archive, Batch},
    model::Source,
    render::single_line,
};

#[derive(Default)]
struct Progress {
    seen: usize,
    added: usize,
    skipped: usize,
    errors: usize,
    problem: String,
}

impl Progress {
    fn error(&mut self, error: anyhow::Error) {
        self.errors += 1;
        self.problem = single_line(&format!("{error:#}"))
            .chars()
            .take(300)
            .collect();
    }

    fn state(&self) -> &'static str {
        if self.errors == 0 {
            "ok"
        } else if self.seen > 0 || self.skipped > 0 {
            "partial"
        } else {
            "failed"
        }
    }

    fn detail(&self) -> String {
        format!(
            "seen={} added={} skipped={} errors={} {}",
            self.seen, self.added, self.skipped, self.errors, self.problem
        )
        .trim_end()
        .to_owned()
    }
}

fn stamp(path: &Path, version: &str) -> Result<String> {
    let m = fs::metadata(path)?;
    ensure!(m.is_file(), "input is no longer a regular file");
    Ok(format!(
        "{version}:{}:{}:{}:{}:{}:{}:{}",
        m.dev(),
        m.ino(),
        m.size(),
        m.mtime(),
        m.mtime_nsec(),
        m.ctime(),
        m.ctime_nsec()
    ))
}

struct Scanner<'a> {
    db: &'a mut Archive,
    source: &'a Source,
    full: bool,
    progress: Progress,
}

impl Scanner<'_> {
    fn commit(&mut self, version: &str, batch: Batch) -> Result<()> {
        let (seen, added) = self.db.save(&self.source.name, version, batch)?;
        self.progress.seen += seen;
        self.progress.added += added;
        Ok(())
    }

    fn run(&mut self, registry: &Registry) -> Result<()> {
        let adapter = registry
            .get(&self.source.plugin)
            .with_context(|| format!("missing plugin {}", self.source.plugin))?;
        let info = adapter.info()?;
        for input in adapter.inputs(Path::new(&self.source.path))? {
            if let Err(error) = input.and_then(|input| {
                let path = match &input {
                    Input::File(p) | Input::Direct(p) => p,
                };
                self.scan(
                    adapter.as_ref(),
                    &info.version,
                    path,
                    matches!(input, Input::File(_)),
                )
                .with_context(|| path.display().to_string())
            }) {
                self.progress.error(error);
            }
        }
        Ok(())
    }

    fn scan(
        &mut self,
        adapter: &dyn Adapter,
        version: &str,
        path: &Path,
        cacheable: bool,
    ) -> Result<()> {
        let name = &self.source.name;
        let before = if cacheable {
            let value = stamp(path, version)?;
            if !self.full && self.db.unchanged(name, path, &value)? {
                self.progress.skipped += 1;
                return Ok(());
            }
            Some(value)
        } else {
            None
        };

        let previous_errors = self.progress.errors;
        let mut batch = Batch::default();
        let result = adapter.scan(path, &mut |record| {
            if let Err(error) = record.and_then(|record| batch.push(record)) {
                self.progress
                    .error(error.context(path.display().to_string()));
            }
            if batch.full() {
                self.commit(version, std::mem::take(&mut batch))?;
            }
            Ok(())
        });
        // A truncated stream may still have yielded complete independent conversations.
        self.commit(version, batch)?;
        result?;

        // A checkpoint is valid only after all snapshots AND their indexes are durable.
        // A crash in between just replays the input through the unique constraint.
        if let Some(before) = before
            && previous_errors == self.progress.errors
        {
            ensure!(
                stamp(path, version)? == before,
                "file changed during scan, retry sync"
            );
            self.db.remember(name, path, &before)?;
        }
        Ok(())
    }
}

pub fn sync(
    db: &mut Archive,
    registry: &Registry,
    name: Option<&str>,
    full: bool,
    out: &mut dyn Write,
) -> Result<bool> {
    let sources = db.sources(name)?;
    ensure!(!sources.is_empty(), "no matching source");
    let mut ok = true;
    for source in sources {
        db.state(&source.name, "running", None)?;
        let mut scanner = Scanner {
            db,
            source: &source,
            full,
            progress: Progress::default(),
        };
        if let Err(error) = scanner.run(registry) {
            scanner.progress.error(error);
        }
        let progress = scanner.progress;
        let detail = progress.detail();
        db.state(&source.name, progress.state(), Some(&detail))?;
        writeln!(
            out,
            "{} {} {}",
            single_line(&source.name),
            progress.state(),
            detail
        )?;
        ok &= progress.errors == 0;
    }
    Ok(ok)
}
