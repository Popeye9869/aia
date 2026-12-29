use std::io::{self, Write};

use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, ser::Formatter};
use sha2::{Digest, Sha256};

/// Protocol v1. Preserve source-specific fields even when the renderer ignores them.
#[derive(Debug, Serialize, Deserialize)]
pub struct Conversation {
    pub id: String,
    pub title: String,
    pub events: Vec<Event>,
    pub raw: Value,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Event {
    pub role: String,
    pub text: String,
    #[serde(flatten)]
    pub fields: Map<String, Value>,
}

#[derive(Serialize)]
pub struct Snapshot {
    pub id: i64,
    pub source: String,
    pub plugin: String,
    pub origin: String,
    pub captured: String,
    pub version: String,
    pub hash: String,
    pub conversation: Conversation,
}

#[derive(Serialize)]
pub struct Source {
    pub name: String,
    pub plugin: String,
    pub path: String,
    pub state: String,
    pub last_ok: Option<String>,
    pub detail: Option<String>,
}

impl Conversation {
    pub fn validate(&self) -> Result<()> {
        ensure!(!self.id.trim().is_empty(), "missing conversation id");
        Ok(())
    }

    pub fn texts(&self) -> impl Iterator<Item = &str> {
        std::iter::once(self.title.as_str()).chain(self.events.iter().map(|e| e.text.as_str()))
    }

    pub fn into_body(mut self) -> Result<String> {
        // Move the source tree instead of cloning the largest part of a snapshot.
        let raw = self.raw.take();
        let mut value = serde_json::to_value(self)?;
        value["raw"] = raw;
        value.sort_all_objects();
        spaced_json(&value)
    }
}

pub fn digest(body: &str) -> String {
    use std::fmt::Write as _;
    let mut hex = String::with_capacity(64);
    for byte in Sha256::digest(body.as_bytes()) {
        write!(hex, "{byte:02x}").expect("writing to String cannot fail");
    }
    hex
}

// The v0.1 archive hashes the UTF-8 bytes of sorted JSON with one space after
// each comma and colon. Reuse that format for bodies and embedded JSON text.
struct ArchiveFormatter;

impl Formatter for ArchiveFormatter {
    fn begin_array_value<W: ?Sized + Write>(&mut self, out: &mut W, first: bool) -> io::Result<()> {
        if !first {
            out.write_all(b", ")?;
        }
        Ok(())
    }

    fn begin_object_key<W: ?Sized + Write>(&mut self, out: &mut W, first: bool) -> io::Result<()> {
        self.begin_array_value(out, first)
    }

    fn begin_object_value<W: ?Sized + Write>(&mut self, out: &mut W) -> io::Result<()> {
        out.write_all(b": ")
    }
}

pub fn spaced_json(value: &Value) -> Result<String> {
    let mut bytes = Vec::new();
    value.serialize(&mut serde_json::Serializer::with_formatter(
        &mut bytes,
        ArchiveFormatter,
    ))?;
    Ok(String::from_utf8(bytes)?)
}
