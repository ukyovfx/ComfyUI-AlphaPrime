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


def test_picks_keys_written_by_js():
    """node.py reads these keys from the picks JSON; the picker must write each one."""
    read = set(re.findall(r'p\[\"(\w+)\"\]', node_py)) | set(re.findall(r'p\.get\(\"(\w+)\"', node_py))
    missing = {k for k in read if not re.search(rf'\b{k}\b', js)}
    assert not missing, f"node.py reads picks keys the picker never mentions: {sorted(missing)}"
