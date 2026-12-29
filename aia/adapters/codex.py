import json
from pathlib import Path

INFO = {
    "protocol": 1,
    "version": "1.0",
    "scope": "Codex rollout JSONL 文件或目录，重扫本地日志，不读取外部附件",
}


def parse(file):
    rows = [json.loads(line) for line in file.read_bytes().splitlines() if line.strip()]
    if not rows or rows[0]["type"] != "session_meta":
        raise ValueError("expected session_meta")
    sid = rows[0]["payload"]["id"]
    events = []
    title = None
    for row in rows[1:]:
        kind = row["type"]
        p = row["payload"]
        if kind == "response_item" and p.get("type") == "message":
            role = p["role"]
            text = "\n".join(
                b["text"]
                if isinstance(b, dict) and "text" in b
                else json.dumps(b, ensure_ascii=False)
                for b in p["content"]
            )
            if role == "user" and not title:
                title = text.strip()[:100]
        else:
            role = p.get("type", kind) if isinstance(p, dict) else kind
            text = json.dumps(p, ensure_ascii=False)
        events.append(dict(role=role, text=text, time=row.get("timestamp")))
    return dict(id=sid, title=title or sid, events=events, raw=rows)


def scan(path):
    path = Path(path)
    found = False
    for f in [path] if path.is_file() else path.rglob("rollout-*.jsonl"):
        found = True
        try:
            yield parse(f)
        except Exception as exc:
            yield {"error": f"{f.name}: {exc}"}
    if not found:
        yield {"error": "no rollout files found"}
