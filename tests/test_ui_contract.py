import re, pathlib
root = pathlib.Path(__file__).parent.parent
js = (root/'web/alphaprime.js').read_text()
py = (root/'internal.py').read_text()
node_py = (root/'node.py').read_text()
def test_ui_keys_match():
    js_keys = set(re.findall(r'"(alphaprime_\w+)"', js))
    py_keys = set(re.findall(r'ui=\{"(\w+)"', py))
    assert js_keys <= py_keys, f"JS waits for {js_keys-py_keys}, Python returns {py_keys}"


def test_js_widget_names_exist_in_schema():
    """Every widget the picker reads or hides must be an input of the node: a renamed/removed input otherwise
    fails silently in the UI (hideWidget / this.w.<name> on undefined is skipped, never reported)."""
    schema = set(re.findall(r'\.Input\("(\w+)"', node_py)) | set(re.findall(r'_model_input\("(\w+)"', node_py))
    used = set(re.findall(r'this\.w\.(\w+)', js))
    for lst in ("ADVANCED", "HIDDEN", "V13_ADVANCED"):
        body = re.search(rf'const {lst} = \[(.*?)\];', js, re.S).group(1)
        used |= set(re.findall(r'"(\w+)"', body))
    assert used <= schema, f"JS uses widgets that node.py does not define: {sorted(used - schema)}"


def test_js_routes_exist_on_server():
    """Every /alphaprime/<route> the picker calls must be registered in __init__.py (a typo is a silent 404)."""
    init_py = (root/'__init__.py').read_text()
    used = set(re.findall(r'/alphaprime/(\w+)', js))
    served = set(re.findall(r'routes\.(?:get|post)\("/alphaprime/(\w+)"', init_py))
    assert used <= served, f"JS calls routes the server does not register: {sorted(used - served)}"


def test_prefix_for_folder():
    """Browse-folder answer -> filename_prefix: relative, '/' separators, never the output root or outside it."""
    import ast, os, tempfile
    src = (root/'__init__.py').read_text()
    fn = next(n for n in ast.parse(src).body if isinstance(n, ast.FunctionDef) and n.name == "_prefix_for_folder")
    ns = {"os": os}
    exec(compile(ast.Module([fn], []), "init", "exec"), ns)
    f = ns["_prefix_for_folder"]
    with tempfile.TemporaryDirectory() as base:
        assert f(base, os.path.join(base, "alphaprime", "shot")) == "alphaprime/shot"
        assert f(base, base) is None
        assert f(base, os.path.dirname(base)) is None
        assert f(base, os.path.join(base, "..", "elsewhere")) is None


def test_picks_keys_written_by_js():
    """node.py reads these keys from the picks JSON; the picker must write each one."""
    read = set(re.findall(r'p\[\"(\w+)\"\]', node_py)) | set(re.findall(r'p\.get\(\"(\w+)\"', node_py))
    missing = {k for k in read if not re.search(rf'\b{k}\b', js)}
    assert not missing, f"node.py reads picks keys the picker never mentions: {sorted(missing)}"
