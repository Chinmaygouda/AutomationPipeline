import sys
import subprocess
import json
import numpy as np
from pathlib import Path

sys.path.insert(0, 'clipforge')
sys.path.insert(0, '.')

from backend.services.energy_detector import (
    extract_audio_energy_curve,
    extract_pitch_inflection_curve,
    compute_vocal_prosody_telemetry,
    find_multimodal_climax_points
)
from backend.services.segmentation import (
    calculate_hook_velocity,
    snap_to_zero_lag_speech_onset
)
from backend.services.clip_scorer import (
    score_segment_adaptive,
    build_candidate_windows
)
from backend.services.dead_air_cutter import (
    detect_silent_intervals,
    build_jumpcut_edit_list,
    apply_dead_air_jumpcuts,
    apply_dynamic_zoom_punchin,
    detect_climax_punchin_window,
    process_version4_enhancements
)
from backend.services.output_validator import validate_video_output

test_dir = Path("tmp_cross_verify")
test_dir.mkdir(parents=True, exist_ok=True)

test_video = test_dir / "sample_test_video.mp4"
v4_output = test_dir / "v4_enhanced_output.mp4"

print("=" * 60)
print("STAGE 1: Synthesizing 12s Realistic Media File with Dialogue & Pauses")
print("=" * 60)

# Generate 12s video: 0-3s tone 200Hz, 3-5s silence (2s dead air!), 5-8s tone 350Hz (excited scream!), 8-9s silence, 9-12s tone 200Hz
# We generate this using FFmpeg lavfi filters
cmd_gen = [
    "ffmpeg", "-y",
    "-f", "lavfi", "-i", "color=c=navy:s=1080x1920:d=12:r=25",
    "-f", "lavfi", "-i", "sine=f=200:d=3",
    "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=2",
    "-f", "lavfi", "-i", "sine=f=350:d=3",
    "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=1",
    "-f", "lavfi", "-i", "sine=f=200:d=3",
    "-filter_complex", "[1:a][2:a][3:a][4:a][5:a]concat=n=5:v=0:a=1[outa]",
    "-map", "0:v",
    "-map", "[outa]",
    "-c:v", "libx264",
    "-preset", "ultrafast",
    "-c:a", "aac",
    str(test_video)
]
subprocess.run(cmd_gen, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
print(f"Generated test video: {test_video} (Size: {test_video.stat().st_size} bytes)")

print("\n" + "=" * 60)
print("STAGE 2: Cross-Verifying Pitch & Vocal Prosody (F0 Tracking)")
print("=" * 60)
p_curve = extract_pitch_inflection_curve(test_video, step_sec=0.5)
print(f"Pitch curve extracted: shape {p_curve.shape}, sample values: {p_curve[:8]}")
prosody = compute_vocal_prosody_telemetry(p_curve, w_start=0.0, w_end=12.0)
print(f"Prosody telemetry: {prosody}")
assert prosody["max_pitch_hz"] >= 300.0, "Expected max pitch to capture the 350Hz excited scream"
assert prosody["pitch_surge_hz"] >= 100.0, "Expected pitch surge >100Hz from 200Hz to 350Hz"
print(">>> STAGE 2 PASSED: Pitch extraction & prosody surge correctly identified excited tone!")

print("\n" + "=" * 60)
print("STAGE 3: Cross-Verifying Hook Velocity & Zero-Lag Onset Snapping")
print("=" * 60)
sample_text = "Wait look at this secret bunker! We just found gold inside the treasure room and you will never believe what happens next when we open it!"
hook_meta = calculate_hook_velocity(sample_text, duration=10.0)
print(f"Hook velocity metadata: {hook_meta}")
assert hook_meta["has_hook_trigger"] is True
assert hook_meta["hook_wpm"] >= 140.0
assert hook_meta["hook_velocity_score"] >= 9.0

fake_segments = [
    {"start": 0.0, "end": 10.0, "words": [
        {"word": "Wait", "start": 0.85, "end": 1.1},
        {"word": "look", "start": 1.15, "end": 1.4}
    ]}
]
snapped_start = snap_to_zero_lag_speech_onset(start_time=0.0, segments=fake_segments)
print(f"Zero-lag speech onset snapped from 0.0s to: {snapped_start}s (trimmed 0.77s dead air!)")
assert 0.70 <= snapped_start <= 0.82
print(">>> STAGE 3 PASSED: Hook velocity triggers active and dead-air onset snapped!")

print("\n" + "=" * 60)
print("STAGE 4: Cross-Verifying Real FFmpeg Dead-Air Jump-Cutting & Hype Zoom")
print("=" * 60)
# Detect silences in our test video (we have 2s silence from 3s to 5s, and 1s silence from 8s to 9s)
silences = detect_silent_intervals(test_video, min_silence_sec=0.40)
print(f"Detected silences in 12s video: {silences}")
assert len(silences) >= 2, "Expected to detect both silence gaps"

keep_intervals, time_saved = build_jumpcut_edit_list(12.0, silences)
print(f"Generated keep intervals: {keep_intervals}, Time saved: {time_saved}s")
assert len(keep_intervals) >= 2
assert time_saved >= 1.5, f"Expected >1.5s saved from the 3s total dead air, got {time_saved}s"

v4_meta = process_version4_enhancements(
    input_video=test_video,
    output_video=v4_output,
    clip_duration=12.0,
    enable_dead_air=True,
    enable_zoom=True
)
print(f"Version 4 enhancement execution output: {v4_meta}")
assert v4_meta["jumpcut_applied"] is True
assert v4_output.exists() and v4_output.stat().st_size > 0

# Validate generated video with OutputValidator
validate_video_output(
    video_path=v4_output,
    expected_duration=v4_meta["effective_duration"],
    require_audio=True,
    expected_width=1080,
    expected_height=1920,
    duration_tolerance=1.5
)
print(f"OutputValidator verified: 1080x1920, audio stream present, duration {v4_meta['effective_duration']}s")
print(">>> STAGE 4 PASSED: Real FFmpeg jump-cut & dynamic zoom render verified!")

print("\n" + "=" * 60)
print("ALL 4 CROSS-VERIFICATION STAGES PASSED 100% WITH REAL FFmpeg!")
print("=" * 60)
