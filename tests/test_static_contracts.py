"""Sensors for contracts that are written by hand on two sides (or not at all) and fail silently at run time.

No ComfyUI needed: they read the source files. Each one stands for a bug that was found by reading, not by a test:
- an undefined global (`torch` in _video.py) only blows up on the first real render;
- the JS helper graphs name internal node ids that must exist in internal.py;
- the version and the detection cap live in both languages;
- the Clear picks button once dropped `view`, so a reopened workflow forgot its plate.
"""
import ast
import builtins
import pathlib
import re

ROOT = pathlib.Path(__file__).parent.parent
JS = (ROOT / "web" / "alphaprime.js").read_text(encoding="utf-8")
PY_FILES = sorted(p for p in ROOT.glob("*.py"))


def _bound(tree):
    """Every name bound anywhere in the module (any scope): deliberately lax, so only a name that is bound
    NOWHERE (a missing import, a typo) is reported."""
    names = set(dir(builtins)) | {"__file__", "__name__", "__doc__", "__package__", "__spec__"}
    for n in ast.walk(tree):
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            names.add(n.name)
        elif isinstance(n, ast.arg):
            names.add(n.arg)
        elif isinstance(n, ast.Name) and isinstance(n.ctx, (ast.Store, ast.Del)):
            names.add(n.id)
        elif isinstance(n, (ast.Import, ast.ImportFrom)):
            names.update((a.asname or a.name).split(".")[0] for a in n.names)
        elif isinstance(n, ast.ExceptHandler) and n.name:
            names.add(n.name)
        elif isinstance(n, (ast.Global, ast.Nonlocal)):
            names.update(n.names)
        elif type(n).__name__ in ("MatchAs", "MatchStar") and getattr(n, "name", None):
            names.add(n.name)
        elif type(n).__name__ == "MatchMapping" and getattr(n, "rest", None):
            names.add(n.rest)
    return names


def test_no_undefined_global_names():
    problems = []
    for path in PY_FILES:
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        bound = _bound(tree)
        for n in ast.walk(tree):
            if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load) and n.id not in bound:
                problems.append(f"{path.name}:{n.lineno} {n.id}")
    assert not problems, "names used but never imported/defined: " + ", ".join(problems)


def test_js_helper_graphs_use_existing_internal_nodes():
    """The picker builds small graphs by class name (AlphaPrime_Frame ...): a renamed node fails only on Find / Load."""
    used = set(re.findall(r'class_type:\s*"(AlphaPrime_\w+)"', JS))
    defined = set(re.findall(r'_schema\("(AlphaPrime_\w+)"', (ROOT / "internal.py").read_text(encoding="utf-8")))
    defined |= set(re.findall(r'node_id="(AlphaPrime_\w+)"', (ROOT / "sequence.py").read_text(encoding="utf-8")))
    assert used, "no helper node names found: the regex no longer matches the JS"
    assert used <= defined, f"JS queues nodes that do not exist: {sorted(used - defined)}"


def test_js_version_matches_pyproject():
    js_v = re.search(r'const VERSION = "([^"]+)"', JS).group(1)
    py_v = re.search(r'^version = "([^"]+)"', (ROOT / "pyproject.toml").read_text(encoding="utf-8"), re.M).group(1)
    assert js_v == py_v, f"web/alphaprime.js VERSION {js_v} != pyproject.toml version {py_v}"


def test_detection_cap_is_the_same_in_js_and_report_node():
    js_cap = int(re.search(r"const MAX_DETECTIONS = (\d+)", JS).group(1))
    py = (ROOT / "internal.py").read_text(encoding="utf-8")
    py_cap = int(re.search(r"reverse=True\)\[:(\d+)\]", py).group(1))
    assert js_cap == py_cap, f"Find cap: JS {js_cap} vs AlphaPrime_DetectReport {py_cap}"


def test_clear_picks_keeps_the_plate_view():
    """picks.view is how a reopened workflow knows its plate; every place that rebuilds the picks object must carry it."""
    body = re.search(r"this\.clearBtn\.onclick = \(\) => \{(.*?)\n        \};", JS, re.S).group(1)
    assert "view:" in body, "Clear picks drops picks.view: a saved workflow would reopen without its plate"
    body = re.search(r"newSubject\(\) \{(.*?)\n    \}\n", JS, re.S).group(1)
    assert "view:" in body, "New subject drops picks.view"


def test_every_listener_added_to_api_is_removable():
    """addEventListener on the global api needs a matching removal when the node goes away (destroy())."""
    added = set(re.findall(r'api\.addEventListener\("(\w+)", this\.\w+\)', JS))
    removed = set(re.findall(r'api\.removeEventListener\("(\w+)", this\.\w+\)', JS))
    assert added <= removed, f"listeners never removed: {sorted(added - removed)}"
