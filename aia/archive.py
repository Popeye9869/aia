import hashlib
import json
import sqlite3
from datetime import datetime, timezone


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def encode(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, allow_nan=False)


def digest(body):
    return hashlib.sha256(body.encode()).hexdigest()


def connect(path, initialize=False):
    db = sqlite3.connect(path, timeout=30)
    db.row_factory = sqlite3.Row
    if not initialize:
        tables = {
            row[0]
            for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
        if not {"sources", "snapshots"} <= tables:
            db.close()
            raise ValueError("invalid archive schema")
        return db
    db.executescript("""
 CREATE TABLE IF NOT EXISTS sources(
 name TEXT PRIMARY KEY, plugin TEXT NOT NULL,path TEXT NOT NULL,
 state TEXT DEFAULT 'new',last_ok TEXT, detail TEXT);
 CREATE TABLE IF NOT EXISTS snapshots(
 id INTEGER PRIMARY KEY, source TEXT NOT NULL, origin TEXT NOT NULL,
 captured TEXT, version TEXT, hash TEXT, body TEXT,
 UNIQUE(source,origin,hash));
 CREATE INDEX IF NOT EXISTS history ON snapshots(source,origin,id);
 """)
    return db


def validate(record):
    if (
        not isinstance(record, dict)
        or not isinstance(record.get("id"), str)
        or not record["id"].strip()
    ):
        raise ValueError("missing conversation id")
    if (
        not isinstance(record.get("title"), str)
        or "raw" not in record
        or not isinstance(record.get("events"), list)
    ):
        raise ValueError("expected title, raw and events")
    for e in record["events"]:
        if not isinstance(e, dict) or not all(
            isinstance(e.get(k), str) for k in ("role", "text")
        ):
            raise ValueError("invalid event")


def save(db, source, version, record):
    validate(record)
    body = encode(record)
    with db:
        return db.execute(
            """INSERT INTO snapshots(source,origin,captured,version,hash,body)
   VALUES(?,?,?,?,?,?) ON CONFLICT(source,origin,hash) DO NOTHING""",
            (source, record["id"], now(), version, digest(body), body),
        ).rowcount


def records(db, source=None, history=False, key=None):
    sql = "SELECT * FROM snapshots WHERE 1"
    args = []
    if key is not None:
        sql += " AND id=?"
        args.append(key)
    elif not history:
        sql += " AND id IN (SELECT max(id) FROM snapshots GROUP BY source,origin)"
    if source:
        sql += " AND source=?"
        args.append(source)
    for row in db.execute(sql + " ORDER BY id DESC", args):
        data = dict(row)
        data["conversation"] = json.loads(data.pop("body"))
        yield data


def matches(conversation, query):
    for value in [conversation["title"], *(e["text"] for e in conversation["events"])]:
        i = value.casefold().find(query.casefold())
        if i >= 0:
            return " ".join(value[max(0, i - 30) : i + len(query) + 80].split())
    return None


def markdown(item):
    c = item["conversation"]
    yield f"# {c['title']}\n\n{item['source']} / {item['origin']} · #{item['id']}\n"
    for e in c["events"]:
        meta = " ".join(
            f"{k}={e[k]}"
            for k in ("id", "parent", "time", "model")
            if e.get(k) is not None
        )
        yield f"## {e['role']} {meta}\n\n{e['text']}\n"


def verify(db):
    if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
        raise ValueError("SQLite integrity check failed")
    count = 0
    for r in db.execute("SELECT * FROM snapshots"):
        obj = json.loads(r["body"])
        validate(obj)
        if digest(r["body"]) != r["hash"] or obj["id"] != r["origin"]:
            raise ValueError(f"damaged snapshot {r['id']}")
        count += 1
    return count
