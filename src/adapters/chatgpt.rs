use std::{
    fmt,
    fs::File,
    io::{BufReader, Read},
    path::Path,
};

use anyhow::{Context, Result, ensure};
use serde::de::{self, Deserializer, SeqAccess, Visitor};
use serde_json::Value;
use zip::ZipArchive;

use super::{Adapter, Emit, Info, Input, files};
use crate::model::{Conversation, Event, spaced_json};

pub struct ChatGpt;

fn is_shard(name: &str) -> bool {
    name.starts_with("conversations") && name.ends_with(".json")
}

impl Adapter for ChatGpt {
    fn info(&self) -> Result<Info> {
        Ok(Info::local(
            "ChatGPT 官方导出 ZIP、JSON 或分片目录，仅导出中已有的节点，不下载附件或在线同步",
        ))
    }

    fn inputs(&self, root: &Path) -> Result<Vec<Result<Input>>> {
        files(root, 1, is_shard)
    }

    fn scan(&self, path: &Path, emit: &mut Emit<'_>) -> Result<()> {
        let file = File::open(path)?;
        if !path
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case("zip"))
        {
            return stream(file, emit);
        }
        // Open only conversation entries. Never extract archive paths or read account files.
        let mut zip = ZipArchive::new(file)?;
        let entries: Vec<_> = zip
            .file_names_raw()
            .enumerate()
            .filter_map(|(i, bytes)| {
                let name = std::str::from_utf8(bytes).ok()?.rsplit('/').next()?;
                is_shard(name).then(|| (i, name.to_owned()))
            })
            .collect();
        ensure!(!entries.is_empty(), "no conversations JSON in ZIP");
        for (i, name) in entries {
            let result = zip
                .by_index(i)
                .map_err(anyhow::Error::from)
                .and_then(|reader| stream(reader, emit));
            if let Err(error) = result {
                emit(Err(error.context(name)))?;
            }
        }
        Ok(())
    }
}

// Official exports can contain thousands of conversations. Keep one tree in memory at a time.
struct Conversations<'a, 'b>(&'a mut Emit<'b>);

impl<'de> Visitor<'de> for Conversations<'_, '_> {
    type Value = ();
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a conversation array")
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<(), A::Error> {
        let mut i = 0;
        while let Some(value) = seq.next_element::<Value>()? {
            (self.0)(parse(value).with_context(|| format!("conversation [{i}]")))
                .map_err(de::Error::custom)?;
            i += 1;
        }
        Ok(())
    }
}

fn stream(reader: impl Read, emit: &mut Emit<'_>) -> Result<()> {
    let mut json = serde_json::Deserializer::from_reader(BufReader::new(reader));
    json.deserialize_seq(Conversations(emit))?;
    json.end()?;
    Ok(())
}

fn parse(raw: Value) -> Result<Conversation> {
    let id = raw["conversation_id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .or_else(|| raw["id"].as_str())
        .context("missing conversation id")?;
    let title = raw["title"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or("Untitled");
    let mut events = Vec::new();
    for (node_id, node) in raw["mapping"].as_object().context("missing node mapping")? {
        ensure!(node.is_object(), "invalid node");
        let msg = &node["message"];
        if msg.is_null() {
            continue;
        }
        let content = msg.get("content").context("missing message content")?;
        let text = if let Some(parts) = content["parts"].as_array() {
            parts
                .iter()
                .map(|v| match v.as_str() {
                    Some(s) => Ok(s.to_owned()),
                    None => spaced_json(v),
                })
                .collect::<Result<Vec<_>>>()?
                .join("\n")
        } else {
            spaced_json(content)?
        };
        events.push(Event {
            role: msg["author"]["role"]
                .as_str()
                .context("missing author role")?
                .to_owned(),
            text,
            fields: [
                ("id".into(), Value::String(node_id.clone())),
                ("parent".into(), node["parent"].clone()),
                ("time".into(), msg["create_time"].clone()),
                ("model".into(), msg["metadata"]["model_slug"].clone()),
            ]
            .into_iter()
            .collect(),
        });
    }
    Ok(Conversation {
        id: id.into(),
        title: title.into(),
        events,
        raw,
        extra: Default::default(),
    })
}
