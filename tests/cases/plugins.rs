use std::{fs, os::unix::fs::PermissionsExt};

use crate::{CHAT, Sandbox};

fn plugin(s: &Sandbox, script: &str) {
    s.write("data/plugins/example", format!("#!/bin/sh\n{script}\n"));
    fs::set_permissions(
        s.path("data/plugins/example"),
        fs::Permissions::from_mode(0o700),
    )
    .unwrap();
}

const INFO: &str = r#"if [ "$1" = info ]; then
    echo '{"protocol":1,"version":"8.1","scope":"test only"}'
    exit
fi
[ "$1" = scan ] || exit 1
"#;

#[test]
fn protocol_v1_preserves_unknown_fields_and_uses_an_absolute_argument() {
    let s = Sandbox::new();
    s.ok(&["init"]);
    plugin(
        &s,
        &format!("{INFO}\ncase \"$2\" in /*) cat \"$2\" ;; *) exit 1 ;; esac"),
    );
    let path = "path with spaces; touch injected";
    s.write(path, r#"{"id":"note","title":"new","events":[{"role":"user","text":"a\u001b[31m path","custom":{"id":17}}],"future":[true,123456789123456789123456789],"raw":null}"#);
    assert!(s.ok(&["plugins"]).contains("test only"));
    s.ok(&["add", "test", "example", path]);
    s.ok(&["sync"]);
    assert!(!s.path("injected").exists());
    assert!(s.ok(&["sync"]).contains("seen=1 added=0"));
    let rows = s.json(&["export"]);
    assert_eq!(rows[0]["version"], "8.1");
    assert_eq!(
        rows[0]["conversation"]["future"][1].to_string(),
        "123456789123456789123456789"
    );
    assert_eq!(rows[0]["conversation"]["events"][0]["custom"]["id"], 17);
    assert!(!s.ok(&["show", "1"]).contains('\x1b'));
    fs::remove_file(s.path("data/plugins/example")).unwrap();
    assert!(s.fails(&["sync"]).contains("missing plugin"));
    assert!(s.ok(&["search", "path"]).contains("test"));
}

#[test]
fn invalid_records_are_isolated_within_a_scan() {
    let s = Sandbox::new();
    plugin(
        &s,
        &format!(
            r#"{INFO}
cat <<'END'
invalid
{{"id":"ok","title":"test","events":[],"raw":{{}}}}
{{"error":"expired"}}
{{"id":" ","title":"test","events":[],"raw":null}}
{{"id":"no-raw","title":"test","events":[]}}
{{"id":"ok2","title":"test","events":[],"raw":null}}
END"#
        ),
    );
    s.ok(&["add", "test", "example", "."]);
    assert!(
        s.fails(&["sync"])
            .contains("partial seen=2 added=2 skipped=0 errors=4")
    );
    assert_eq!(s.json(&["export"]).len(), 2);
}

#[test]
fn nonzero_exit_and_protocol_mismatch_do_not_block_healthy_sources() {
    let s = Sandbox::new();
    plugin(
        &s,
        &format!(
            r#"{INFO}
echo '{{"id":"discard","title":"bad","events":[],"raw":null}}'
echo 'diagnostic-secret' >&2
exit 7"#
        ),
    );
    s.write("chat.json", CHAT);
    s.ok(&["add", "bad", "example", "."]);
    s.ok(&["add", "good", "chatgpt", "chat.json"]);
    let status = s.fails(&["sync"]);
    assert!(status.contains("bad failed") && status.contains("good ok"));
    assert!(!s.ok(&["status"]).contains("diagnostic-secret"));
    assert_eq!(s.ok(&["list"]).lines().count(), 1);
    plugin(
        &s,
        r#"echo '{"protocol":7,"version":"1","scope":"unsupported"}'"#,
    );
    assert!(s.fails(&["sync"]).contains("incompatible protocol"));
    assert!(s.ok(&["search", "分支"]).contains("good"));
}

#[test]
fn timeout_is_enforced_and_only_the_selected_source_runs() {
    let s = Sandbox::new();
    plugin(&s, &format!("{INFO}\ntouch was-run\nsleep 30"));
    s.write("chat.json", CHAT);
    s.ok(&["add", "slow", "example", "."]);
    s.ok(&["add", "good", "chatgpt", "chat.json"]);
    s.ok(&["sync", "good"]);
    assert!(!s.path("was-run").exists());
    assert!(
        s.fails(&["--plugin-timeout", "1", "sync", "slow"])
            .contains("timed out")
    );
    assert!(s.path("was-run").exists());
    s.ok(&["verify"]);
}
