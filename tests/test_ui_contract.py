import re, pathlib
root = pathlib.Path(__file__).parent.parent
js = (root/'web/alphaprime.js').read_text()
py = (root/'internal.py').read_text()
def test_ui_keys_match():
    js_keys = set(re.findall(r'"(alphaprime_\w+)"', js))
    py_keys = set(re.findall(r'ui=\{"(\w+)"', py))
    assert js_keys <= py_keys, f"JS waits for {js_keys-py_keys}, Python returns {py_keys}"
