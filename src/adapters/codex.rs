use std::path::Path;

use anyhow::{Context, Result, ensure};
use serde_json::Value;

use super::{Adapter, Emit, Info, Input, files, json_lines, text_blocks};
use crate::model::{Conversation, Event, spaced_json};

pub struct Codex;

impl Adapter for Codex {
    fn info(&self) -> Result<Info> {
        Ok(Info::local(
            "Codex CLI rollout JSONL / Zstd，本地递归扫描，不读取外部附件",
        ))
    }

    fn inputs(&self, root: &Path) -> Result<Vec<Result<Input>>> {
        let mut entries = files(root, usize::MAX, |name| {
            name.starts_with("rollout-")
                && (name.ends_with(".jsonl") || name.ends_with(".jsonl.zst"))
        })?;
        // Codex can temporarily leave both files while materializing a rollout
        // for append. Prefer the live plain file unless a user named the Zstd file.
        if root.is_dir() {
            entries.retain(|item| {
                !matches!(item, Ok(Input::File(p)) if p.extension().is_some_and(|e| e == "zst")
                    && p.with_extension("").symlink_metadata().is_ok_and(|m| m.is_file()))
            });
        }
        Ok(entries)
    }

    fn scan(&self, path: &Path, emit: &mut Emit<'_>) -> Result<()> {
        let rows = json_lines(path, path.extension().is_some_and(|s| s == "zst"))?;
        let header = &rows[0];
        ensure!(header["type"] == "session_meta", "expected session_meta");
        let id = header["payload"]["id"]
            .as_str()
            .context("missing session id")?
            .to_owned();
        let mut events = Vec::new();
        let mut title = String::new();
        for row in &rows[1..] {
            let kind = row["type"].as_str().context("missing rollout type")?;
            let payload = row.get("payload").context("missing payload")?;
            let (role, text) = if kind == "response_item" && payload["type"] == "message" {
                let role = payload["role"].as_str().context("missing message role")?;
                let parts = payload["content"]
                    .as_array()
                    .context("missing message content")?;
                let text = text_blocks(parts)?;
                if role == "user" && title.is_empty() {
                    title = text.trim().chars().take(100).collect();
                }
                (role, text)
            } else {
                (
                    payload["type"].as_str().unwrap_or(kind),
                    spaced_json(payload)?,
                )
            };
            events.push(Event {
                role: role.into(),
                text,
                fields: [("time".into(), row["timestamp"].clone())]
                    .into_iter()
                    .collect(),
            });
        }
        if title.is_empty() {
            title.clone_from(&id);
        }
        emit(Ok(Conversation {
            id,
            title,
            events,
            raw: Value::Array(rows),
            extra: Default::default(),
        }))
    }
}
