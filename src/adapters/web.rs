//! Browser exports use one portable envelope for all sites. Site-specific
//! selectors and URL parsing live entirely in the browser, outside the CLI.
use std::{fs::File, io::BufReader, path::Path};

use anyhow::{Context, Result, anyhow, ensure};
use serde::Deserialize;
use serde_json::Value;

use super::{Adapter, Emit, Info, Input, files};
use crate::model::{Conversation, Event};

pub struct Web;

#[derive(Deserialize)]
struct Export {
    format: String,
    conversations: Vec<Value>,
}

#[derive(Deserialize)]
struct Chat<'a> {
    provider: &'a str,
    id: &'a str,
    title: String,
    scope: &'a str,
    messages: Vec<Event>,
}

impl Adapter for Web {
    fn info(&self) -> Result<Info> {
        Ok(Info::local(
            "AIA 网页导出 JSON 或含 aia-*.json 的目录，仅已采集的网页消息，不访问账号或下载附件",
        ))
    }

    fn inputs(&self, root: &Path) -> Result<Vec<Result<Input>>> {
        files(root, 1, |name| {
            name.starts_with("aia-") && name.ends_with(".json")
        })
    }

    fn scan(&self, path: &Path, emit: &mut Emit<'_>) -> Result<()> {
        let input = BufReader::new(File::open(path)?);
        let export: Export = serde_json::from_reader(input).context("invalid AIA web JSON")?;
        ensure!(export.format == "aia.web.v1", "unsupported AIA web format");
        ensure!(!export.conversations.is_empty(), "empty AIA web export");
        // exported_at belongs to the download. Hash only the individual chats
        // so regrouping or re-downloading the same data never creates revisions.
        for (i, raw) in export.conversations.into_iter().enumerate() {
            emit(parse(raw).with_context(|| format!("conversation [{i}]")))?;
        }
        Ok(())
    }
}

fn parse(raw: Value) -> Result<Conversation> {
    let chat = Chat::deserialize(&raw).map_err(|_| anyhow!("invalid AIA web conversation"))?;
    ensure!(
        !chat.provider.is_empty()
            && chat
                .provider
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'),
        "invalid provider"
    );
    ensure!(
        !chat.id.is_empty() && !chat.id.chars().any(|c| c.is_control() || c.is_whitespace()),
        "invalid conversation id"
    );
    ensure!(!chat.title.trim().is_empty(), "empty title");
    ensure!(
        matches!(chat.scope, "page" | "scroll" | "selection"),
        "invalid capture scope"
    );
    ensure!(!chat.messages.is_empty(), "empty message list");
    for (i, msg) in chat.messages.iter().enumerate() {
        ensure!(
            matches!(msg.role.as_str(), "user" | "assistant" | "system" | "tool")
                && !msg.text.trim().is_empty(),
            "invalid message [{i}]"
        );
    }
    Ok(Conversation {
        id: format!("{}:{}", chat.provider, chat.id),
        title: chat.title,
        events: chat.messages,
        extra: [
            ("provider".into(), Value::from(chat.provider)),
            ("scope".into(), Value::from(chat.scope)),
        ]
        .into_iter()
        .collect(),
        raw,
    })
}
