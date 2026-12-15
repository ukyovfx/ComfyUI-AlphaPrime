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


def _load_fns(src, names, extra=None):
    import ast, os
    ns = {"os": os, **(extra or {})}
    for n in ast.parse(src).body:
        if isinstance(n, ast.FunctionDef) and n.name in names:
            exec(compile(ast.Module([n], []), "internal", "exec"), ns)
    return [ns[k] for k in names]


def test_output_folder_absolute_or_relative():
    """Output folder: a relative prefix stays under ComfyUI/output, an absolute one is used as given (anywhere);
    the node (_out_dir) and the info route (_folder_for_prefix) agree."""
    import os, tempfile, types
    with tempfile.TemporaryDirectory() as tmp:
        out_base = os.path.join(tmp, "output")
        os.makedirs(out_base)
        elsewhere = os.path.join(tmp, "elsewhere", "shot01")
        fp = types.SimpleNamespace(get_output_directory=lambda: out_base)
        (out_dir,) = _load_fns(py, ["_out_dir"], {"folder_paths": fp})
        (folder_for,) = _load_fns((root/'__init__.py').read_text(), ["_folder_for_prefix"])
        real = os.path.realpath
        assert out_dir("alphaprime/shot") == real(os.path.join(out_base, "alphaprime", "shot"))
        assert out_dir(elsewhere) == real(elsewhere) and os.path.isdir(elsewhere)
        try:
            out_dir("../escape")
            assert False, "a relative prefix must not leave ComfyUI/output"
        except ValueError:
            pass
        assert folder_for(out_base, "a/b") == real(os.path.join(out_base, "a", "b"))
        assert folder_for(out_base, elsewhere) == real(elsewhere)
        assert folder_for(out_base, "../escape") == ""


def _read_exr(path):
    """Minimal reader for the uncompressed scanline EXR that _write_exr_py writes: {channel: [H,W] float32}."""
    import struct
    import numpy as np
    b = open(path, "rb").read()
    assert b[:4] == b"\x76\x2f\x31\x01", "not an EXR"
    pos, attrs = 8, {}
    while b[pos] != 0:
        end = b.index(b"\0", pos); name = b[pos:end].decode(); pos = end + 1
        end = b.index(b"\0", pos); pos = end + 1
        size = struct.unpack_from("<i", b, pos)[0]; pos += 4
        attrs[name] = b[pos:pos + size]; pos += size
    pos += 1
    xmin, ymin, xmax, ymax = struct.unpack("<iiii", attrs["dataWindow"])
    w, h = xmax - xmin + 1, ymax - ymin + 1
    chans, p = [], 0
    while attrs["channels"][p] != 0:
        end = attrs["channels"].index(b"\0", p); name = attrs["channels"][p:end].decode()
        ptype = struct.unpack_from("<i", attrs["channels"], end + 1)[0]
        chans.append((name, ptype)); p = end + 1 + 16
    dts = {1: np.dtype("<f2"), 2: np.dtype("<f4")}
    offsets = np.frombuffer(b, "<u8", h, pos)
    out = {n: np.empty((h, w), np.float32) for n, _ in chans}
    for y in range(h):
        o = int(offsets[y])
        assert struct.unpack_from("<i", b, o)[0] == y
        o += 8
        for n, t in chans:
            dt = dts[t]
            out[n][y] = np.frombuffer(b, dt, w, o); o += w * dt.itemsize
    return out


def test_exr_fallback_writer_roundtrip():
    """Render failed with 'cv2.imwrite could not find a writer for the specified extension' when OpenCV had no EXR
    codec. _write_exr_py (the fallback) is measured here: write real files, read them back, compare the pixels."""
    import os, tempfile
    import pytest
    np = pytest.importorskip("numpy")
    (write,) = _load_fns(py, ["_write_exr_py"], {"np": np})
    rng = np.random.default_rng(0)
    alpha = rng.random((6, 9)).astype(np.float32)
    bgra = rng.random((5, 7, 4)).astype(np.float32)
    with tempfile.TemporaryDirectory() as tmp:
        for half in (False, True):
            tol = 1e-3 if half else 0.0
            p = os.path.join(tmp, f"alpha_1001_{int(half)}.exr")
            write(p, alpha, half)
            got = _read_exr(p)
            assert list(got) == ["Y"] and np.abs(got["Y"] - alpha).max() <= tol
            p = os.path.join(tmp, f"rgba_1001_{int(half)}.exr")
            write(p, bgra, half)
            got = _read_exr(p)
            assert list(got) == ["A", "B", "G", "R"], "channels must be sorted A,B,G,R"
            for name, i in (("B", 0), ("G", 1), ("R", 2), ("A", 3)):
                assert np.abs(got[name] - bgra[..., i]).max() <= tol, name
        try:  # when OpenCV can read EXR here, it must agree with our own reader
            os.environ.setdefault("OPENCV_IO_ENABLE_OPENEXR", "1")
            import cv2
            ref = cv2.imread(os.path.join(tmp, "alpha_1001_0.exr"), cv2.IMREAD_UNCHANGED)
        except ImportError:
            ref = None
        if ref is not None:
            assert np.abs(ref.reshape(alpha.shape) - alpha).max() == 0.0


def test_exr_save_never_depends_on_opencv_flag():
    """_save/_save_rgba go through _write_exr (OpenCV, then the built-in writer); the env flag is set before cv2 loads."""
    assert py.count("_write_exr(") >= 3 and "ok = cv2.imwrite(path, a.astype" not in py
    assert py.index('os.environ.setdefault("OPENCV_IO_ENABLE_OPENEXR"') < py.index("import cv2")
    assert 'OPENCV_IO_ENABLE_OPENEXR' in (root/'__init__.py').read_text()


def test_output_folder_ui_accepts_absolute():
    """The picker no longer refuses folders outside ComfyUI/output."""
    assert "data.outside" not in js and "const isAbsPath" in js


def test_file_name_stem_and_digits():
    """The picker's File name box mirrors internal._stem/_digits (what the node really writes)."""
    stem, digits = _load_fns(py, ["_stem", "_digits"])
    assert stem("alpha") == "alpha"
    assert stem("  my shot ") == "my_shot"
    assert stem("") == "alpha" and stem(None) == "alpha" and stem("...") == "alpha"
    assert stem("../x/y") == "_x_y"
    assert "/" not in stem("a/b") and "\\" not in stem("a\\b")
    assert len(stem("x" * 200)) == 64
    assert digits(4) == 4 and digits(0) == 1 and digits(99) == 8 and digits("x") == 4 and digits(None) == 4


def test_file_name_widgets_wired_both_sides():
    """file_prefix / frame_digits: node input -> Final/EdgeColour input -> _save; the JS keeps the same clamps."""
    for k in ("file_prefix", "frame_digits"):
        assert f'.Input("{k}"' in node_py and f'.Input("{k}"' in py, k
        assert f"this.w.{k}" in js, k
    assert "file_prefix=file_prefix, frame_digits=frame_digits" in node_py
    assert "frame_digits=frame_digits" in node_py.split("AlphaPrime_EdgeColour")[1]
    assert 'replace(/[^A-Za-z0-9._-]/g, "_")' in js and "Math.max(1, Math.min(8, v))" in js
    assert 're.sub(r"[^A-Za-z0-9._-]", "_"' in py and "max(1, min(8, int(n)))" in py


def test_hash_pattern_name_box():
    """File name box is a #### pattern: the # count is frame_digits, no digits select, defaults agree (4) on both sides."""
    assert "digitsSel" not in js and "DIGIT_CHOICES" not in js
    assert "const DEFAULT_DIGITS = 4;" in js
    assert re.search(r'io\.Int\.Input\("frame_digits", default=4,', node_py)
    assert "frame_digits=4):" in node_py


def test_start_frame_box_wired_both_sides():
    """Start frame box = the node's first_frame widget: default 1001 on both sides, shown in the Render panel (not Advanced)."""
    assert "const DEFAULT_START = 1001;" in js
    assert re.search(r'io\.Int\.Input\("first_frame", default=1001,', node_py)
    assert "fps=24.0, first_frame=1001," in node_py
    advanced = re.search(r'const ADVANCED = \[(.*?)\];', js, re.S).group(1)
    assert '"first_frame"' not in advanced, "first_frame is the Start frame box now, not an Advanced widget"
    assert "this.startBox" in js and "hideWidget(this.w.first_frame)" in js


def test_screens_show_only_their_own_items():
    """Plate / Subject / Render: the Output panel, preset, Preview, Render, QC and the Pick/Result tabs are Render-only."""
    body = re.search(r"const onRender = mode === \"render\";(.*?)this\.previewBtn\.disabled", js, re.S).group(1)
    for item in ("tabs", "qc", "outPanel", "newBtn"):
        assert re.search(rf"this\.{item}\.hidden = [^;]*onRender", body), f"{item} must be hidden outside the Render screen"
    assert "this.presetSel.hidden = this.previewBtn.hidden = this.runBtn.hidden = !onRender" in body
    assert 'this.layers.hidden = mode !== "subject"' in body


def test_keyframe_markers_recorded_on_select_and_find():
    """Selecting a subject (detection or clicked point) and Find each record their frame in picks.keys; a re-Find keeps
    the old ones, and the scrubber draws them (target ringed)."""
    for fn in ("selectSubject(t, subs", "async pickPoint(", "async detectInner("):
        body = js.split(fn, 1)[1].split("\n    }\n", 1)[0]
        assert "this.noteKey(" in body, f"{fn.strip()} must record a keyframe"
    assert "keys: old.keys" in js, "keepPicks must carry the keyframes over a re-Find"
    assert 'el("i", isT ? "key tgt" : "key")' in js


def test_clearing_picks_removes_every_keyframe_marker():
    """Clear picks / New subject must not carry `keys` over, and deleting a layer drops its frame's marker."""
    for fn in ("this.clearBtn.onclick", "    newSubject()"):
        body = js.split(fn, 1)[1].split("this.parts = {};", 1)[0]
        assert "keys" not in body.replace("no keys", "").replace("No `keys`", ""), f"{fn.strip()} must not keep keyframes"
    body = js.split("    deleteLayer(p, at) {", 1)[1].split("\n    }\n", 1)[0]
    assert "this.picks.keys" in body, "deleteLayer must drop the keyframe markers of what it deleted"


_STATE_JS = r"""
const src = process.argv[1];  // node -e <code> <file>: the file is argv[1]
const fs = require("fs");
const js = fs.readFileSync(src, "utf8");
const fn = (name) => { const m = new RegExp(`^    (?:async )?${name}\\(.*?\\) \\{\\n[\\s\\S]*?\\n    \\}\\n`, "m").exec(js); if (!m) throw new Error("missing " + name); return m[0]; };
const top = (re) => { const m = re.exec(js); if (!m) throw new Error("missing " + re); return m[0]; };
const helpers = top(/const keyOf = [^\n]*\n/) + top(/function targetIdFor[\s\S]*?\n\}\n/);
const body = ["shownSubjects", "deleteLayer", "noteKey", "pruneKeys", "setSpan"].map(fn).join("\n");
const Picker = new Function(`${helpers}\nreturn class P {\n${body}\n};`)();
const box = (x) => [x, 0.5, 0.2, 0.4];
const sub = (id, x, file) => ({ id, box: box(x), mask: { filename: file } });
const mk = () => {
  const p = new Picker();
  Object.assign(p, { info: { frames: 100 }, frame: 0, maskHidden: false, layerHidden: new Set(), parts: {}, hoverId: null,
    frameSubjects: {}, subjects: [], picks: { cuts: [], adds: [], others: [] }, writePicks() {}, render() {} });
  return p;
};
const visibleKeys = (p) => (p.picks.target ? [...new Set([...(p.picks.keys || []), p.picks.target.frame])] : []);
const out = [];
const check = (name, cond) => { out.push([name, !!cond]); };
// 1) delete the target layer on its own frame -> no marker left
let p = mk();
let a = [sub(0, 0.3, "a0"), sub(1, 0.7, "a1")];
p.frameSubjects[10] = a; p.subjects = a; p.picks.detect = { frame: 10, subjects: a };
p.frame = 10; p.picks.target = { id: 1, frame: 10, box: a[1].box }; p.noteKey(10);
p.deleteLayer(a[1], 10);
check("own frame: target gone", !p.picks.target); check("own frame: no key markers", visibleKeys(p).length === 0 && p.picks.keys === undefined);
// 2) target picked on frame 10, user scrubs to frame 40 (Shift+Find set), deletes the lit chip there
p = mk();
a = [sub(0, 0.3, "a0"), sub(1, 0.7, "a1")];
const b = [sub(0, 0.31, "b0"), sub(1, 0.69, "b1")];
p.frameSubjects[10] = a; p.frameSubjects[40] = b; p.subjects = a; p.picks.detect = { frame: 10, subjects: a };
p.picks.target = { id: 1, frame: 10, box: a[1].box }; p.noteKey(10); p.noteKey(40);
p.frame = 40;
p.deleteLayer(b[1], 40);
check("off frame: target gone", !p.picks.target); check("off frame: no key markers", visibleKeys(p).length === 0 && p.picks.keys === undefined);
// 3) deleting a NON-target layer keeps the pick and its marker
p = mk();
a = [sub(0, 0.3, "a0"), sub(1, 0.7, "a1")];
p.frameSubjects[10] = a; p.subjects = a; p.picks.detect = { frame: 10, subjects: a };
p.picks.target = { id: 1, frame: 10, box: a[1].box }; p.noteKey(10); p.frame = 10;
p.deleteLayer(a[0], 10);
check("other layer: target kept", p.picks.target?.id === 1); check("other layer: marker kept", visibleKeys(p).join() === "10");
// 4) All button (setSpan null) never touches keys/target
p.picks.span = { in: 5, out: 9 }; p.setSpan(null);
check("All: span reset only", p.picks.span === undefined && p.picks.target && visibleKeys(p).join() === "10");
// 5) prune: no target -> no keys; keys outside the plate dropped
p = mk(); p.picks.keys = [3, 4];
check("prune: no target drops keys", p.pruneKeys() === true && p.picks.keys === undefined);
p = mk(); p.picks.target = { id: 0, frame: 3, box: box(0.5) }; p.picks.keys = [3, 500, -1];
p.pruneKeys(); check("prune: out of range dropped", p.picks.keys.join() === "3");
console.log(JSON.stringify(out));
"""


def test_keyframe_marker_state_transitions():
    """State transitions of the keyframe markers, run on the picker's REAL methods under node (skipped without node):
    delete the target layer on its frame / on another frame, delete another layer, All, prune."""
    import json, shutil, subprocess
    import pytest
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, "-e", _STATE_JS, str(root/'web/alphaprime.js')], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    results = json.loads(r.stdout.strip().splitlines()[-1])
    bad = [n for n, ok in results if not ok]
    assert not bad and len(results) >= 9, f"failed state checks: {bad}"


def test_all_button_only_resets_span_and_goes_through_undo():
    """All = back to the full span: it must not touch picks/keys, and it must be an undoable write."""
    body = js.split("    setSpan(which) {", 1)[1].split("\n    }\n", 1)[0]
    assert "delete this.picks.span" in body
    for forbidden in ("keys", "cuts", "adds", "others", "target", "detect"):
        assert forbidden not in body, f"setSpan must not touch {forbidden}"
    assert "this.writePicks()" in body, "setSpan must write through writePicks so Ctrl+Z restores it"


def test_output_info_lookup_cannot_loop_or_go_stale():
    """Saves-to lookup: a prefix typed during a request is re-asked after it, a refused/unanswered prefix is not asked
    again (no 250 ms retry loop), and a refused relative prefix is shown as such instead of a made-up folder."""
    assert "this._outAsked !== prefix" in js and "this._outFetching = false;\n                this._outAsked = prefix;" in js
    assert "this._outBad = prefix" in js and "must stay inside ComfyUI/output" in js


def test_layer_export_keeps_chosen_folder():
    """Exporting one layer must not throw away an absolute output folder: it goes to a sibling folder."""
    assert "const siblingPrefix" in js and "siblingPrefix(this.w.filename_prefix.value, name)" in js
    assert 'filename_prefix.value = `alphaprime/${name}`' not in js


def test_picks_keys_written_by_js():
    """node.py reads these keys from the picks JSON; the picker must write each one."""
    read = set(re.findall(r'p\[\"(\w+)\"\]', node_py)) | set(re.findall(r'p\.get\(\"(\w+)\"', node_py))
    missing = {k for k in read if not re.search(rf'\b{k}\b', js)}
    assert not missing, f"node.py reads picks keys the picker never mentions: {sorted(missing)}"
