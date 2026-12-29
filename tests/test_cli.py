import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


class ArchiveTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.log = self.home / "rollout-date.jsonl"
        self.log.write_text(
            json.dumps({"type": "session_meta", "payload": {"id": "same"}})
            + "\n"
            + json.dumps(
                {
                    "type": "response_item",
                    "payload": {
                        "type": "message",
                        "role": "user",
                        "content": [
                            {"type": "input_text", "text": "中文 STM32 DMA /src/a.c"}
                        ],
                    },
                }
            )
            + "\n"
        )
        self.chat = self.home / "conversations.json"
        self.data = {
            "id": "same",
            "title": "chat",
            "mapping": {
                k: {
                    "parent": "root",
                    "message": {
                        "author": {"role": "assistant"},
                        "content": {"parts": ["中文 " + k, {"future": 1}]},
                    },
                }
                for k in ("left", "right")
            },
        }
        self.chat.write_text(json.dumps([self.data]))
        self.cli("init")

    def cli(self, *args, code=0):
        result = subprocess.run(
            [sys.executable, "-m", "aia.cli", *args],
            env=dict(os.environ, AIA_HOME=str(self.home)),
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, code, result.stderr + result.stdout)
        return result.stdout

    def test_accounts_branches_and_offline(self):
        for account in ("a", "b"):
            self.cli("add", account, "chatgpt", self.chat)
        self.cli("add", "local", "codex", self.home)
        self.cli("sync")
        self.cli("sync")
        self.chat.unlink()
        self.log.unlink()
        self.cli("sync", code=1)
        self.assertEqual(len(self.cli("search", "中文", "--history").splitlines()), 3)
        for term in ("stm32 dma", "/src/a.c"):
            self.assertIn("local", self.cli("search", term))
        obj = json.loads(self.cli("export", "--source", "a"))
        self.assertEqual(obj["conversation"]["raw"], self.data)
        self.assertEqual(len(obj["conversation"]["events"]), 2)
        self.assertIn("parent=root", self.cli("show", str(obj["id"])))
        self.assertIn("right", self.cli("export", "--format", "md"))

    def test_retry_growth_and_truncation(self):
        self.cli("add", "local", "codex", self.home)
        self.cli("sync")
        old = self.log.read_text()
        self.log.write_text(old + '{"type":')
        self.cli("sync", code=1)
        self.assertTrue(json.loads(self.cli("status"))["last_ok"])
        self.log.write_text(
            old
            + '{"type":"response_item","payload":{"type":"function_call","name":"hello"}}'
        )
        self.cli("sync")
        self.assertIn("hello", self.cli("search", "hello"))
        self.log.write_text(old.splitlines()[0])
        self.cli("sync")
        self.assertEqual(len(self.cli("list", "--history").splitlines()), 3)

    def test_external_and_partial(self):
        demo = self.home / "plugins" / "demo"
        shutil.copy("examples/demo", demo)
        demo.chmod(0o700)
        self.cli("add", "third", "demo", self.log)
        self.cli("sync")
        demo.write_text("#!/bin/sh\necho '{\"protocol\":2}'\n")
        self.chat.write_text(json.dumps([{}, self.data]))
        self.cli("add", "online", "chatgpt", self.chat)
        output = self.cli("sync", code=1)
        self.assertIn("third failed", output)
        self.assertIn("online partial", output)
        self.assertEqual(len(self.cli("list").splitlines()), 2)

    def test_backup_restore_and_corruption(self):
        self.cli("add", "local", "codex", self.log)
        self.cli("sync")
        backup = self.home / "copy"
        self.cli("backup", backup)
        self.cli("backup", backup, code=1)
        before = self.cli("export")
        self.home = self.home / "restore"
        self.home.mkdir()
        path = self.home / "archive.sqlite"
        backup.rename(path)
        self.cli("verify")
        self.assertEqual(before, self.cli("export"))
        db = sqlite3.connect(path)
        with db:
            db.execute("UPDATE snapshots SET hash='bad'")
        db.close()
        self.cli("verify", code=1)

    def test_verify_rejects_empty_file(self):
        (self.home / "archive.sqlite").write_bytes(b"")
        self.cli("verify", code=1)
