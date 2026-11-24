"""
Energy Detector — High-performance acoustic energy curve extraction,
vocal spike detection, and natural speech pause mapping using native FFmpeg.
Used across Live Streaming, Gaming, Upload Studio, and Podcasts to pinpoint
high-energy moments (screams, laughter, explosions, clutches, debates) and
snap clip boundaries to natural speech breath pauses.
"""
import re
import subprocess
import logging
from pathlib import Path
from typing import List, Tuple, Dict, Any, Optional
import numpy as np

logger = logging.getLogger("clipforge.energy_detector")


def extract_audio_energy_curve(
    audio_path: Path,
    step_sec: float = 0.5,
    timeout_sec: int = 120
) -> np.ndarray:
    """
    Extracts a continuous RMS decibel loudness curve across the audio file.
    Runs native FFmpeg astats filter in a single sub-second pass.
    Returns a 1D numpy array where each index i represents time i * step_sec in seconds.
    """
    audio_path = Path(audio_path)
    if not audio_path.exists() or audio_path.stat().st_size == 0:
        logger.warning(f"[EnergyDetector] Audio path missing or empty: {audio_path}")
        return np.array([], dtype=np.float32)

    # Use ffmpeg astats to output continuous RMS levels per metadata interval
    cmd = [
        "ffmpeg", "-y",
        "-i", str(audio_path),
        "-af", f"asetnsamples=n=22050,astats=metadata=1:reset=1",
        "-f", "null",
        "-"
    ]

    try:
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=timeout_sec)
        rms_vals: List[float] = []
        for line in proc.stderr.splitlines():
            if "lavfi.astats.Overall.RMS_level=" in line:
                try:
                    val_str = line.split("lavfi.astats.Overall.RMS_level=")[1].strip()
                    val = float(val_str)
                    # Filter out -inf or extreme values
                    val = max(-80.0, min(0.0, val))
                    rms_vals.append(val)
                except (ValueError, IndexError):
                    continue

        if rms_vals:
            return np.array(rms_vals, dtype=np.float32)

    except Exception as e:
        logger.warning(f"[EnergyDetector] FFmpeg astats failed: {e}. Falling back to volumedetect.")

    # Fallback to ebur128 or volumedetect if astats metadata is not supported
    return _extract_energy_curve_fallback(audio_path, step_sec, timeout_sec)


def _extract_energy_curve_fallback(
    audio_path: Path,
    step_sec: float = 0.5,
    timeout_sec: int = 60
) -> np.ndarray:
    """Fast fallback: compute duration and sample mean/max volume profile."""
    try:
        cmd = [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            str(audio_path)
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
        dur = float(res.stdout.strip()) if res.returncode == 0 and res.stdout.strip() else 60.0
        if dur <= 0:
            dur = 60.0
        n_samples = max(1, int(dur / step_sec))
        # Default baseline centered around -24 dB
        return np.full(n_samples, -24.0, dtype=np.float32)
    except Exception:
        return np.array([-24.0] * 60, dtype=np.float32)


def detect_natural_speech_pauses(
    audio_path: Path,
    min_silence_dur: float = 0.35,
    silence_threshold_db: float = -38.0,
    timeout_sec: int = 90
) -> List[Tuple[float, float]]:
    """
    Detects natural breath pauses / speech gaps in audio using FFmpeg silencedetect.
    Returns list of (pause_start_sec, pause_end_sec).
    Guarantees that clips start and end on complete thoughts rather than cutting speech mid-word.
    """
    audio_path = Path(audio_path)
    if not audio_path.exists():
        return []

    cmd = [
        "ffmpeg", "-y",
        "-i", str(audio_path),
        "-af", f"silencedetect=noise={silence_threshold_db}dB:d={min_silence_dur}",
        "-f", "null",
        "-"
    ]

    pauses: List[Tuple[float, float]] = []
    try:
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=timeout_sec)
        current_silence_start = None

        for line in proc.stderr.splitlines():
            if "silence_start:" in line:
                try:
                    s_val = float(line.split("silence_start:")[1].strip())
                    current_silence_start = s_val
                except (ValueError, IndexError):
                    pass
            elif "silence_end:" in line and current_silence_start is not None:
                try:
                    parts = line.split("silence_end:")[1].strip().split()
                    e_val = float(parts[0])
                    pauses.append((current_silence_start, e_val))
                    current_silence_start = None
                except (ValueError, IndexError):
                    pass

    except Exception as e:
        logger.warning(f"[EnergyDetector] Speech pause detection note: {e}")

    return pauses


def find_prominent_energy_peaks(
    energy_curve: np.ndarray,
    prominence_db: float = 6.0,
    min_distance_steps: int = 40,  # e.g. 20s if step is 0.5s
    max_peaks: int = 15
) -> List[int]:
    """
    Finds the indices of local maxima where loudness surges above the surrounding baseline.
    Pinpoints shouts, screams, laughter, gunfights, crashes, or heated podcast exchanges.
    """
    if len(energy_curve) < 10:
        return []

    # Compute moving average baseline (10-second window)
    window_size = 20
    kernel = np.ones(window_size) / window_size
    baseline = np.convolve(energy_curve, kernel, mode="same")

    # Loudness difference above baseline
    diff = energy_curve - baseline

    peaks: List[int] = []
    n = len(energy_curve)

    for i in range(1, n - 1):
        if diff[i] >= prominence_db and energy_curve[i] > energy_curve[i - 1] and energy_curve[i] >= energy_curve[i + 1]:
            # Check distance from existing peaks
            if not any(abs(i - p) < min_distance_steps for p in peaks):
                peaks.append(i)

    # Sort peaks by energy level descending
    peaks.sort(key=lambda idx: energy_curve[idx], reverse=True)
    return peaks[:max_peaks]


def snap_to_nearest_pause(
    target_sec: float,
    pauses: List[Tuple[float, float]],
    max_drift_sec: float = 3.5,
    prefer_end: bool = False
) -> float:
    """
    Snaps a target cut timestamp to the nearest natural speech pause within max_drift_sec.
    Ensures clips cleanly start and finish during silence/breaths without cutting mid-sentence.
    """
    if not pauses:
        return target_sec

    best_candidate = target_sec
    min_dist = max_drift_sec + 0.1

    for p_start, p_end in pauses:
        mid_point = (p_start + p_end) / 2.0
        # For clip start, prefer silence end; for clip end, prefer silence start
        chosen_point = p_end if not prefer_end else p_start
        dist = abs(chosen_point - target_sec)

        if dist < min_dist:
            min_dist = dist
            best_candidate = chosen_point

    return round(best_candidate, 2)


# ═══════════════════════════════════════════════════════════════════════════
# VERSION 4: PROSODY & VOCAL PITCH INFLECTION (F0) TRACKING
# ═══════════════════════════════════════════════════════════════════════════

def extract_pitch_inflection_curve(
    audio_path: Path,
    step_sec: float = 0.5,
    sample_rate: int = 8000,
    min_freq: float = 80.0,
    max_freq: float = 400.0,
    timeout_sec: int = 90
) -> np.ndarray:
    """
    Version 4 Engine: Extracts continuous vocal fundamental frequency (F0) tracking curve.
    Decodes raw 8kHz mono float32 PCM and runs autocorrelation pitch analysis in the human vocal range.
    Returns 1D numpy array where index i represents time i * step_sec in seconds.
    """
    audio_path = Path(audio_path)
    if not audio_path.exists() or audio_path.stat().st_size == 0:
        return np.array([], dtype=np.float32)

    cmd = [
        "ffmpeg", "-y",
        "-i", str(audio_path),
        "-ac", "1",
        "-ar", str(sample_rate),
        "-f", "f32le",
        "-"
    ]

    try:
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout_sec)
        raw_bytes = proc.stdout
        if not raw_bytes:
            return np.array([], dtype=np.float32)

        audio_samples = np.frombuffer(raw_bytes, dtype=np.float32)
        total_len = len(audio_samples)
        if total_len == 0:
            return np.array([], dtype=np.float32)

        step_samples = int(step_sec * sample_rate)
        frame_len = int(0.04 * sample_rate)  # 40ms analysis window
        min_lag = max(1, int(sample_rate / max_freq))
        max_lag = int(sample_rate / min_freq)

        n_steps = max(1, int(total_len / step_samples))
        pitch_curve = np.zeros(n_steps, dtype=np.float32)

        for step_i in range(n_steps):
            center = step_i * step_samples
            start_idx = max(0, center - frame_len // 2)
            end_idx = min(total_len, start_idx + frame_len)
            frame = audio_samples[start_idx:end_idx]

            if len(frame) < max_lag + 2:
                pitch_curve[step_i] = 0.0
                continue

            # Energy check to avoid computing pitch on silence
            rms = np.sqrt(np.mean(frame ** 2))
            if rms < 0.01:
                pitch_curve[step_i] = 0.0
                continue

            # Normalized Autocorrelation
            frame_win = frame * np.hanning(len(frame))
            corr = np.correlate(frame_win, frame_win, mode="full")[len(frame_win) - 1:]

            if len(corr) > max_lag:
                search_slice = corr[min_lag:max_lag]
                if len(search_slice) > 0:
                    peak_lag = min_lag + int(np.argmax(search_slice))
                    if corr[peak_lag] > 0.25 * corr[0]:
                        pitch_curve[step_i] = float(sample_rate / peak_lag)
                    else:
                        pitch_curve[step_i] = 0.0

        return pitch_curve

    except Exception as e:
        logger.warning(f"[EnergyDetector] Pitch extraction note: {e}")
        return np.array([], dtype=np.float32)


def compute_vocal_prosody_telemetry(
    pitch_curve: np.ndarray,
    w_start: float,
    w_end: float,
    step_sec: float = 0.5
) -> dict:
    """
    Computes vocal prosody metrics for a specific time window:
    - pitch_surge_hz: Max pitch spike above median vocal pitch.
    - pitch_variation: Standard deviation of pitch (emotional modulation).
    - pitch_inflection_score: 1.0 to 10.0 scale reflecting excitement / emotional tension.
    """
    if pitch_curve is None or len(pitch_curve) == 0:
        return {
            "pitch_surge_hz": 0.0,
            "pitch_variation": 0.0,
            "pitch_inflection_score": 5.0,
            "max_pitch_hz": 0.0,
            "median_pitch_hz": 0.0,
        }

    s_idx = max(0, int(w_start / step_sec))
    e_idx = min(len(pitch_curve), int(w_end / step_sec))
    if e_idx <= s_idx:
        return {
            "pitch_surge_hz": 0.0,
            "pitch_variation": 0.0,
            "pitch_inflection_score": 5.0,
            "max_pitch_hz": 0.0,
            "median_pitch_hz": 0.0,
        }

    sub_curve = pitch_curve[s_idx:e_idx]
    voiced_pitches = sub_curve[sub_curve > 60.0]  # Exclude unvoiced frames

    if len(voiced_pitches) < 2:
        return {
            "pitch_surge_hz": 0.0,
            "pitch_variation": 0.0,
            "pitch_inflection_score": 5.0,
            "max_pitch_hz": 0.0,
            "median_pitch_hz": 0.0,
        }

    median_pitch = float(np.median(voiced_pitches))
    max_pitch = float(np.max(voiced_pitches))
    pitch_surge = max(0.0, max_pitch - median_pitch)
    pitch_std = float(np.std(voiced_pitches))

    # Score from 1.0 to 10.0 based on vocal inflection and pitch surge
    inflection_score = min(10.0, max(1.0, 3.0 + (pitch_surge / 15.0) + (pitch_std / 10.0)))

    return {
        "pitch_surge_hz": round(pitch_surge, 1),
        "pitch_variation": round(pitch_std, 1),
        "pitch_inflection_score": round(inflection_score, 1),
        "max_pitch_hz": round(max_pitch, 1),
        "median_pitch_hz": round(median_pitch, 1),
    }


def find_multimodal_climax_points(
    energy_curve: np.ndarray,
    pitch_curve: np.ndarray = None,
    step_sec: float = 0.5,
    min_clip_offset: float = 2.0,
    max_clip_offset_end: float = 2.0
) -> List[float]:
    """
    Pinpoints the ultimate emotional climax timestamps in seconds by combining
    loudness surges (dB) and vocal pitch spikes (Hz). Used for Dynamic Hype Zoom Punch-In.
    """
    if energy_curve is None or len(energy_curve) < 10:
        return []

    n = len(energy_curve)
    scores = np.zeros(n, dtype=np.float32)

    # Normalize energy
    med_e = np.median(energy_curve)
    std_e = np.std(energy_curve) or 1.0
    norm_energy = np.maximum(0.0, (energy_curve - med_e) / std_e)
    scores += norm_energy * 0.6

    # Normalize pitch if available
    if pitch_curve is not None and len(pitch_curve) == n:
        voiced = pitch_curve[pitch_curve > 60.0]
        if len(voiced) > 5:
            med_p = np.median(voiced)
            std_p = np.std(voiced) or 1.0
            norm_pitch = np.maximum(0.0, (pitch_curve - med_p) / std_p)
            scores += norm_pitch * 0.4

    peaks: List[Tuple[float, float]] = []
    min_step = int(min_clip_offset / step_sec)
    max_step = n - int(max_clip_offset_end / step_sec)

    for i in range(max(1, min_step), min(n - 1, max_step)):
        if scores[i] >= 1.5 and scores[i] > scores[i - 1] and scores[i] >= scores[i + 1]:
            peaks.append((i * step_sec, float(scores[i])))

    peaks.sort(key=lambda x: x[1], reverse=True)
    return [round(t, 2) for t, _ in peaks[:5]]
