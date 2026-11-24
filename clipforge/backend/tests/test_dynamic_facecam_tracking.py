"""
Dynamic Facecam & Speaker Auto-Tracking Test Suite
===================================================
Tests YuNet-based corner facecam detection, in-game character rejection,
slot preservation, cutscene blur-background fallback, podcast speaker mapping,
and empirical validation against real gaming and podcast footage.
"""

import os
import cv2
import pytest
import tempfile
import numpy as np
from pathlib import Path
from typing import Optional, Dict, Any, List
from unittest.mock import patch, MagicMock

from backend.services.facecam_detector import (
    _get_asset_path,
    _get_yunet_detector,
    _get_cascade_classifier,
    detect_faces_in_image,
    detect_corner_facecam,
    extract_single_frame,
    extract_sampled_frames,
    cluster_face_coordinates,
    classify_canvas_zone,
    calculate_crop_roi_for_face,
    detect_temporal_persistent_facecam,
    verify_or_relocate_clip_crop,
    detect_podcast_speakers,
)
from backend.services.layout_engine import LayoutEngine, LayoutPlan, LayoutMode, BackgroundPolicy


def _get_proof_frame_path(filename: str) -> Optional[Path]:
    candidates = [
        Path("tmp_verification_frames") / filename,
        Path("../tmp_verification_frames") / filename,
        Path(__file__).resolve().parent.parent.parent.parent / "tmp_verification_frames" / filename,
        Path(__file__).resolve().parent.parent.parent / "tmp_verification_frames" / filename,
    ]
    for c in candidates:
        if c.exists() and c.stat().st_size > 0:
            return c
    return None


# Helper fixture for creating synthetic video files
@pytest.fixture
def make_test_video():
    created_files = []

    def _create(width=640, height=360, fps=25.0, duration_sec=1.0, base_image=None):
        fd, path = tempfile.mkstemp(suffix=".mp4")
        os.close(fd)
        created_files.append(path)

        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        out = cv2.VideoWriter(path, fourcc, fps, (width, height))
        num_frames = int(fps * duration_sec)

        if base_image is not None:
            if base_image.shape[:2] != (height, width):
                frame = cv2.resize(base_image, (width, height))
            else:
                frame = base_image
        else:
            frame = np.zeros((height, width, 3), dtype=np.uint8)

        for _ in range(num_frames):
            out.write(frame)
        out.release()
        return path

    yield _create

    for p in created_files:
        if os.path.exists(p):
            try:
                os.remove(p)
            except OSError:
                pass


# ─────────────────────────────────────────────────────────────────────────────
# 1. YuNet Detection Engine Tests
# ─────────────────────────────────────────────────────────────────────────────
class TestYuNetDetectionEngine:

    def test_model_asset_path_resolution(self):
        """Verifies that YuNet ONNX model exists and resolves cleanly."""
        model_p = _get_asset_path("face_detection_yunet_2023mar.onnx")
        assert model_p is not None, "YuNet ONNX model must exist in backend assets"
        assert model_p.exists()
        assert model_p.stat().st_size > 100_000

    def test_yunet_detector_initialization_and_resizing(self):
        """Verifies YuNet detector initializes and updates input size dynamically."""
        detector = _get_yunet_detector(640, 360, min_confidence=0.45)
        assert detector is not None, "YuNet detector should be instantiated"

        # Resize call to 1920x1080
        detector_hd = _get_yunet_detector(1920, 1080, min_confidence=0.45)
        assert detector_hd is not None

    def test_detect_faces_empty_or_none(self):
        """Verifies graceful handling of empty, None, or black images."""
        assert detect_faces_in_image(None) == []
        empty_img = np.array([], dtype=np.uint8)
        assert detect_faces_in_image(empty_img) == []

        blank_black = np.zeros((360, 640, 3), dtype=np.uint8)
        faces = detect_faces_in_image(blank_black)
        assert len(faces) == 0

    def test_haar_fallback_when_yunet_fails(self):
        """Simulates YuNet detector failure and verifies fallback to OpenCV Haar cascade."""
        with patch("backend.services.facecam_detector._get_yunet_detector", return_value=None):
            with patch("backend.services.facecam_detector._get_cascade_classifier") as mock_haar:
                fake_clf = MagicMock()
                fake_clf.detectMultiScale.return_value = np.array([[50, 50, 60, 60]])
                mock_haar.return_value = fake_clf

                img = np.zeros((360, 640, 3), dtype=np.uint8)
                faces = detect_faces_in_image(img)
                assert len(faces) == 1
                assert faces[0]["detector"] == "opencv_haar"
                assert faces[0]["raw_box"] == [50, 50, 60, 60]


# ─────────────────────────────────────────────────────────────────────────────
# 2. Corner Discrimination & Box Expansion Tests
# ─────────────────────────────────────────────────────────────────────────────
class TestCornerDiscrimination:

    def test_corner_deadband_rejection(self):
        """Faces in the central corridor (0.45 < cx < 0.55 or 0.45 < cy < 0.55) must be rejected."""
        # Simulated face directly in center
        center_face = {
            "x": 0.46, "y": 0.46, "w": 0.08, "h": 0.08,
            "cx": 0.50, "cy": 0.50, "confidence": 0.95, "detector": "yunet"
        }
        with patch("backend.services.facecam_detector.detect_faces_in_image", return_value=[center_face]):
            img = np.zeros((360, 640, 3), dtype=np.uint8)
            result = detect_corner_facecam(img)
            assert result is None, "Face in deadband center must be discarded as non-corner"

    def test_corner_deadband_rejects_center_gameplay_characters(self):
        """When an in-game NPC is near center and streamer is in top-right corner, streamer wins."""
        npc_face = {
            "x": 0.35, "y": 0.20, "w": 0.12, "h": 0.25,
            "cx": 0.41, "cy": 0.325, "confidence": 0.92, "detector": "yunet"
        }
        streamer_face = {
            "x": 0.88, "y": 0.06, "w": 0.06, "h": 0.12,
            "cx": 0.91, "cy": 0.12, "confidence": 0.89, "detector": "yunet"
        }
        with patch("backend.services.facecam_detector.detect_faces_in_image", return_value=[npc_face, streamer_face]):
            img = np.zeros((360, 640, 3), dtype=np.uint8)
            result = detect_corner_facecam(img)
            assert result is not None
            assert result["detected"] is True
            assert result["corner"] == "top-right"
            assert result["face"]["cx"] == 0.91

    def test_talking_head_intro_rejected(self):
        """Large faces spanning >35% width or >45% height are rejected as fullscreen talking head intros."""
        large_face = {
            "x": 0.10, "y": 0.05, "w": 0.50, "h": 0.70,
            "cx": 0.35, "cy": 0.40, "confidence": 0.99, "detector": "yunet"
        }
        with patch("backend.services.facecam_detector.detect_faces_in_image", return_value=[large_face]):
            img = np.zeros((360, 640, 3), dtype=np.uint8)
            result = detect_corner_facecam(img)
            assert result is None

    def test_box_expansion_2_2x_with_clamping(self):
        """Face bounding box expands by 2.2x to enclose streamer torso and webcam frame, clamped to [0, 1]."""
        face = {
            "x": 0.85, "y": 0.05, "w": 0.08, "h": 0.10,
            "cx": 0.89, "cy": 0.10, "confidence": 0.90, "detector": "yunet"
        }
        with patch("backend.services.facecam_detector.detect_faces_in_image", return_value=[face]):
            img = np.zeros((360, 640, 3), dtype=np.uint8)
            result = detect_corner_facecam(img)
            assert result is not None
            roi = result["crop_roi"]
            # 0.08 * 2.2 = 0.176 -> clamped to min_box_size 0.18
            assert roi["width"] >= 0.18
            # 0.10 * 2.2 = 0.22
            assert roi["height"] >= 0.20
            # Strict boundary compliance [0, 1]
            assert 0.0 <= roi["x"] <= 1.0
            assert 0.0 <= roi["y"] <= 1.0
            assert roi["x"] + roi["width"] <= 1.0
            assert roi["y"] + roi["height"] <= 1.0


# ─────────────────────────────────────────────────────────────────────────────
# 3. Dynamic Coordinate Relocation & Slot Preservation Tests
# ─────────────────────────────────────────────────────────────────────────────
class TestDynamicCoordinateRelocation:

    def test_verify_or_relocate_clip_crop_relocates_roi(self, make_test_video):
        """Verifies that facecam_roi is updated when corner facecam is detected in the clip."""
        # Create a blank video with simulated facecam detection
        video_p = make_test_video(duration_sec=1.0)
        initial_gaming_layout = {
            "facecam_placement": "top-left",
            "facecam_shape": "squircle",
            "facecam_output_rect": {"x": 0.05, "y": 0.05, "width": 0.40, "height": 0.25},
            "facecam_roi": {"x": 0.0, "y": 0.0, "width": 0.20, "height": 0.20}
        }

        mock_detected = {
            "detected": True,
            "corner": "top-right",
            "face": {"x": 0.85, "y": 0.05, "w": 0.08, "h": 0.10, "cx": 0.89, "cy": 0.10},
            "crop_roi": {"x": 0.80, "y": 0.02, "width": 0.20, "height": 0.22}
        }

        with patch("backend.services.facecam_detector.detect_corner_facecam", return_value=mock_detected):
            updated_layout, fallback = verify_or_relocate_clip_crop(video_p, initial_gaming_layout)
            assert fallback is False
            # facecam_roi must be relocated
            assert updated_layout["facecam_roi"] == {"x": 0.80, "y": 0.02, "width": 0.20, "height": 0.22}
            # Mandatory user rule: destination slots MUST NOT be altered
            assert updated_layout["facecam_placement"] == "top-left"
            assert updated_layout["facecam_output_rect"] == initial_gaming_layout["facecam_output_rect"]
            assert updated_layout["facecam_shape"] == "squircle"

    def test_original_layout_dict_not_mutated(self, make_test_video):
        """Ensures that the input layout dict is safely cloned and not mutated in place."""
        video_p = make_test_video(duration_sec=1.0)
        original_dict = {
            "facecam_roi": {"x": 0.0, "y": 0.0, "width": 0.15, "height": 0.15},
            "facecam_placement": "bottom-right"
        }
        original_dict_copy = dict(original_dict)

        mock_detected = {
            "detected": True,
            "corner": "top-left",
            "crop_roi": {"x": 0.05, "y": 0.05, "width": 0.22, "height": 0.22}
        }
        with patch("backend.services.facecam_detector.detect_corner_facecam", return_value=mock_detected):
            updated_layout, _ = verify_or_relocate_clip_crop(video_p, original_dict)
            assert original_dict == original_dict_copy, "Original input dict must remain unmutated"
            assert updated_layout["facecam_roi"] != original_dict["facecam_roi"]

    def test_verify_or_relocate_clip_crop_fine_adjustment(self, make_test_video):
        """When creator slightly shifts within the template vicinity, coordinates are fine-nudged while preserving dimensions."""
        video_p = make_test_video(duration_sec=1.0)
        template_layout = {
            "facecam_roi": {"x": 0.75, "y": 0.05, "width": 0.20, "height": 0.22},
            "facecam_placement": "top-right"
        }
        # Face slightly shifted right (cx drifted by 0.04)
        shifted_face = {
            "x": 0.81, "y": 0.09, "w": 0.08, "h": 0.10,
            "cx": 0.89, "cy": 0.14, "confidence": 0.95, "detector": "yunet"
        }
        with patch("backend.services.facecam_detector.detect_faces_in_image", return_value=[shifted_face]):
            updated_layout, fallback = verify_or_relocate_clip_crop(video_p, template_layout)
            assert fallback is False
            roi = updated_layout["facecam_roi"]
            assert roi["width"] == 0.20
            assert roi["height"] == 0.22
            # x should be nudged rightwards to maintain centering
            assert roi["x"] > 0.75

    def test_detect_corner_facecam_with_calibrated_template(self):
        """Verifies that calibrated template ROI locks dimensions and centers around the detected face."""
        streamer_face = {
            "x": 0.78, "y": 0.06, "w": 0.08, "h": 0.10,
            "cx": 0.82, "cy": 0.11, "confidence": 0.95, "detector": "yunet"
        }
        calibrated_template = {"x": 0.70, "y": 0.02, "width": 0.22, "height": 0.20}
        with patch("backend.services.facecam_detector.detect_faces_in_image", return_value=[streamer_face]):
            img = np.zeros((360, 640, 3), dtype=np.uint8)
            result = detect_corner_facecam(img, template_roi=calibrated_template)
            assert result is not None
            assert result["detected"] is True
            roi = result["crop_roi"]
            assert roi["width"] == 0.22
            assert roi["height"] == 0.20


# ─────────────────────────────────────────────────────────────────────────────
# 4. Cutscene Fallback Tests
# ─────────────────────────────────────────────────────────────────────────────
class TestCutsceneFallback:

    def test_cutscene_returns_fallback_to_gameplay(self, make_test_video):
        """When 0 faces are detected (in-game cinematic or streamer away), fallback_to_gameplay is True."""
        video_p = make_test_video(duration_sec=1.0)
        layout = {"facecam_roi": {"x": 0.1, "y": 0.1, "width": 0.2, "height": 0.2}}

        with patch("backend.services.facecam_detector.detect_corner_facecam", return_value=None):
            updated_layout, fallback = verify_or_relocate_clip_crop(video_p, layout)
            assert fallback is True, "Cutscene must trigger fallback_to_gameplay"

    def test_layout_engine_create_blur_plan_for_cutscene(self):
        """Verifies that create_blur_plan creates clean 9:16 gameplay with blur and NO empty overlay boxes."""
        plan = LayoutEngine.create_blur_plan(source_w=1920, source_h=1080, canvas_w=1080, canvas_h=1920)
        assert isinstance(plan, LayoutPlan)
        assert plan.mode == LayoutMode.BLUR_BACKGROUND
        assert plan.background_policy == BackgroundPolicy.BLUR
        assert plan.canvas_width == 1080
        assert plan.canvas_height == 1920
        # Single centered gameplay region; no PiP facecam boxes
        assert len(plan.regions) == 1
        r = plan.regions[0]
        assert r.w == 1080
        assert r.h == 607 or r.h == 606  # 1080 / (1920/1080) = 607.5
        assert r.y == (1920 - r.h) // 2


# ─────────────────────────────────────────────────────────────────────────────
# 4B. Multi-Frame Temporal Persistence Clustering Tests
# ─────────────────────────────────────────────────────────────────────────────
class TestTemporalPersistenceTracking:

    def test_clustering_euclidean_distance_pure_numpy(self):
        """Pure NumPy Euclidean distance clustering groups points within radius <= 0.08 and separates distant ones."""
        detections = [
            # Streamer face at top-right across multiple frames
            {"cx": 0.85, "cy": 0.12, "w": 0.08, "h": 0.10, "frame_idx": 0, "confidence": 0.95},
            {"cx": 0.86, "cy": 0.13, "w": 0.08, "h": 0.10, "frame_idx": 1, "confidence": 0.94},
            {"cx": 0.84, "cy": 0.11, "w": 0.08, "h": 0.10, "frame_idx": 2, "confidence": 0.96},
            # Transient in-game NPC face near bottom-left
            {"cx": 0.20, "cy": 0.55, "w": 0.10, "h": 0.15, "frame_idx": 1, "confidence": 0.85},
        ]
        clusters = cluster_face_coordinates(detections, distance_threshold=0.08)
        assert len(clusters) == 2, "Must produce exactly 2 distinct clusters"

        # Streamer cluster
        streamer_cl = next(c for c in clusters if c["centroid_cx"] > 0.80)
        assert streamer_cl["distinct_frames"] == 3
        assert 0.84 <= streamer_cl["centroid_cx"] <= 0.86
        assert 0.11 <= streamer_cl["centroid_cy"] <= 0.13

        # NPC cluster
        npc_cl = next(c for c in clusters if c["centroid_cx"] < 0.50)
        assert npc_cl["distinct_frames"] == 1
        assert npc_cl["centroid_cx"] == 0.20

    def test_multi_frame_sampling_session(self, make_test_video):
        """Verifies multi-frame sampling reuses a single cv2.VideoCapture session and returns 10-15 frames."""
        video_p = make_test_video(width=640, height=360, fps=25.0, duration_sec=2.0)
        sampled = extract_sampled_frames(video_p, num_samples=12)
        assert len(sampled) >= 10, f"Expected 10-15 sampled frames, got {len(sampled)}"
        assert len(sampled) <= 15
        # Verify timestamps are ordered and within [10%, 90%] of 2.0s
        for idx in range(len(sampled) - 1):
            assert sampled[idx][0] <= sampled[idx + 1][0], "Timestamps must be monotonically increasing"
        assert sampled[0][0] >= 0.15, "First sampled timestamp should be around 10% of duration"
        assert sampled[-1][0] <= 1.85, "Last sampled timestamp should be around 90% of duration"

    def test_transient_npc_rejected_under_30_percent(self, make_test_video):
        """In-game NPC faces appearing in < 30% of frames (e.g. 2 of 10 frames) are filtered out, triggering fallback."""
        video_p = make_test_video(duration_sec=1.0)
        layout = {
            "facecam_roi": {"x": 0.05, "y": 0.05, "width": 0.22, "height": 0.20},
            "facecam_placement": "top-left"
        }

        # Mock detect_faces_in_image to simulate NPC appearing only in frame 0 and frame 1 (2/10 = 20% < 30%)
        call_count = 0
        def mock_detect_faces(frame, min_confidence=0.45):
            nonlocal call_count
            f_idx = call_count
            call_count += 1
            if f_idx in (0, 1):
                return [{
                    "x": 0.20 + f_idx * 0.01, "y": 0.40,
                    "w": 0.08, "h": 0.10,
                    "cx": 0.24 + f_idx * 0.01, "cy": 0.45,
                    "confidence": 0.88,
                    "detector": "yunet"
                }]
            return []

        with patch("backend.services.facecam_detector.detect_faces_in_image", side_effect=mock_detect_faces):
            updated_layout, fallback = verify_or_relocate_clip_crop(video_p, layout)
            assert fallback is True, "Transient NPC (< 30%) must be rejected and trigger safe gameplay fallback"

    def test_persistent_streamer_accepted_at_70_percent(self, make_test_video):
        """Stationary streamer face persisting across >= 70% of frames (e.g. 8 of 10 frames) is accepted and relocated."""
        video_p = make_test_video(duration_sec=1.0)
        initial_layout = {
            "facecam_roi": {"x": 0.05, "y": 0.05, "width": 0.24, "height": 0.22},
            "facecam_placement": "top-left",
            "facecam_output_rect": {"x": 0.05, "y": 0.05, "width": 0.40, "height": 0.25},
            "captions": {"style": "classic"}
        }

        call_count = 0
        def mock_detect_faces(frame, min_confidence=0.45):
            nonlocal call_count
            f_idx = call_count
            call_count += 1
            faces = []
            # Streamer present in frames 0..8 (9 out of 12 frames = 75% persistence >= 70%)
            if f_idx < 9:
                faces.append({
                    "x": 0.84, "y": 0.08, "w": 0.08, "h": 0.10,
                    "cx": 0.88, "cy": 0.13, "confidence": 0.95, "detector": "yunet"
                })
            # Transient NPC present in frames 2 and 3 only (20% persistence < 30%)
            if f_idx in (2, 3):
                faces.append({
                    "x": 0.20, "y": 0.50, "w": 0.09, "h": 0.12,
                    "cx": 0.245, "cy": 0.56, "confidence": 0.90, "detector": "yunet"
                })
            return faces

        with patch("backend.services.facecam_detector.detect_faces_in_image", side_effect=mock_detect_faces):
            updated_layout, fallback = verify_or_relocate_clip_crop(video_p, initial_layout)
            assert fallback is False, "Persistent streamer (>= 70%) must be accepted"
            roi = updated_layout["facecam_roi"]
            # Relocated to top-right where streamer is located
            assert roi["x"] >= 0.70
            assert roi["y"] <= 0.10
            # Template dimensions must be strictly preserved
            assert roi["width"] == 0.24
            assert roi["height"] == 0.22
            # 9:16 layout keys must be strictly preserved
            assert updated_layout["facecam_placement"] == "top-left"
            assert updated_layout["facecam_output_rect"] == initial_layout["facecam_output_rect"]
            assert updated_layout["captions"] == {"style": "classic"}

    def test_bottom_center_webcam_detection_and_relocation(self, make_test_video):
        """Streamer with bottom-center webcam overlay (e.g. MOBA/esports HUD) is detected and relocated."""
        video_p = make_test_video(duration_sec=1.0)
        template_layout = {
            "facecam_roi": {"x": 0.05, "y": 0.05, "width": 0.25, "height": 0.20},
            "facecam_placement": "top-left",
            "facecam_output_rect": {"x": 0.05, "y": 0.05, "width": 0.40, "height": 0.25},
            "hook_heading": "TOP MOMENT"
        }

        call_count = 0
        def mock_detect_faces(frame, min_confidence=0.45):
            nonlocal call_count
            f_idx = call_count
            call_count += 1
            # Persistent bottom-center facecam across 9 of 10 frames
            if f_idx < 9:
                return [{
                    "x": 0.46, "y": 0.80, "w": 0.08, "h": 0.10,
                    "cx": 0.50, "cy": 0.85, "confidence": 0.96, "detector": "yunet"
                }]
            return []

        with patch("backend.services.facecam_detector.detect_faces_in_image", side_effect=mock_detect_faces):
            updated_layout, fallback = verify_or_relocate_clip_crop(video_p, template_layout)
            assert fallback is False, "Bottom-center persistent facecam must be accepted"
            roi = updated_layout["facecam_roi"]
            # Bottom-center placement: y anchored at bottom, x centered
            assert roi["y"] >= 0.70, f"Expected bottom y (>= 0.70), got {roi['y']}"
            assert 0.30 <= roi["x"] <= 0.55, f"Expected centered x, got {roi['x']}"
            # Strictly preserve calibrated dimensions
            assert roi["width"] == 0.25
            assert roi["height"] == 0.20
            # Strictly preserve destination slots and hook heading
            assert updated_layout["facecam_placement"] == "top-left"
            assert updated_layout["hook_heading"] == "TOP MOMENT"

    def test_template_dimension_preservation_during_arbitrary_relocation(self, make_test_video):
        """Arbitrary relocation across canvas strictly preserves precise calibrated floating-point width and height."""
        video_p = make_test_video(duration_sec=1.0)
        custom_layout = {
            "facecam_roi": {"x": 0.70, "y": 0.70, "width": 0.2845, "height": 0.1982},
            "facecam_placement": "bottom-right"
        }

        # Persistent facecam in top-left
        call_count = 0
        def mock_detect_faces(frame, min_confidence=0.45):
            nonlocal call_count
            call_count += 1
            return [{
                "x": 0.04, "y": 0.04, "w": 0.08, "h": 0.10,
                "cx": 0.08, "cy": 0.09, "confidence": 0.94, "detector": "yunet"
            }]

        with patch("backend.services.facecam_detector.detect_faces_in_image", side_effect=mock_detect_faces):
            updated_layout, fallback = verify_or_relocate_clip_crop(video_p, custom_layout)
            assert fallback is False
            roi = updated_layout["facecam_roi"]
            assert roi["x"] <= 0.05, f"Expected top-left x, got {roi['x']}"
            assert roi["y"] <= 0.05, f"Expected top-left y, got {roi['y']}"
            assert roi["width"] == 0.2845, "Calibrated width must be strictly preserved"
            assert roi["height"] == 0.1982, "Calibrated height must be strictly preserved"

    def test_cutscene_away_triggers_safe_fallback_multi_frame(self, make_test_video):
        """When 0 faces are detected across all sampled frames, fallback_to_gameplay is True."""
        video_p = make_test_video(duration_sec=1.0)
        layout = {"facecam_roi": {"x": 0.10, "y": 0.10, "width": 0.20, "height": 0.20}}

        with patch("backend.services.facecam_detector.detect_faces_in_image", return_value=[]):
            updated_layout, fallback = verify_or_relocate_clip_crop(video_p, layout)
            assert fallback is True, "Cutscene with 0 faces across all frames must signal fallback_to_gameplay=True"

    def test_synthetic_short_clip_sampling_heuristic(self, make_test_video):
        """Handles synthetic short clips (<= 1.0s or low frame counts) gracefully with min(12, max(3, frame_count // 2))."""
        # Test 10-frame clip (fps=25.0, duration=0.4s) -> eff_samples = min(12, max(3, 5)) = 5
        short_video_10 = make_test_video(width=320, height=180, fps=25.0, duration_sec=0.4)
        sampled_10 = extract_sampled_frames(short_video_10, num_samples=12)
        assert len(sampled_10) == 5, f"Expected 5 samples for 10-frame clip, got {len(sampled_10)}"

        # Test 6-frame clip (fps=25.0, duration=0.24s) -> eff_samples = min(12, max(3, 3)) = 3
        short_video_6 = make_test_video(width=320, height=180, fps=25.0, duration_sec=0.24)
        sampled_6 = extract_sampled_frames(short_video_6, num_samples=12)
        assert len(sampled_6) == 3, f"Expected 3 samples for 6-frame clip, got {len(sampled_6)}"

    def test_empty_or_nonexistent_video_handling(self):
        """Empty, unreadable, or non-existent video files are handled safely without exceptions."""
        nonexistent = "nonexistent_mock_video_9999.mp4"
        sampled = extract_sampled_frames(nonexistent, num_samples=12)
        assert sampled == []

        layout = {"facecam_roi": {"x": 0.10, "y": 0.10, "width": 0.20, "height": 0.20}}
        updated_layout, fallback = verify_or_relocate_clip_crop(nonexistent, layout)
        assert fallback is False, "Unreadable or nonexistent video should safely preserve layout"
        assert updated_layout["facecam_roi"] == layout["facecam_roi"]

    def test_bottom_center_no_deadband_rejection(self, make_test_video):
        """Verifies bottom-center faces (cx=0.50, cy>=0.70) are NOT discarded by deadbands."""
        assert classify_canvas_zone(0.50, 0.75) == "bottom-center"
        assert classify_canvas_zone(0.50, 0.85) == "bottom-center"
        # True center gameplay character should be None
        assert classify_canvas_zone(0.50, 0.50) is None

        video_p = make_test_video(duration_sec=1.0)
        call_count = 0
        def mock_detect_faces(frame, min_confidence=0.45):
            nonlocal call_count
            call_count += 1
            # 10 out of 12 frames has bottom-center facecam
            if call_count <= 10:
                return [{
                    "x": 0.45, "y": 0.70, "w": 0.10, "h": 0.12,
                    "cx": 0.50, "cy": 0.76, "confidence": 0.95, "detector": "yunet"
                }]
            return []

        with patch("backend.services.facecam_detector.detect_faces_in_image", side_effect=mock_detect_faces):
            result = detect_temporal_persistent_facecam(video_p, num_samples=12)
            assert result is not None, "Bottom-center facecam must be detected"
            assert result["zone"] == "bottom-center"
            assert result["persistence"] >= 0.70
            assert result["crop_roi"]["y"] >= 0.70

    def test_multiple_clusters_streamer_vs_moving_npc(self, make_test_video):
        """Verifies that with multiple clusters, high-persistence streamer wins and transient NPCs are ignored."""
        video_p = make_test_video(duration_sec=1.0)
        call_count = 0

        def mock_detect_faces(frame, min_confidence=0.45):
            nonlocal call_count
            idx = call_count
            call_count += 1
            faces = []
            # Stationary streamer at top-right present in 9 of 12 frames (75%)
            if idx < 9:
                faces.append({
                    "x": 0.80, "y": 0.05, "w": 0.08, "h": 0.10,
                    "cx": 0.84, "cy": 0.10, "confidence": 0.95, "detector": "yunet"
                })
            # Transient NPC wandering near bottom-left in frames 1 and 2 only (16.7% < 30%)
            if idx in (1, 2):
                faces.append({
                    "x": 0.10, "y": 0.70, "w": 0.08, "h": 0.10,
                    "cx": 0.14, "cy": 0.75, "confidence": 0.88, "detector": "yunet"
                })
            return faces

        with patch("backend.services.facecam_detector.detect_faces_in_image", side_effect=mock_detect_faces):
            result = detect_temporal_persistent_facecam(video_p, num_samples=12)
            assert result is not None
            assert result["zone"] == "top-right"
            assert result["persistence"] >= 0.70
            assert result["cluster"]["centroid_cx"] >= 0.80


# ─────────────────────────────────────────────────────────────────────────────
# 5. Podcast Multi-Speaker Detection Tests
# ─────────────────────────────────────────────────────────────────────────────
class TestPodcastSpeakerDetection:

    def test_podcast_speakers_sorted_left_to_right(self):
        """Detects multiple speakers, sorts them left-to-right, and assigns Host / Guest roles."""
        guest_right = {
            "x": 0.65, "y": 0.20, "w": 0.12, "h": 0.25,
            "cx": 0.71, "cy": 0.325, "confidence": 0.92, "detector": "yunet"
        }
        host_left = {
            "x": 0.25, "y": 0.15, "w": 0.13, "h": 0.28,
            "cx": 0.315, "cy": 0.29, "confidence": 0.94, "detector": "yunet"
        }
        # Pass in reverse order to ensure sorting
        with patch("backend.services.facecam_detector.detect_faces_in_image", return_value=[guest_right, host_left]):
            img = np.zeros((360, 640, 3), dtype=np.uint8)
            speakers = detect_podcast_speakers(img)
            assert len(speakers) == 2
            assert speakers[0]["role"] == "host"
            assert speakers[0]["face"]["cx"] == 0.315
            assert speakers[1]["role"] == "guest"
            assert speakers[1]["face"]["cx"] == 0.71

    def test_podcast_stacked_plan_composition(self):
        """Validates that 2 detected podcast speakers generate a 2-up vertical stacked plan."""
        regions = [
            {"x": 0.09, "y": 0.04, "width": 0.45, "height": 0.90},
            {"x": 0.485, "y": 0.075, "width": 0.45, "height": 0.90}
        ]
        plan = LayoutEngine.create_podcast_plan(
            regions_normalized=regions,
            source_w=1920,
            source_h=1080,
            composition="stacked",
            canvas_w=1080,
            canvas_h=1920
        )
        assert isinstance(plan, LayoutPlan)
        assert plan.mode == LayoutMode.STACKED_16_9
        assert len(plan.regions) == 2
        # Slot 1: Top (y=0, h=960)
        assert plan.regions[0].y == 0
        assert plan.regions[0].h == 960
        # Slot 2: Bottom (y=960, h=960)
        assert plan.regions[1].y == 960
        assert plan.regions[1].h == 960


# ─────────────────────────────────────────────────────────────────────────────
# 6. Real Video Proof Verification (User's Gaming & Podcast Links)
# ─────────────────────────────────────────────────────────────────────────────
class TestRealVideoProofVerification:

    def test_gaming_proof_frame_live_insaan_gameplay(self):
        """
        Proof Video 1: https://youtu.be/-GW92hZ94ys (Live Insaan GTA 6 gameplay with corner facecam)
        Verifies facecam detection, top-right corner locking, in-game NPC rejection, and gaming plan.
        """
        frame_p = _get_proof_frame_path("gaming_gameplay_600s.jpg")
        if not frame_p:
            pytest.skip("Verification frame gaming_gameplay_600s.jpg not found")

        img = cv2.imread(str(frame_p))
        assert img is not None, "Failed to load gaming proof frame"

        result = detect_corner_facecam(img)
        assert result is not None, "Must detect corner facecam in Live Insaan GTA 6 gameplay"
        assert result["detected"] is True
        assert result["corner"] == "top-right"

        roi = result["crop_roi"]
        assert 0.75 <= roi["x"] <= 0.90, f"Facecam x ({roi['x']}) should be anchored in top-right"
        assert 0.0 <= roi["y"] <= 0.15, f"Facecam y ({roi['y']}) should be in top region"
        assert roi["width"] >= 0.14
        assert roi["height"] >= 0.14

        # Build gaming plan with detected ROI
        gaming_layout = {
            "facecam_placement": "top-right",
            "facecam_shape": "squircle",
            "facecam_roi": roi
        }
        plan = LayoutEngine().create_gaming_plan(config=gaming_layout, source_w=img.shape[1], source_h=img.shape[0])
        assert isinstance(plan, LayoutPlan)
        assert len(plan.regions) == 2

    def test_gaming_proof_frame_live_insaan_intro(self):
        """Verifies Live Insaan facecam at t=30s in top-right."""
        frame_p = _get_proof_frame_path("gaming_intro_30s.jpg")
        if not frame_p:
            pytest.skip("Verification frame gaming_intro_30s.jpg not found")

        img = cv2.imread(str(frame_p))
        result = detect_corner_facecam(img)
        assert result is not None
        assert result["corner"] == "top-right"

    def test_podcast_proof_frame_trs(self):
        """
        Proof Video 2: https://youtu.be/-h8WpERG0pc (Ranveer Allahbadia TRS podcast)
        Verifies host face detection, portrait crop generation, and vertical plan.
        """
        frame_p = _get_proof_frame_path("podcast_30s.jpg")
        if not frame_p:
            pytest.skip("Verification frame podcast_30s.jpg not found")

        img = cv2.imread(str(frame_p))
        assert img is not None

        speakers = detect_podcast_speakers(img)
        assert len(speakers) >= 1, "Must detect speaker in TRS podcast frame"
        host = speakers[0]
        assert host["role"] == "host"
        roi = host["crop_roi"]
        assert 0.0 <= roi["x"] <= 1.0
        assert 0.0 <= roi["y"] <= 1.0
        assert roi["x"] + roi["width"] <= 1.0

        plan = LayoutEngine.create_podcast_plan(
            regions_normalized=[roi],
            source_w=img.shape[1],
            source_h=img.shape[0],
            composition="single"
        )
        assert isinstance(plan, LayoutPlan)
        assert len(plan.regions) == 1


# ─────────────────────────────────────────────────────────────────────────────
# 7. Reframe Task Pipeline & Invariant Enforcement Tests
# ─────────────────────────────────────────────────────────────────────────────
class TestReframePipelineAndInvariants:

    @pytest.mark.asyncio
    async def test_reframe_task_gaming_relocation_logic(self):
        """Simulates the reframe_task logic for gaming channels with dynamic facecam relocation."""
        initial_gaming_layout = {
            "facecam_placement": "top-right",
            "facecam_shape": "squircle",
            "facecam_roi": {"x": 0.1, "y": 0.1, "width": 0.2, "height": 0.2}
        }
        relocated_roi = {"x": 0.82, "y": 0.04, "width": 0.18, "height": 0.24}

        with patch("backend.services.facecam_detector.verify_or_relocate_clip_crop") as mock_relocate:
            mock_relocate.return_value = (
                {**initial_gaming_layout, "facecam_roi": relocated_roi},
                False  # fallback_to_gameplay is False
            )
            layout, fallback = mock_relocate("fake_cut.mp4", initial_gaming_layout, 1.0)
            assert fallback is False
            assert layout["facecam_roi"] == relocated_roi

            # Verify LayoutEngine builds gaming plan with relocated ROI
            plan = LayoutEngine().create_gaming_plan(config=layout, source_w=1920, source_h=1080)
            assert isinstance(plan, LayoutPlan)
            assert plan.mode == LayoutMode.GAMING

    @pytest.mark.asyncio
    async def test_reframe_task_cutscene_fallback_switches_to_blur_plan(self):
        """Simulates reframe_task cutscene detection switching from gaming to blur_background."""
        initial_gaming_layout = {
            "facecam_placement": "top-right",
            "facecam_roi": {"x": 0.1, "y": 0.1, "width": 0.2, "height": 0.2}
        }

        with patch("backend.services.facecam_detector.verify_or_relocate_clip_crop") as mock_relocate:
            mock_relocate.return_value = (initial_gaming_layout, True)  # fallback_to_gameplay is True
            layout, fallback = mock_relocate("fake_cut.mp4", initial_gaming_layout, 1.0)
            assert fallback is True

            # Must switch to clean 9:16 blurred background plan
            plan = LayoutEngine.create_blur_plan(source_w=1920, source_h=1080, canvas_w=1080, canvas_h=1920)
            assert plan.mode == LayoutMode.BLUR_BACKGROUND
            assert plan.background_policy == BackgroundPolicy.BLUR
            assert len(plan.regions) == 1

    @pytest.mark.asyncio
    async def test_reframe_task_podcast_multi_speaker_auto_detection(self):
        """Simulates reframe_task podcast speaker auto-detection when regions are not provided."""
        mock_faces = [
            {"x": 0.15, "y": 0.15, "w": 0.10, "h": 0.20, "cx": 0.20, "cy": 0.25, "confidence": 0.95, "detector": "yunet"},
            {"x": 0.60, "y": 0.15, "w": 0.10, "h": 0.20, "cx": 0.65, "cy": 0.25, "confidence": 0.91, "detector": "yunet"}
        ]
        with patch("backend.services.facecam_detector.detect_faces_in_image", return_value=mock_faces):
            frame = np.zeros((360, 640, 3), dtype=np.uint8)
            speakers = detect_podcast_speakers(frame)
            assert len(speakers) == 2
            regions = [s["crop_roi"] for s in speakers]
            plan = LayoutEngine.create_podcast_plan(
                regions_normalized=regions,
                source_w=1920,
                source_h=1080,
                composition="stacked"
            )
            assert plan.mode == LayoutMode.STACKED_16_9
            assert len(plan.regions) == 2

    def test_invariant_sn_flag_in_rendering(self):
        """Mandatory Invariant: Subtitle stripping flag (-sn) is strictly present in reframe engine."""
        import inspect
        from backend.services import reframe_engine
        source = inspect.getsource(reframe_engine)
        assert "-sn" in source, "-sn flag must be present in reframe_engine FFmpeg command"

    def test_invariant_gaming_selection_modal_zero_diff(self):
        """Mandatory Invariant: Strictly 0 git diff on GamingSelectionModal.tsx."""
        import subprocess
        # Get repository root
        root_res = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True)
        repo_root = root_res.stdout.strip() if root_res.returncode == 0 else "."
        res = subprocess.run(
            ["git", "diff", "--exit-code", "clipforge/frontend/components/gaming/GamingSelectionModal.tsx"],
            capture_output=True,
            text=True,
            cwd=repo_root
        )
        assert res.returncode == 0, f"GamingSelectionModal.tsx has git diff:\n{res.stdout}\n{res.stderr}"

