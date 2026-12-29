import importlib
import json
import pkgutil
import subprocess

from . import adapters
from .archive import now, save


def discover(home):
    plugins = {m.name: m.name for m in pkgutil.iter_modules(adapters.__path__)}
    for p in (home / "plugins").glob("*"):
        if p.is_file() and not p.name.startswith("."):
            plugins.setdefault(p.name, p)
    return plugins


def run_plugin(path, *args):
    return subprocess.run(
        [str(path), *args],
        capture_output=True,
        check=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    ).stdout


def load(plugin):
    if isinstance(plugin, str):
        module = importlib.import_module(f"{adapters.__name__}.{plugin}")
        info, scan = module.INFO, module.scan
    else:
        info = json.loads(run_plugin(plugin, "info"))

        def scan(path):
            for line in run_plugin(plugin, "scan", path).splitlines():
                try:
                    yield json.loads(line)
                except ValueError as e:
                    yield {"error": str(e)}

    if info["protocol"] != 1 or not all(
        isinstance(info[k], str) for k in ["version", "scope"]
    ):
        raise ValueError("incompatible plugin")
    return info, scan


def sync(db, plugins, source):
    name = source["name"]
    with db:
        db.execute(
            "UPDATE sources SET state='running',detail=NULL WHERE name=?", (name,)
        )
    seen = added = errors = 0
    problem = ""
    try:
        info, scan = load(plugins[source["plugin"]])
        for record in scan(source["path"]):
            try:
                if isinstance(record, dict) and "error" in record:
                    raise ValueError(record["error"])
                added += save(db, name, info["version"], record)
                seen += 1
            except (TypeError, ValueError) as exc:
                errors += 1
                problem = str(exc)
    except Exception as exc:
        errors += 1
        problem = f"{type(exc).__name__}: {exc}"
    state = ("partial" if seen else "failed") if errors else "ok"
    detail = f"seen={seen} added={added} errors={errors} {problem[:250]}"
    with db:
        db.execute(
            "UPDATE sources SET state=?,detail=?,last_ok=coalesce(?,last_ok) WHERE name=?",
            (state, detail, None if errors else now(), name),
        )
    print(name, state, detail)
    return bool(errors)
