//! Standalone protocol v1 adapter for one UTF-8 note. Only depends on serde_json.
use std::{env, error::Error, fs};

use serde_json::json;

fn main() -> Result<(), Box<dyn Error>> {
    let mut args = env::args_os().skip(1);
    let reply = match args.next().as_deref().and_then(|a| a.to_str()) {
        Some("info") => json!({"protocol":1, "version":"1.0", "scope":"Single UTF-8 note"}),
        Some("scan") => {
            let note = fs::read_to_string(args.next().ok_or("missing path")?)?;
            json!({"id":"note", "title":"Note", "events":[{"role":"user","text":note}], "raw":note})
        }
        _ => return Err("expected info or scan PATH".into()),
    };
    println!("{reply}");
    Ok(())
}
