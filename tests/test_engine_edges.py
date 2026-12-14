"""Edge-case tests for _engine helpers (no ComfyUI needed; skipped when OpenCV / numpy are missing)."""
import importlib.util
import pathlib

import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("cv2")

_spec = importlib.util.spec_from_file_location("ap_engine", pathlib.Path(__file__).parent.parent / "_engine.py")
E = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(E)


def test_isolate_frame_on_a_tiny_plate_does_not_resize_to_zero():
    # w // 4 and h // 4 are 0 under 4 px: cv2.resize used to be asked for a 0-sized image
    rgb = np.full((6, 6, 3), 100.0, np.float32)
    tgt = np.zeros((6, 6), np.float32)
    others = np.zeros((6, 6), np.float32)
    others[:, 4:] = 1.0
    out = E.isolate_frame(rgb, tgt, others, grow=0, blur=1.0)
    assert out.shape == (6, 6, 3) and np.isfinite(out).all()


def test_isolate_frame_without_others_returns_the_plate_untouched():
    rgb = np.full((8, 8, 3), 50.0, np.float32)
    zero = np.zeros((8, 8), np.float32)
    assert E.isolate_frame(rgb, zero, zero) is rgb


def test_chunk_starts_cover_every_frame_and_end_flush():
    for n, chunk, stride in ((100, 49, 40), (49, 49, 40), (30, 49, 40), (200, 49, 40)):
        starts = E.chunk_starts(n, chunk, stride)
        assert starts[0] == 0 and starts == sorted(set(starts))
        assert starts[-1] + min(chunk, n) >= n  # the last chunk reaches the last frame
        covered = set()
        for s in starts:
            covered.update(range(s, min(n, s + chunk)))
        assert covered == set(range(n))
