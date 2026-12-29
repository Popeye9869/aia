//! The registry is the only place that names built-in sources.
//! Neither the adapters nor the executable protocol have access to the database.
mod chatgpt;
mod claude;
mod codex;
mod external;
mod web;

use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{BufRead, BufReader, Read},
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    time::Duration,
};

use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use walkdir::WalkDir;

use crate::model::{Conversation, spaced_json};

#[derive(Serialize, Deserialize)]
pub struct Info {
    protocol: u32,
    pub version: String,
    scope: String,
}

impl Info {
    fn local(scope: &str) -> Self {
        Self {
            protocol: 1,
            version: env!("CARGO_PKG_VERSION").into(),
            scope: scope.into(),
        }
    }
}

pub enum Input {
    // Local files can be skipped if both the file and adapter are unchanged.
    File(PathBuf),
    // An executable may use its argument as a config file, directory or other handle.
    Direct(PathBuf),
}

pub type Emit<'a> = dyn FnMut(Result<Conversation>) -> Result<()> + 'a;

pub trait Adapter {
    fn info(&self) -> Result<Info>;
    fn inputs(&self, root: &Path) -> Result<Vec<Result<Input>>>;
    fn scan(&self, path: &Path, emit: &mut Emit<'_>) -> Result<()>;
}

pub type Registry = BTreeMap<String, Box<dyn Adapter>>;

pub fn discover(dir: &Path, timeout: Duration) -> Result<Registry> {
    let mut plugins = Registry::new();
    plugins.insert("codex".into(), Box::new(codex::Codex));
    plugins.insert("chatgpt".into(), Box::new(chatgpt::ChatGpt));
    plugins.insert("claude-code".into(), Box::new(claude::ClaudeCode));
    plugins.insert("web".into(), Box::new(web::Web));

    if dir.try_exists()? {
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if name.starts_with('.') || name.chars().any(char::is_control) {
                continue;
            }
            let path = entry.path();
            if path
                .metadata()
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
            {
                plugins
                    .entry(name)
                    .or_insert_with(|| Box::new(external::External { path, timeout }));
            }
        }
    }
    Ok(plugins)
}

fn files(root: &Path, depth: usize, matches: impl Fn(&str) -> bool) -> Result<Vec<Result<Input>>> {
    let meta = root
        .metadata()
        .with_context(|| format!("cannot access {}", root.display()))?;
    if meta.is_file() {
        return Ok(vec![Ok(Input::File(root.to_owned()))]);
    }
    ensure!(meta.is_dir(), "expected file or directory");
    let mut files = Vec::new();
    for entry in WalkDir::new(root).max_depth(depth).sort_by_file_name() {
        match entry {
            Err(e) => files.push(Err(e.into())),
            Ok(item)
                if item.file_type().is_file() && matches(&item.file_name().to_string_lossy()) =>
            {
                files.push(Ok(Input::File(item.into_path())));
            }
            _ => {}
        }
    }
    ensure!(
        !files.is_empty(),
        "no matching session files in {}",
        root.display()
    );
    Ok(files)
}

fn json_lines(path: &Path, compressed: bool) -> Result<Vec<Value>> {
    let file = File::open(path)?;
    let input: Box<dyn Read> = if compressed {
        Box::new(zstd::Decoder::new(file)?)
    } else {
        Box::new(file)
    };
    let mut rows = Vec::new();
    for (i, line) in BufReader::new(input).lines().enumerate() {
        let line = line?;
        if !line.trim().is_empty() {
            rows.push(
                serde_json::from_str(&line)
                    .with_context(|| format!("invalid or incomplete JSONL line {}", i + 1))?,
            );
        }
    }
    ensure!(!rows.is_empty(), "empty session");
    Ok(rows)
}

fn text_blocks(parts: &[Value]) -> Result<String> {
    let mut text = Vec::with_capacity(parts.len());
    for block in parts {
        text.push(
            match block
                .get("text")
                .and_then(Value::as_str)
                .or_else(|| block.as_str())
            {
                Some(s) => s.to_owned(),
                None => spaced_json(block)?,
            },
        );
    }
    Ok(text.join("\n"))
}
