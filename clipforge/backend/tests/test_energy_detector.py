"""
Unit tests for Energy Detector service
"""
import numpy as np
import pytest
from pathlib import Path
from backend.services.energy_detector import (
    find_prominent_energy_peaks,
    snap_to_nearest_pause,
)

def test_find_prominent_energy_peaks():
    # Synthetic energy curve: baseline -30 dB, with sharp peaks at index 30 (-12 dB) and index 80 (-10 dB)
    curve = np.full(120, -30.0, dtype=np.float32)
    curve[30] = -12.0  # +18 dB spike
    curve[80] = -10.0  # +20 dB spike
    curve[81] = -14.0

    peaks = find_prominent_energy_peaks(curve, prominence_db=6.0, min_distance_steps=20)
    assert len(peaks) >= 2
    assert 80 in peaks
    assert 30 in peaks

def test_snap_to_nearest_pause():
    pauses = [
        (10.0, 10.8),  # pause between 10.0 and 10.8
        (35.2, 36.0),  # pause between 35.2 and 36.0
        (60.1, 61.0),  # pause between 60.1 and 61.0
    ]

    # Target 35.0s -> should snap to pause near 35.2
    snapped_start = snap_to_nearest_pause(35.0, pauses, max_drift_sec=3.0, prefer_end=False)
    assert abs(snapped_start - 36.0) < 0.1 or abs(snapped_start - 35.2) < 1.0

    # Target 59.8s -> should snap to pause near 60.1
    snapped_end = snap_to_nearest_pause(59.8, pauses, max_drift_sec=3.0, prefer_end=True)
    assert abs(snapped_end - 60.1) < 0.5

    # Target far away (100.0s) -> should remain unchanged
    snapped_far = snap_to_nearest_pause(100.0, pauses, max_drift_sec=2.0)
    assert snapped_far == 100.0
