use std::{
    fs::{self, File},
    os::unix::fs::PermissionsExt,
    thread,
    time::{Duration, Instant},
};

use rusqlite::{Connection, params};
use serde_json::json;

use crate::{CHAT, LOG, Sandbox};

#[test]
fn read_upgrade_and_replay_v01_archive() {
    let s = Sandbox::new();
    s.write("old.json", r#"[{"id":"v0","title":"归档","mapping":{}}]"#);
    fs::create_dir(s.path("data")).unwrap();
    {
        let db = s.db();
        db.execute_batch("
            CREATE TABLE sources(name TEXT PRIMARY KEY, plugin TEXT NOT NULL, path TEXT NOT NULL, state TEXT DEFAULT 'new', last_ok TEXT, detail TEXT);
            CREATE TABLE snapshots(id INTEGER PRIMARY KEY, source TEXT NOT NULL, origin TEXT NOT NULL, captured TEXT, version TEXT, hash TEXT, body TEXT, UNIQUE(source,origin,hash));
            CREATE INDEX history ON snapshots(source,origin,id);").unwrap();
        db.execute(
            "INSERT INTO sources(name,plugin,path) VALUES('web','chatgpt',?)",
            [s.path("old.json").to_str().unwrap()],
        )
        .unwrap();
        db.execute("INSERT INTO snapshots VALUES(15,'web','v0','2026-05-03T12:00:00+00:00','1.0',?,?)",
            params!["49e3c0792957c0082433118efe1f910e8dc8d3d584a216631ac905230fbaca39",
            r#"{"events": [], "id": "v0", "raw": {"id": "v0", "mapping": {}, "title": "归档"}, "title": "归档"}"#]).unwrap();
    }
    let version = || {
        s.db()
            .query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .unwrap()
    };
    assert_eq!(s.ok(&["verify"]), "ok 1 snapshots\n");
    let before = s.ok(&["export"]);
    assert!(s.ok(&["search", "归档"]).starts_with("15\t"));
    assert_eq!(version(), 0);
    assert!(s.ok(&["sync"]).contains("seen=1 added=0"));
    assert_eq!(version(), 2);
    s.ok(&["verify"]);
    assert_eq!(before, s.ok(&["export", "--history"]));
}

#[test]
fn literal_search_handles_unicode_code_paths_and_fts_syntax() {
    let s = Sandbox::new();
    let text = "一二三四 中文 STM32 DMA /src/a.c %_0 ' OR 1=1 \"abc\" ß Straße C++ a:b 你好🌐 🦀\0after-null";
    let value = json!([{"id":"x","mapping":{"q":{"message":{"author":{"role":"user"},"content":{"parts":[text]}}}}}]);
    s.write("chat.json", value.to_string());
    s.ok(&["add", "web", "chatgpt", "chat.json"]);
    s.ok(&["sync"]);
    for query in [
        "一二三",
        "四",
        "中文",
        "stm32 dma",
        "/SRC/A.C",
        "%_0",
        "' OR 1=1",
        "\"abc\"",
        "STRASSE",
        "C++",
        "a:b",
        "你好🌐",
        "after-null",
    ] {
        assert!(s.ok(&["search", query]).contains("web"), "{query}");
    }
    for miss in ["NEAR(foo", "%_1", "*OR*", "一二四"] {
        assert!(s.ok(&["search", miss]).is_empty());
    }
}

#[test]
fn backup_and_restore_are_private_and_never_overwrite() {
    let s = Sandbox::new();
    s.write("archive.json", CHAT);
    s.ok(&["add", "web", "chatgpt", "archive.json"]);
    s.ok(&["sync"]);
    s.ok(&["backup", "snapshot.sqlite"]);
    s.fails(&["backup", "snapshot.sqlite"]);
    let before = s.ok(&["export", "--history"]);
    s.ok(&["--home", "new", "restore", "snapshot.sqlite"]);
    s.fails(&["--home", "new", "restore", "snapshot.sqlite"]);
    assert_eq!(before, s.ok(&["--home", "new", "export", "--history"]));
    s.ok(&["--home", "new", "verify"]);
    for file in [
        "snapshot.sqlite",
        "data",
        "data/plugins",
        "data/archive.sqlite",
        "new/archive.sqlite",
    ] {
        let mode = s.path(file).metadata().unwrap().permissions().mode();
        assert_eq!(mode & 0o077, 0, "permissions leaked for {file}");
    }
    let copy = Connection::open(s.path("snapshot.sqlite")).unwrap();
    copy.execute("UPDATE snapshots SET hash='bad'", []).unwrap();
    drop(copy);
    assert!(
        s.fails(&["--home", "bad", "restore", "snapshot.sqlite"])
            .contains("damaged snapshot")
    );
    assert!(!s.path("bad/archive.sqlite").exists());
}

#[test]
fn reject_incompatible_or_empty_database() {
    let s = Sandbox::new();
    s.fails(&["verify"]);
    assert!(!s.path("data").exists());
    s.write("data/archive.sqlite", "");
    assert!(s.fails(&["verify"]).contains("invalid archive"));
    s.fails(&["init"]);
    assert_eq!(s.path("data/archive.sqlite").metadata().unwrap().len(), 0);
    let s = Sandbox::new();
    s.ok(&["init"]);
    s.db().execute_batch("PRAGMA user_version=999;").unwrap();
    assert!(s.fails(&["init"]).contains("unsupported archive"));
}

#[test]
fn reindex_recovers_derived_data_without_touching_snapshots() {
    let s = Sandbox::new();
    s.write("file.jsonl", LOG);
    s.ok(&["add", "cli", "codex", "file.jsonl"]);
    s.ok(&["sync"]);
    let export = s.ok(&["export"]);
    s.db().execute("DELETE FROM search_index", []).unwrap();
    assert!(s.fails(&["verify"]).contains("reindex"));
    s.fails(&["backup", "corrupt"]);
    assert!(!s.path("corrupt").exists());
    assert_eq!(export, s.ok(&["export"]));
    s.ok(&["reindex"]);
    assert!(s.ok(&["search", "STM32"]).contains("cli"));
    s.ok(&["verify"]);
    assert_eq!(export, s.ok(&["export"]));
}

#[test]
fn index_error_rolls_back_snapshot_and_file_checkpoint() {
    let s = Sandbox::new();
    s.write("file.jsonl", LOG);
    s.ok(&["add", "cli", "codex", "file.jsonl"]);
    s.db().execute_batch("DROP TABLE search_index;").unwrap();
    assert!(s.fails(&["sync"]).contains("failed"));
    assert!(s.ok(&["export", "--history"]).is_empty());
    assert!(s.json(&["status"])[0]["last_ok"].is_null());
    s.ok(&["reindex"]);
    assert!(s.ok(&["sync"]).contains("added=1"));
    s.ok(&["verify"]);
}

#[test]
fn single_writer_does_not_prevent_offline_reads() {
    let s = Sandbox::new();
    s.write("chat.json", CHAT);
    s.ok(&["add", "a", "chatgpt", "chat.json"]);
    s.ok(&["sync"]);
    let lock = File::open(s.path("data/writer.lock")).unwrap();
    lock.try_lock().unwrap();
    assert!(s.fails(&["sync"]).contains("writer"));
    assert_eq!(s.ok(&["list"]).lines().count(), 1);
    s.ok(&["backup", "while-locked.sqlite"]);
    // Parallel tests may be between fork and exec, briefly holding a copy of
    // this descriptor. Explicit LOCK_UN releases the shared lock immediately.
    lock.unlock().unwrap();
    s.ok(&["sync"]);
}

#[test]
fn kill_mid_sync_and_resume_after_durable_commit() {
    let s = Sandbox::new();
    // Thousands of entries keep the writer busy without a timing dependency on a sleep.
    let mut data = (0..5000)
        .map(|i| json!({"id":i.to_string(),"mapping":{}}))
        .collect::<Vec<_>>();
    s.write("many.json", serde_json::to_vec(&data).unwrap());
    s.ok(&["add", "web", "chatgpt", "many.json"]);
    let mut child = s.command(&["sync"]).spawn().unwrap();
    let start = Instant::now();
    let db = s.db();
    loop {
        let n: i64 = db
            .query_row("SELECT count(*) FROM snapshots", [], |r| r.get(0))
            .unwrap();
        if n > 0 {
            child.kill().unwrap();
            child.wait().unwrap();
            break;
        }
        assert!(start.elapsed() < Duration::from_secs(10) && child.try_wait().unwrap().is_none());
        thread::sleep(Duration::from_millis(5));
    }
    let status = s.json(&["status"]);
    assert_eq!(status[0]["state"], "running");
    assert!(status[0]["last_ok"].is_null());
    let committed: i64 = db
        .query_row("SELECT count(*) FROM snapshots", [], |r| r.get(0))
        .unwrap();
    assert!(committed > 0);
    drop(db);
    s.ok(&["verify"]);
    data.truncate(committed as usize + 1);
    s.write("many.json", serde_json::to_vec(&data).unwrap());
    assert!(s.ok(&["sync"]).contains("added=1 "));
    assert_eq!(s.ok(&["list", "--history"]).lines().count(), data.len());
    s.ok(&["verify"]);
}

#[test]
fn moving_a_source_after_restore_preserves_identity_and_all_history() {
    let s = Sandbox::new();
    s.write("old.json", CHAT);
    s.ok(&["add", "one", "chatgpt", "old.json"]);
    s.ok(&["sync"]);
    s.ok(&["backup", "backup"]);
    s.ok(&["--home", "moved", "restore", "backup"]);
    s.write("new.json", CHAT);
    s.ok(&["--home", "moved", "relocate", "one", "new.json"]);
    assert!(
        s.ok(&["--home", "moved", "sync"])
            .contains("seen=1 added=0 skipped=0")
    );
    s.write("new.json", CHAT.replace("分支一", "修订后的分支"));
    assert!(s.ok(&["--home", "moved", "sync"]).contains("added=1"));
    assert_eq!(
        s.ok(&["--home", "moved", "list", "--history"])
            .lines()
            .count(),
        2
    );
    assert_eq!(s.ok(&["list", "--history"]).lines().count(), 1);
    s.fails(&["relocate", "missing", "new.json"]);
}
