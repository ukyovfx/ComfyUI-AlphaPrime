"""Contract sensors between web/alphaprime.js and the Python pack (no ComfyUI needed: source text only).

Several names are written by hand on both sides: widget ids, helper node ids, ui keys, format lists, quality
strings, the version. A rename on one side used to fail silently in the browser; these tests fail instead.
They also compile every pack .py file, so a syntax error is caught without importing ComfyUI.
"""
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "web" / "alphaprime.js").read_text(encoding="utf-8")
PY = {p.name: p.read_text(encoding="utf-8") for p in sorted(ROOT.glob("*.py"))}
ALL_PY = "\n".join(PY.values())


def _js_list(name):
    m = re.search(r"const " + name + r" = \[(.*?)\];", JS, re.S)
    assert m, f"const {name} = [...] not found in alphaprime.js"
    return re.findall(r'"(\w+)"', m.group(1))


def _schema_ids():
    """Every input id the generator node declares (io.X.Input("id") and _model_input("id"))."""
    src = PY["node.py"]
    return set(re.findall(r'\.Input\(\s*"(\w+)"', src)) | set(re.findall(r'_model_input\(\s*"(\w+)"', src))


def test_every_pack_python_file_compiles():
    for name, src in PY.items():
        compile(src, name, "exec")


def test_js_widget_lists_name_real_inputs():
    ids = _schema_ids()
    for const in ("ADVANCED", "HIDDEN", "V13_ADVANCED"):
        missing = [n for n in _js_list(const) if n not in ids]
        assert not missing, f"{const} in alphaprime.js lists widgets node.py does not declare: {missing}"


def test_js_widget_accesses_name_real_inputs():
    ids = _schema_ids()
    used = set(re.findall(r"this\.w\.(\w+)", JS))
    missing = sorted(n for n in used if n not in ids)
    assert not missing, f"alphaprime.js reads this.w.<name> for widgets node.py does not declare: {missing}"


def test_js_helper_nodes_exist_in_python():
    declared = set(re.findall(r'_schema\(\s*"(AlphaPrime_\w+)"', PY["internal.py"]))
    declared |= set(re.findall(r'node_id="(AlphaPrime_\w+)"', ALL_PY))
    used = set(re.findall(r'class_type:\s*"(AlphaPrime_\w+)"', JS))
    assert used, "no AlphaPrime_* helper nodes found in alphaprime.js (regex out of date?)"
    assert used <= declared, f"alphaprime.js queues helper nodes that do not exist: {sorted(used - declared)}"


def test_js_node_ids_match_python():
    for const in ("NODE", "LEGACY"):
        m = re.search(r"const " + const + r' = "(\w+)"', JS)
        assert m, f"const {const} not found in alphaprime.js"
        assert f'node_id="{m.group(1)}"' in ALL_PY, f"{const}={m.group(1)} is not a node_id in the pack"
    m = re.search(r"const BRANDED = \[(.*?)\];", JS, re.S)
    assert m, "BRANDED list not found in alphaprime.js"
    for name in re.findall(r'"(\w+)"', m.group(1)):
        assert f'"{name}"' in ALL_PY, f"BRANDED names a node the pack does not define: {name}"


def test_ui_keys_the_js_reads_are_sent_by_python():
    internal = PY["internal.py"]
    keys = set(re.findall(r'"(alphaprime_\w+)"', JS)) | {"pro_alpha", "previews"}
    for k in keys:
        assert f'"{k}"' in internal, f"alphaprime.js reads ui key {k!r} that internal.py never sends"


def test_format_choices_match():
    m = re.search(r"^FORMATS = \[(.*?)\]", PY["internal.py"], re.M)
    assert m, "FORMATS not found in internal.py"
    py = re.findall(r'"(\w+)"', m.group(1))
    m = re.search(r"for \(const \[v, t\] of \[(\[.*?\])\]\) \{\s*const o = el\(\"option\", null, t\); o\.value = v; this\.formatSel", JS)
    assert m, "the formatSel option loop was not found in alphaprime.js (regex out of date?)"
    assert re.findall(r'\["(\w+)",', m.group(1)) == py


def test_quality_strings_the_js_sets_exist_in_python():
    for q in ("Best (v12, 2 LTX passes)", "Fast (v7, 1 LTX pass)"):
        assert q in JS and q in PY["node.py"], f"quality string {q!r} differs between alphaprime.js and node.py"


def test_versions_agree():
    m = re.search(r'^version = "([^"]+)"', (ROOT / "pyproject.toml").read_text(encoding="utf-8"), re.M)
    j = re.search(r'const VERSION = "([^"]+)"', JS)
    assert m and j
    assert m.group(1) == j.group(1), f"pyproject {m.group(1)} vs alphaprime.js {j.group(1)}"
