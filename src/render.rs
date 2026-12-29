use std::io::Write;

use anyhow::Result;
use serde::Serialize;

use crate::{model::Snapshot, search::one_line};

pub fn clean(s: &str) -> String {
    s.chars()
        .map(|c| {
            if (c.is_control() && c != '\n' && c != '\t')
                || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
            {
                '�'
            } else {
                c
            }
        })
        .collect()
}

pub fn single_line(s: &str) -> String {
    clean(&one_line(s))
}

pub fn json_line(out: &mut dyn Write, value: &impl Serialize) -> Result<()> {
    serde_json::to_writer(&mut *out, value)?;
    writeln!(out)?;
    Ok(())
}

pub fn summary(
    out: &mut dyn Write,
    id: i64,
    source: &str,
    title: &str,
    excerpt: &str,
) -> Result<()> {
    writeln!(
        out,
        "{}\t{}\t{}\t{}",
        id,
        single_line(source),
        single_line(title),
        single_line(excerpt)
    )?;
    Ok(())
}

pub fn markdown(out: &mut dyn Write, item: &Snapshot) -> Result<()> {
    writeln!(
        out,
        "# {}\n\n{} / {} · #{}\n",
        single_line(&item.conversation.title),
        single_line(&item.source),
        single_line(&item.origin),
        item.id
    )?;
    for event in &item.conversation.events {
        write!(out, "## {}", single_line(&event.role))?;
        for key in ["id", "parent", "time", "model"] {
            if let Some(field) = event.fields.get(key).filter(|v| !v.is_null()) {
                let s = field
                    .as_str()
                    .map(str::to_owned)
                    .unwrap_or_else(|| field.to_string());
                write!(out, " {key}={}", single_line(&s))?;
            }
        }
        writeln!(out, "\n\n{}\n", clean(&event.text))?;
    }
    Ok(())
}
