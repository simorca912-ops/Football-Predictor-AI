import sys
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import marketErrorMemoryCalibration2500 as m


def test_binary_offset_moves_toward_observed_rate():
    p = np.full(300, .5)
    y = np.ones(300)
    state = m.fit_binary_memory(p, y)
    out = m.apply_binary_memory(np.array([.5]), state)
    assert out[0] > .5


def test_1x2_probabilities_sum_to_one():
    p = np.tile([.5, .3, .2], (300, 1))
    y = np.tile([0., 1., 0.], (300, 1))
    state = m.fit_1x2_memory(p, y)
    out = m.apply_1x2_memory(p[0], state)
    assert np.isfinite(out).all()
    assert abs(out.sum() - 1.0) < 1e-10


def test_warmup_is_identity():
    p = np.array([.5, .3, .2, .55, .6])
    state = m.fit_memory([], [])
    out = m.apply_memory(p, state)
    assert np.allclose(out, p)


def test_market_calibration_is_separate():
    p = np.array([.4, .3, .3, .5, .5])
    s = {"1X2": {"bias": [0.1, -0.05, -0.05], "n": 300},
         "Over25": {"global": 0., "bins": [0.3]*5, "n": 300, "binN": [60]*5},
         "BTTS": {"global": 0., "bins": [-0.3]*5, "n": 300, "binN": [60]*5}}
    out = m.apply_memory(p, s)
    assert out[3] > p[3]
    assert out[4] < p[4]
    assert abs(out[:3].sum() - 1.0) < 1e-10


def test_binary_memory_does_not_change_when_history_absent():
    p = np.array([.2, .5, .8])
    s = m.fit_binary_memory(np.array([]), np.array([]))
    assert np.allclose(m.apply_binary_memory(p, s), p)
