use std::{collections::BTreeSet, path::Path};

use anyhow::{Context, Result, ensure};
use serde_json::Value;

use super::{Adapter, Emit, Info, Input, files, json_lines, text_blocks};
use crate::model::{Conversation, Event, spaced_json};

pub struct ClaudeCode;

impl Adapter for ClaudeCode {
    fn info(&self) -> Result<Info> {
        Ok(Info::local(
            "Claude Code 本地项目 JSONL，子代理单独归档，不读取项目文件或外部附件",
        ))
    }

    fn inputs(&self, root: &Path) -> Result<Vec<Result<Input>>> {
        files(root, usize::MAX, |name| name.ends_with(".jsonl"))
    }

    fn scan(&self, path: &Path, emit: &mut Emit<'_>) -> Result<()> {
        let rows = json_lines(path, false)?;
        let ids: BTreeSet<_> = rows
            .iter()
            .filter_map(|r| r["sessionId"].as_str())
            .filter(|s| !s.trim().is_empty())
            .collect();
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or_default();
        // A fork may include a copied prefix carrying the parent's sessionId.
        let session = if ids.len() > 1 {
            ensure!(ids.contains(stem), "ambiguous sessionId in transcript");
            stem
        } else {
            *ids.first().context("missing sessionId")?
        };
        // Claude Code stores sidechain transcripts under the parent's sessionId.
        let id = if stem.starts_with("agent-") {
            format!("{session}/{stem}")
        } else {
            session.to_owned()
        };
        let mut title = String::new();
        let mut events = Vec::new();
        for row in &rows {
            ensure!(row.is_object(), "invalid transcript entry");
            let message = &row["message"];
            let role = message["role"]
                .as_str()
                .or_else(|| row["type"].as_str())
                .unwrap_or("event");
            let text = match &message["content"] {
                Value::String(s) => s.to_owned(),
                Value::Array(parts) => text_blocks(parts)?,
                _ => spaced_json(row)?,
            };
            if let Some(custom) = row["customTitle"].as_str() {
                title = custom.to_owned();
            } else if role == "user" && title.is_empty() {
                title = text.trim().chars().take(100).collect();
            }
            events.push(Event {
                role: role.into(),
                text,
                fields: [
                    ("id".into(), row["uuid"].clone()),
                    ("parent".into(), row["parentUuid"].clone()),
                    ("time".into(), row["timestamp"].clone()),
                    ("model".into(), message["model"].clone()),
                ]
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
