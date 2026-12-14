"""Final-alpha quality guards: selection distance cap (tabletop reflection) + edge-band deflicker (hair)."""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import _engine as E  # noqa: E402


def _seated():
    """1080p: torso selection rows 200-700; LTX alpha solid on the torso AND on a reflection blob below it
    (rows 700-950, wider than the torso), plus hair strands 20 px past the selection's side."""
    h, w = 1080, 960
    sel = np.zeros((1, h, w), np.float32)
    sel[0, 200:700, 300:660] = 1
    alpha = np.zeros((1, h, w), np.float32)
    alpha[0, 200:700, 300:660] = 1
    alpha[0, 700:950, 240:720] = 1          # the reflection LTX matted solid
    alpha[0, 200:400, 660:680] = 0.5        # hair strands beside the head
    return alpha, sel


def test_selection_cap_removes_reflection_keeps_hair():
    alpha, sel = _seated()
    out = E.selection_cap(alpha.copy(), sel, cap=80)
    assert out[0, 450, 480] == 1.0          # torso untouched
    assert out[0, 300, 670] == 0.5          # hair 10-20 px out: inside cap/2, untouched
    assert out[0, 760, 480] == 0.0          # reflection 60 px below the selection: gone (below cap = 40)
    assert out[0, 900, 480] == 0.0
    assert 0.0 < out[0, 720, 480] < 1.0     # soft fade right under the table line, no hard cut
    assert out[0, 800, 260] == 0.0          # reflection wider than the torso: distance cap catches it


def test_selection_cap_off_and_empty_selection():
    alpha, sel = _seated()
    assert (E.selection_cap(alpha.copy(), sel, cap=0) == alpha).all()
    empty = np.zeros_like(sel)
    assert (E.selection_cap(alpha.copy(), empty, cap=80) == alpha).all()  # nothing picked: never blank the matte


def test_deflicker_calms_edge_band_keeps_core():
    n, h, w = 9, 1080, 480
    gray = np.full((n, h, w), 128, np.uint8)
    alpha = np.zeros((n, h, w), np.float32)
    alpha[:, 200:800, 100:300] = 1.0
    for f in range(n):  # hair band beside the core oscillates 0.2 / 0.8 every frame
        alpha[f, 200:500, 300:320] = 0.8 if f % 2 else 0.2
    out = E.deflicker_alpha(alpha, gray, radius=2)
    band = out[1:-1, 300, 310]
    assert band.max() - band.min() < 0.3    # was 0.6 frame to frame
    assert (out[:, 500, 200] == 1.0).all()  # solid core untouched
    assert (out[:, 100, 400] == 0.0).all()  # clean background stays clean
    assert (E.deflicker_alpha(alpha, gray, radius=0) == alpha).all()
