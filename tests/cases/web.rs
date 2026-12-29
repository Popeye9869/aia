use serde_json::{Value, json};

use crate::Sandbox;

fn sample() -> Value {
    serde_json::from_str(include_str!("../fixtures/aia-web.json")).unwrap()
}

#[test]
fn web_exports_isolate_platforms_accounts_and_revisions() {
    let s = Sandbox::new();
    let mut data = sample();
    data["conversations"][0]["messages"][0]["future"] = json!({"type": "note"});
    s.write("downloads/aia-1.json", data.to_string());
    s.write("downloads/account.json", "unrelated");
    s.write("downloads/aia-2.json.crdownload", "incomplete");
    s.write("downloads/aia-3.md", "markdown");
    s.write("downloads/other/aia-4.json", "different account");
    s.ok(&["add", "home", "web", "downloads"]);
    s.ok(&["add", "work", "web", "downloads/aia-1.json"]);
    assert_eq!(s.ok(&["sync"]).matches("seen=2 added=2").count(), 2);
    assert_eq!(s.ok(&["search", "借用"]).lines().count(), 2);
    let rows = s.json(&["export", "--source", "home"]);
    assert_eq!(rows.len(), 2);
    let chat = rows
        .iter()
        .find(|r| r["origin"] == "deepseek:sample")
        .unwrap();
    assert_eq!(chat["conversation"]["raw"], data["conversations"][0]);
    assert_eq!(chat["conversation"]["provider"], "deepseek");
    assert_eq!(chat["conversation"]["scope"], "page");
    assert_eq!(
        chat["conversation"]["events"],
        data["conversations"][0]["messages"]
    );
    assert!(rows.iter().any(|r| r["origin"] == "kimi:sample"));

    data["exported_at"] = json!("2026-07-01T00:00:00.000Z");
    data["conversations"].as_array_mut().unwrap().pop();
    s.write("downloads/aia-2 (1).json", data.to_string());
    assert!(s.ok(&["sync", "home"]).contains("seen=1 added=0 skipped=1"));
    data["conversations"][0]["messages"][1]["text"] = json!("改用引用");
    s.write("downloads/aia-3.json", data.to_string());
    assert!(s.ok(&["sync", "home"]).contains("added=1"));
    assert_eq!(s.ok(&["search", "改用引用"]).lines().count(), 1);
    assert_eq!(s.ok(&["list", "--source", "home"]).lines().count(), 2);
    assert_eq!(
        s.ok(&["list", "--source", "home", "--history"])
            .lines()
            .count(),
        3
    );
    assert!(
        s.ok(&["export", "--history", "--format", "md"])
            .contains("model=sample")
    );
    assert_eq!(s.ok(&["verify"]), "ok 5 snapshots\n");
}

#[test]
fn web_rejects_wrong_format_and_retries_bad_chats_without_leaking_text() {
    let s = Sandbox::new();
    s.ok(&["add", "phone", "web", "file.json"]);
    let mut data = sample();
    data["format"] = json!("aia.web.v2");
    s.write("file.json", data.to_string());
    assert!(s.fails(&["sync"]).contains("unsupported AIA web format"));
    s.write("file.json", r#"{"format":"aia.web.v1","conversations":[]}"#);
    assert!(s.fails(&["sync"]).contains("empty AIA web export"));
    s.write("file.json", "{");
    assert!(s.fails(&["sync"]).contains("invalid AIA web JSON"));
    assert!(s.ok(&["list"]).is_empty());

    let mut data = sample();
    for (key, invalid) in [
        ("id", json!(" ")),
        ("title", json!("")),
        ("provider", json!("a:b")),
        ("scope", json!("all")),
        ("messages", json!([])),
        ("messages", json!([{"role": "maybe", "text": "secret"}])),
        ("messages", json!([{"role": "user", "text": "  "}])),
        ("messages", json!("secret")),
    ] {
        let mut bad = data["conversations"][0].clone();
        bad[key] = invalid;
        data["conversations"].as_array_mut().unwrap().push(bad);
    }
    s.write("file.json", data.to_string());
    assert!(
        s.fails(&["sync"])
            .contains("partial seen=2 added=2 skipped=0 errors=8")
    );
    let retry = s.fails(&["sync"]);
    assert!(retry.contains("added=0 skipped=0"));
    assert!(!retry.contains("secret"));
    s.write("file.json", sample().to_string());
    assert!(s.ok(&["sync"]).contains("seen=2 added=0"));
    assert!(s.ok(&["sync"]).contains("skipped=1"));
}
