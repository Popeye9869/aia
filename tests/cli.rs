use std::{
    fs,
    path::PathBuf,
    process::{Command, Output},
};

use rusqlite::Connection;
use serde_json::Value;
use tempfile::TempDir;

mod cases {
    pub mod adapters;
    pub mod archive;
    pub mod plugins;
    pub mod web;
}

const CHAT: &str = include_str!("fixtures/conversations.json");
const LOG: &str = include_str!("fixtures/rollout-session.jsonl");

struct Sandbox(TempDir);

impl Sandbox {
    fn new() -> Self {
        Self(tempfile::tempdir().unwrap())
    }

    fn path(&self, name: &str) -> PathBuf {
        self.0.path().join(name)
    }

    fn write(&self, name: &str, data: impl AsRef<[u8]>) {
        let file = self.path(name);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, data).unwrap();
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_aia"));
        cmd.current_dir(self.0.path())
            .env("AIA_HOME", self.path("data"))
            .args(args);
        cmd
    }

    #[track_caller]
    fn run(&self, args: &[&str], success: bool) -> Output {
        let output = self.command(args).output().unwrap();
        assert_eq!(
            output.status.code(),
            Some(if success { 0 } else { 1 }),
            "{args:?}: {output:?}"
        );
        output
    }

    #[track_caller]
    fn ok(&self, args: &[&str]) -> String {
        String::from_utf8(self.run(args, true).stdout).unwrap()
    }

    #[track_caller]
    fn fails(&self, args: &[&str]) -> String {
        let out = self.run(args, false);
        String::from_utf8([out.stdout, out.stderr].concat()).unwrap()
    }

    fn json(&self, args: &[&str]) -> Vec<Value> {
        self.ok(args)
            .lines()
            .map(|s| serde_json::from_str(s).unwrap())
            .collect()
    }

    fn db(&self) -> Connection {
        Connection::open(self.path("data/archive.sqlite")).unwrap()
    }
}
