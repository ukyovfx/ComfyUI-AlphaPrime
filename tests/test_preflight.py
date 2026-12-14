"""Unit tests for preflight pure helpers (no ComfyUI needed).

In the fork this lives in tests/test_preflight.py and imports
from the pack package the same way the other tests do; here it loads
preflight.py by path so it can run standalone before the patch is applied.
"""
import importlib.util
import pathlib
import unittest

_spec = importlib.util.spec_from_file_location(
    "preflight", pathlib.Path(__file__).parent.parent / "preflight.py")
pf = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(pf)

GB = 1024 ** 3


class TestEstimateVram(unittest.TestCase):
    def test_anchor_case_near_measured_peak(self):
        # cut006: 1920x720 proxy, 49f chunk, native tiles -> measured 14.2GB
        est = pf.estimate_peak_vram_bytes(1920, 720, 49, True, 4096, 1536)
        self.assertGreater(est, 12 * GB)
        self.assertLess(est, 16 * GB)

    def test_no_tiles_when_not_native(self):
        a = pf.estimate_peak_vram_bytes(1920, 1088, 49, False)
        b = pf.estimate_peak_vram_bytes(1920, 1088, 49, True, 1920, 1088)
        self.assertEqual(a, b)  # native == proxy size: no tile term

    def test_scales_with_chunk(self):
        small = pf.estimate_peak_vram_bytes(1920, 1088, 25, False)
        big = pf.estimate_peak_vram_bytes(1920, 1088, 97, False)
        self.assertGreater(big, small)


class TestEstimateSeconds(unittest.TestCase):
    def test_kitchen_faster(self):
        self.assertLess(pf.estimate_ltx_seconds(10, True),
                        pf.estimate_ltx_seconds(10, False))

    def test_ten_passes_anchor(self):
        # 10 chunk-passes x 8 steps x 3.25s = 260s sampling
        self.assertAlmostEqual(pf.estimate_ltx_seconds(10, True), 260.0)


class TestEstimateSteps(unittest.TestCase):
    def test_steps_scale_the_estimate(self):
        # the node's default is 6 steps (Draft too): the estimate must follow it, not the old fixed 8
        self.assertAlmostEqual(pf.estimate_ltx_seconds(10, True, steps=6), 195.0)
        self.assertAlmostEqual(pf.estimate_ltx_seconds(10, True, steps=8), pf.estimate_ltx_seconds(10, True))


class TestVramProblem(unittest.TestCase):
    def test_enough_free(self):
        self.assertIsNone(pf.vram_problem(15 * GB, 16 * GB, 14 * GB))

    def test_below_estimate_but_above_floor_proceeds(self):
        # measured case 2026-12-14: need ~10.31GB estimate, 8.04GB free on
        # a 15.89GB card -- the old check failed the render outright
        self.assertIsNone(pf.vram_problem(int(8.04 * GB), int(15.89 * GB),
                                          int(10.31 * GB)))

    def test_shortage_message_has_numbers(self):
        msg = pf.vram_problem(2 * GB, 16 * GB, 14 * GB)
        self.assertIn("2.00GB", msg)
        self.assertIn("14.00GB", msg)
        self.assertIn("16.00GB", msg)


class TestFitChunkFrames(unittest.TestCase):
    def test_no_shrink_when_it_fits(self):
        self.assertEqual(pf.fit_chunk_frames(15 * GB, 1920, 720, 49, True,
                                             4096, 1536), 49)

    def test_shrinks_in_8n1_steps(self):
        # anchor estimate at 49f is ~14.2GB; 13GB free must drop a step
        fitted = pf.fit_chunk_frames(13 * GB, 1920, 720, 49, True, 4096, 1536)
        self.assertLess(fitted, 49)
        self.assertEqual((fitted - 1) % 8, 0)
        self.assertLessEqual(
            pf.estimate_peak_vram_bytes(1920, 720, fitted, True, 4096, 1536),
            13 * GB)

    def test_never_below_min_chunk(self):
        # base alone exceeds free: return the floor, do not refuse
        self.assertEqual(pf.fit_chunk_frames(6 * GB, 1920, 1088, 49, False), 17)
        self.assertEqual(pf.fit_chunk_frames(6 * GB, 1920, 1088, 49, False,
                                             min_chunk_frames=25), 25)


class TestKitchenWarning(unittest.TestCase):
    def test_warning_names_both_rates(self):
        msg = pf.kitchen_warning()
        self.assertIn("3.25", msg)
        self.assertIn("5.09", msg)


if __name__ == "__main__":
    unittest.main()
