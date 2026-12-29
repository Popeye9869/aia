import json
from pathlib import Path

INFO = {
    "protocol": 1,
    "version": "1.0",
    "scope": "ChatGPT 解压后的 conversations.json 或分片目录，仅导出中已有的节点，不下载附件或在线更新",
}


def parse(c):
    events = []
    for node_id, node in c["mapping"].items():
        m = node.get("message")
        if m is None:
            continue
        content = m["content"]
        parts = content.get("parts", [content])
        events.append(
            dict(
                id=node_id,
                parent=node.get("parent"),
                role=m["author"]["role"],
                time=m.get("create_time"),
                model=(m.get("metadata") or {}).get("model_slug"),
                text="\n".join(
                    p if isinstance(p, str) else json.dumps(p, ensure_ascii=False)
                    for p in parts
                ),
            )
        )
    return dict(
        id=c.get("conversation_id") or c["id"],
        title=c.get("title") or "Untitled",
        events=events,
        raw=c,
    )


def scan(path):
    path = Path(path)
    files = sorted(path.glob("conversations*.json")) if path.is_dir() else [path]
    if not files:
        yield {"error": "no conversations JSON files"}
    for f in files:
        try:
            rows = json.loads(f.read_bytes())
            if not isinstance(rows, list):
                raise ValueError("expected conversation array")
        except Exception as exc:
            yield {"error": f"{f.name}: {exc}"}
            continue
        for index, c in enumerate(rows):
            try:
                yield parse(c)
            except Exception as exc:
                yield {"error": f"{f.name}[{index}]: {exc}"}
