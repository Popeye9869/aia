import argparse
import os
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

from . import archive, plugins


def arguments():
    p = argparse.ArgumentParser(prog="aia")
    sub = p.add_subparsers(dest="action", required=True)
    for cmd in ["init", "plugins", "status", "verify"]:
        sub.add_parser(cmd)
    add = sub.add_parser("add", help="register a source")
    for field in ["name", "plugin", "path"]:
        add.add_argument(field)
    sub.add_parser("sync").add_argument("name", nargs="?")
    for cmd in ["list", "search", "show", "export"]:
        q = sub.add_parser(cmd)
        if cmd == "search":
            q.add_argument("query")
        if cmd in ["show", "export"]:
            q.add_argument("key", type=int, nargs=None if cmd == "show" else "?")
        if cmd != "show":
            q.add_argument("--source")
            q.add_argument("--history", action="store_true")
        if cmd == "export":
            q.add_argument("--format", choices=["md", "jsonl"], default="jsonl")
    sub.add_parser("backup").add_argument("file", type=Path)
    return p.parse_args()


def clean(s):
    return "".join(ch if ch.isprintable() or ch in "\n\t" else "?" for ch in s)


def execute(a, home, db):
    cmd = a.action
    registry = plugins.discover(home)
    if cmd == "init":
        print(home)
    elif cmd == "plugins":
        for name, plugin in registry.items():
            try:
                print(name, archive.encode(plugins.load(plugin)[0]))
            except Exception as exc:
                print(name, "unavailable", exc, file=sys.stderr)
    elif cmd == "add":
        if a.plugin not in registry:
            raise ValueError("unknown plugin")
        with db:
            db.execute(
                "INSERT INTO sources(name,plugin,path) VALUES(?,?,?)",
                (a.name, a.plugin, str(Path(a.path).expanduser().absolute())),
            )
    elif cmd == "status":
        for row in db.execute("SELECT * FROM sources"):
            print(archive.encode(dict(row)))
    elif cmd == "sync":
        sources = db.execute(
            "SELECT * FROM sources WHERE ? IS NULL OR name=?", (a.name, a.name)
        ).fetchall()
        if not sources:
            raise ValueError("no matching source")
        failed = False
        for source in sources:
            failed |= plugins.sync(db, registry, source)
        return int(failed)
    elif cmd == "verify":
        print("ok", archive.verify(db), "snapshots")
    elif cmd == "backup":
        with a.file.open("xb"):
            pass
        try:
            with closing(sqlite3.connect(a.file)) as dest:
                dest.row_factory = sqlite3.Row
                db.backup(dest)
                archive.verify(dest)
        except BaseException:
            a.file.unlink()
            raise
    else:
        key = getattr(a, "key", None)
        found = False
        for item in archive.records(
            db, getattr(a, "source", None), getattr(a, "history", False), key
        ):
            found = True
            c = item["conversation"]
            if cmd in ("search", "list"):
                snippet = archive.matches(c, a.query) if cmd == "search" else ""
                if snippet is not None:
                    print(
                        clean(
                            f"{item['id']}\t{item['source']}\t{' '.join(c['title'].split())}\t{snippet}"
                        )
                    )
            elif cmd == "export" and a.format == "jsonl":
                print(archive.encode(item))
            else:
                for line in archive.markdown(item):
                    print(clean(line) if cmd == "show" else line)
        if key is not None and not found:
            raise ValueError("unknown snapshot")


def main():
    a = arguments()
    os.umask(0o077)
    home = Path(os.getenv("AIA_HOME", "~/.local/share/aia")).expanduser().absolute()
    try:
        (home / "plugins").mkdir(parents=True, exist_ok=True)
        path = home / "archive.sqlite"
        if not path.exists() and a.action not in ("init", "add", "plugins"):
            raise ValueError("run aia init first")
        with closing(archive.connect(path, initialize=not path.exists())) as db:
            return execute(a, home, db)
    except (ValueError, OSError, sqlite3.Error) as exc:
        print("aia:", exc, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
