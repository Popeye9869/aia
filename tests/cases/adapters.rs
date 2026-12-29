use std::{
    fs::{self, File},
    io::Write,
};

use serde_json::{Value, json};
use zip::{ZipWriter, write::SimpleFileOptions};

use crate::{CHAT, LOG, Sandbox};

#[test]
fn separate_accounts_mapping_branches_and_offline_access() {
    let s = Sandbox::new();
    s.write("rollout.jsonl", LOG);
    s.write("chat.json", CHAT);
    s.ok(&["add", "work", "codex", "rollout.jsonl"]);
    for account in ["personal", "second"] {
        s.ok(&["add", account, "chatgpt", "chat.json"]);
    }
    s.fails(&["add", "personal", "codex", "rollout.jsonl"]);
    s.ok(&["sync"]);
    assert_eq!(s.ok(&["sync"]).matches("skipped=1").count(), 3);
    assert_eq!(
        s.ok(&["sync", "--full"]).matches("seen=1 added=0").count(),
        3
    );
    let rows = s.json(&["export", "--history"]);
    assert_eq!(rows.len(), 3);
    assert!(rows.iter().all(|v| v["origin"] == "same"));
    let chat = &s.json(&["export", "--source", "personal"])[0];
    // Reference digests recorded by v0.1 on these exact fixtures.
    assert_eq!(
        chat["hash"],
        "8fd36c5240f8f100b16730df64cdf0605692b21a1616496744af991cba24d08a"
    );
    let local = &s.json(&["export", "--source", "work"])[0];
    assert_eq!(
        local["hash"],
        "f5cd86c44f3b1fff8f4ef2dda3ec49b862ada0ac5b3d79c8b9f783f2c75c5728"
    );
    let raw: Value = serde_json::from_str(CHAT).unwrap();
    assert_eq!(chat["conversation"]["raw"], raw[0]);
    assert_eq!(chat["conversation"]["events"][1]["id"], "z");
    assert_eq!(chat["conversation"]["events"][2]["id"], "a");
    assert_eq!(
        local["conversation"]["raw"][5]["payload"]["complex"]["k"],
        "😀"
    );
    assert!(s.ok(&["search", "function_call_output"]).contains("work"));
    assert!(
        s.ok(&["search", "file-service://sample"])
            .contains("personal")
    );
    fs::remove_file(s.path("chat.json")).unwrap();
    fs::remove_file(s.path("rollout.jsonl")).unwrap();
    assert_eq!(s.fails(&["sync"]).matches("failed").count(), 3);
    assert_eq!(s.ok(&["search", "中文"]).lines().count(), 3);
    let key = chat["id"].to_string();
    assert_eq!(s.ok(&["show", &key]).matches("parent=q").count(), 2);
    assert!(s.ok(&["export", &key, "--format", "md"]).contains("分支二"));
    s.fails(&["export", &key, "--source", "work"]);
    assert_eq!(rows, s.json(&["export", "--history"]));
}

#[test]
fn growing_truncated_and_rotated_logs_keep_committed_history() {
    let s = Sandbox::new();
    let path = "sessions/2026/05/rollout-date.jsonl";
    s.write(path, LOG);
    s.ok(&["add", "local", "codex", "sessions"]);
    s.ok(&["sync"]);
    let before = s.json(&["status"])[0]["last_ok"].clone();
    assert!(before.is_string());
    s.write(path, format!("{LOG}{{\"type\":"));
    assert!(s.fails(&["sync"]).contains("incomplete JSONL"));
    assert_eq!(before, s.json(&["status"])[0]["last_ok"]);
    assert!(s.fails(&["sync"]).contains("skipped=0"));
    s.write(
        path,
        format!(
            "{LOG}{}",
            json!({"type":"event_msg","payload":{"type":"task_complete","message":"new"}})
        ),
    );
    s.ok(&["sync"]);
    assert!(s.ok(&["search", "task_complete"]).contains("new"));
    s.write(path, LOG.lines().next().unwrap());
    s.ok(&["sync"]);
    assert!(s.ok(&["search", "task_complete"]).is_empty());
    assert_eq!(
        s.ok(&["search", "task_complete", "--history"])
            .lines()
            .count(),
        1
    );
    fs::rename(s.path(path), s.path("sessions/rollout-rotated.jsonl")).unwrap();
    assert!(s.ok(&["sync"]).contains("seen=1 added=0"));
    assert_eq!(s.ok(&["list", "--history"]).lines().count(), 3);
    assert_eq!(s.ok(&["list"]).lines().count(), 1);
}

#[test]
fn zstd_rollout_is_read_without_modifying_source() {
    let s = Sandbox::new();
    let path = "sessions/rollout-old.jsonl.zst";
    let data = zstd::encode_all(LOG.as_bytes(), 1).unwrap();
    s.write(path, &data);
    s.ok(&["add", "cli", "codex", "sessions"]);
    s.ok(&["sync"]);
    assert_eq!(fs::read(s.path(path)).unwrap(), data);
    assert!(!s.path("sessions/rollout-old.jsonl").exists());
    assert!(s.ok(&["search", "/src/a.c"]).contains("cli"));
    s.write("sessions/rollout-broken.jsonl.zst", &data[..data.len() / 2]);
    assert!(s.fails(&["sync"]).contains("partial"));
}

#[test]
fn zip_reads_conversation_shards_and_skips_other_files() {
    let s = Sandbox::new();
    let mut zip = ZipWriter::new(File::create(s.path("data.zip")).unwrap());
    for (name, contents) in [
        ("nested/conversations-001.json", CHAT),
        (
            "conversations-002.json",
            r#"[{"id":"other","title":"two","mapping":{}}]"#,
        ),
        ("account.json", "private"),
        ("nested/picture.jpg", "ABC"),
    ] {
        zip.start_file(name, SimpleFileOptions::default()).unwrap();
        zip.write_all(contents.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    s.ok(&["add", "web", "chatgpt", "data.zip"]);
    assert!(s.ok(&["sync"]).contains("added=2"));
    assert!(s.ok(&["sync", "--full"]).contains("added=0"));
    assert!(!s.path("nested").exists());
    assert!(!s.ok(&["export"]).contains("private"));
}

#[test]
fn malformed_conversations_do_not_poison_siblings_or_advance_checkpoint() {
    let s = Sandbox::new();
    s.write(
        "shards/conversations-a.json",
        r#"[{},{"id":"ok","mapping":{}},{"id":"bad","mapping":true}]"#,
    );
    s.write("shards/conversations-b.json", CHAT);
    s.write(
        "shards/conversations-c.json",
        r#"[{"id":"saved","mapping":{}},{"title":"unfinished"#,
    );
    s.ok(&["add", "web", "chatgpt", "shards"]);
    assert!(
        s.fails(&["sync"])
            .contains("partial seen=3 added=3 skipped=0 errors=3")
    );
    assert!(s.fails(&["sync"]).contains("added=0 skipped=1 errors=3"));
    assert!(s.json(&["status"])[0]["last_ok"].is_null());
    s.write("shards/conversations-a.json", "[]");
    s.write("shards/conversations-c.json", "[]");
    s.ok(&["sync"]);
    assert_eq!(s.ok(&["verify"]), "ok 3 snapshots\n");
}

#[test]
fn claude_project_tools_branches_and_subagents() {
    let s = Sandbox::new();
    s.write("project/session.jsonl", concat!(
        "{\"type\":\"file-history-snapshot\",\"messageId\":\"q\"}\n",
        "{\"type\":\"user\",\"sessionId\":\"session\",\"uuid\":\"q\",\"message\":{\"role\":\"user\",\"content\":\"查路径\"}}\n",
        "{\"type\":\"assistant\",\"sessionId\":\"session\",\"uuid\":\"a\",\"parentUuid\":\"q\",\"message\":{\"role\":\"assistant\",\"model\":\"test\",\"content\":[{\"type\":\"tool_use\",\"name\":\"Read\",\"input\":{\"file_path\":\"src/lib.rs\"}}]}}\n",
        "{\"type\":\"user\",\"sessionId\":\"session\",\"uuid\":\"r\",\"parentUuid\":\"a\",\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"tool_result\",\"content\":\"found\"}]}}\n",
    ));
    s.write(
        "project/session/subagents/agent-1.jsonl",
        r#"{"sessionId":"session","type":"user","message":{"role":"user","content":"子任务"}}"#,
    );
    s.ok(&["add", "dev", "claude-code", "project"]);
    s.ok(&["sync"]);
    assert_eq!(s.ok(&["list"]).lines().count(), 2);
    assert!(s.ok(&["search", "src/lib.rs"]).contains("查路径"));
    assert!(s.ok(&["search", "tool_result"]).contains("found"));
    let text = s.ok(&["export", "--format", "md"]);
    assert!(text.contains("parent=q model=test"));
    assert!(text.contains("session/agent-1"));
}

#[test]
fn codex_prefers_plain_rollout_during_decompression() {
    let s = Sandbox::new();
    s.write(
        "logs/rollout-a.jsonl.zst",
        zstd::encode_all(LOG.as_bytes(), 1).unwrap(),
    );
    s.write(
        "logs/rollout-a.jsonl",
        format!(
            "{LOG}{}",
            json!({"type":"event_msg","payload":{"type":"task_complete","message":"newest"}})
        ),
    );
    s.ok(&["add", "dir", "codex", "logs"]);
    s.ok(&["add", "file", "codex", "logs/rollout-a.jsonl.zst"]);
    s.ok(&["sync"]);
    assert_eq!(s.ok(&["list", "--history"]).lines().count(), 2);
    assert!(
        s.ok(&["search", "newest", "--source", "dir"])
            .contains("dir")
    );
    assert!(s.ok(&["search", "newest", "--source", "file"]).is_empty());
}

#[test]
fn claude_fork_retains_parent_messages_in_its_own_session() {
    let s = Sandbox::new();
    let parent = r#"{"type":"user","sessionId":"parent","uuid":"q","message":{"role":"user","content":"opening"}}"#;
    let reply = r#"{"type":"assistant","sessionId":"child","parentUuid":"q","message":{"role":"assistant","content":"fork"}}"#;
    s.write("sessions/parent.jsonl", parent);
    s.write("sessions/child.jsonl", format!("{parent}\n{reply}"));
    s.ok(&["add", "project", "claude-code", "sessions"]);
    s.ok(&["sync"]);
    let rows = s.json(&["export"]);
    assert_eq!(rows.len(), 2);
    let child = rows.iter().find(|r| r["origin"] == "child").unwrap();
    assert_eq!(child["plugin"], "claude-code");
    assert_eq!(child["conversation"]["events"][0]["text"], "opening");
    assert_eq!(child["conversation"]["events"][1]["parent"], "q");
    s.write("sessions/unknown.jsonl", format!("{parent}\n{reply}"));
    assert!(s.fails(&["sync"]).contains("ambiguous sessionId"));
}
