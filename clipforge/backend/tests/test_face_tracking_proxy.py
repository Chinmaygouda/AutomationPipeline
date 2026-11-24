"""
Unit tests for 4K Face Tracking Proxy Optimization (TASK-MED-01) in advanced_podcast_engine.py.

Verifies:
1. 4K proxy downsampling (16x pixel reduction, CPU inference speedup, INTER_AREA interpolation).
2. Coordinate fidelity and bounding box normalization across standard and non-standard 4K aspect ratios.
3. SFace landmark restoration (15-element array scaling, confidence untouched, alignCrop and feature extraction).
4. Resolution threshold boundaries (1080p bypass, 720p/480p bypass, 1920x1080 boundary, blank frame safety).
5. Subtitle burn-in exclusion invariant (-sn enforced across all video rendering pipelines).
"""

import inspect
import time
from unittest.mock import MagicMock, patch
import cv2
import numpy as np
import pytest

from backend.services.advanced_podcast_engine import (
    detect_faces_in_frame,
    _get_yunet_detector,
    _get_sface_recognizer,
    render_camera_following_video,
    render_visibility_driven_video,
)


class Test4KProxyDownsamplingAndSpeedup:
    """Tests pixel volume reduction, CPU inference acceleration, and interpolation method."""

    def test_4k_frame_pixel_volume_reduction(self):
        """Verify 4K frame (3840x2160) downsamples to 540p proxy (960x540), cutting pixels by exactly 16x."""
        h_f, w_f = 2160, 3840
        target_h = 540
        target_w = max(1, int(w_f * 540.0 / h_f))
        assert target_h == 540
        assert target_w == 960

        pixels_4k = w_f * h_f  # 8,294,400
        pixels_proxy = target_w * target_h  # 518,400
        reduction_factor = pixels_4k / float(pixels_proxy)
        assert reduction_factor == 16.0

        frame_4k = np.zeros((h_f, w_f, 3), dtype=np.uint8)
        proxy_frame = cv2.resize(frame_4k, (target_w, target_h), interpolation=cv2.INTER_AREA)
        assert proxy_frame.shape == (540, 960, 3)

    def test_yunet_proxy_inference_speedup_benchmark(self):
        """Verify that 540p proxy inference is significantly faster than native 4K inference on CPU."""
        frame_4k = np.zeros((2160, 3840, 3), dtype=np.uint8)

        # Warm up detectors
        detector_4k = _get_yunet_detector(3840, 2160)
        detector_proxy = _get_yunet_detector(960, 540)
        assert detector_4k is not None, "YuNet model must be present"

        # 1. Measure 4K native inference
        detector_4k.setInputSize((3840, 2160))
        t0 = time.perf_counter()
        detector_4k.detect(frame_4k)
        t_4k = time.perf_counter() - t0

        # 2. Measure 540p proxy downsample + inference
        t1 = time.perf_counter()
        proxy_frame = cv2.resize(frame_4k, (960, 540), interpolation=cv2.INTER_AREA)
        detector_proxy.setInputSize((960, 540))
        detector_proxy.detect(proxy_frame)
        t_proxy = time.perf_counter() - t1

        speedup = t_4k / max(1e-6, t_proxy)
        print(f"\n[BENCHMARK] 4K inference: {t_4k*1000:.1f}ms | 540p proxy (resize+detect): {t_proxy*1000:.1f}ms | Speedup: {speedup:.2f}x")
        # Proxy inference must be at least 5x faster on CPU (empirically 12-17x)
        assert speedup >= 5.0, f"Expected >= 5.0x speedup, got {speedup:.2f}x"

    def test_proxy_downsampling_uses_area_interpolation(self):
        """Verify that downsampling explicitly uses cv2.INTER_AREA to eliminate moire and aliasing artifacts."""
        frame_4k = np.zeros((2160, 3840, 3), dtype=np.uint8)

        orig_resize = cv2.resize
        called_with_inter_area = False

        def spy_resize(src, dsize, fx=0, fy=0, interpolation=cv2.INTER_LINEAR):
            nonlocal called_with_inter_area
            if interpolation == cv2.INTER_AREA and dsize == (960, 540):
                called_with_inter_area = True
            return orig_resize(src, dsize, fx=fx, fy=fy, interpolation=interpolation)

        with patch("backend.services.advanced_podcast_engine.cv2.resize", side_effect=spy_resize):
            detect_faces_in_frame(frame_4k)

        assert called_with_inter_area, "cv2.resize must be called with interpolation=cv2.INTER_AREA and dsize=(960, 540)"


class TestCoordinateFidelityAndNormalization:
    """Tests accuracy of normalized bounding box mapping from 540p proxy back to full 4K frame."""

    def test_normalized_bounding_box_fidelity_from_proxy(self):
        """Verify normalized coordinates produced from 540p proxy match full 4K normalized coordinates."""
        frame_4k = np.zeros((2160, 3840, 3), dtype=np.uint8)

        # Mock YuNet returning a detected face at (250, 125, 100, 125) in 960x540 proxy space
        mock_raw_face = np.array([
            250.0, 125.0, 100.0, 125.0,  # box x, y, w, h
            275.0, 162.5,                # right eye
            325.0, 162.5,                # left eye
            300.0, 187.5,                # nose tip
            280.0, 212.5,                # right mouth corner
            320.0, 212.5,                # left mouth corner
            0.95                         # confidence
        ], dtype=np.float32)

        mock_detector = MagicMock()
        mock_detector.detect.return_value = (None, np.array([mock_raw_face]))

        with patch("backend.services.advanced_podcast_engine._get_yunet_detector", return_value=mock_detector):
            faces = detect_faces_in_frame(frame_4k)

        assert len(faces) == 1
        face = faces[0]

        # In 960x540:
        # bx = 250 / 960 = 0.260416... -> 0.2604
        # by = 125 / 540 = 0.231481... -> 0.2315
        # bw = 100 / 960 = 0.104166... -> 0.1042
        # bh = 125 / 540 = 0.231481... -> 0.2315
        assert face["x"] == pytest.approx(0.2604, abs=1e-4)
        assert face["y"] == pytest.approx(0.2315, abs=1e-4)
        assert face["width"] == pytest.approx(0.1042, abs=1e-4)
        assert face["height"] == pytest.approx(0.2315, abs=1e-4)
        assert face["confidence"] == 0.95
        assert face["detector"] == "yunet"

        # Verify mathematical equivalence to full 4K frame
        # In 3840x2160: x_4k = 250 * 4 = 1000, y_4k = 125 * 4 = 500
        # bx_4k = 1000 / 3840 = 0.260416..., by_4k = 500 / 2160 = 0.231481...
        assert face["x"] == pytest.approx(1000.0 / 3840.0, abs=1e-4)
        assert face["y"] == pytest.approx(500.0 / 2160.0, abs=1e-4)

    def test_non_standard_4k_aspect_ratios_handled_cleanly(self):
        """Verify dynamic target_w calculation across DCI 4K, Ultrawide 4K, and Vertical 4K."""
        test_resolutions = [
            # (h, w, expected_target_w, expected_target_h)
            (2160, 4096, 1024, 540),  # DCI 4K (1.896:1)
            (1600, 3840, 1296, 540),  # Ultrawide 4K (2.40:1)
            (3840, 2160, 303, 540),   # Vertical 4K (9:16)
        ]

        for h, w, expected_w, expected_h in test_resolutions:
            frame = np.zeros((h, w, 3), dtype=np.uint8)

            mock_face = np.array([
                50.0, 50.0, 60.0, 60.0,
                65.0, 70.0, 95.0, 70.0, 80.0, 85.0, 70.0, 100.0, 90.0, 100.0,
                0.92
            ], dtype=np.float32)

            mock_detector = MagicMock()
            mock_detector.detect.return_value = (None, np.array([mock_face]))

            with patch("backend.services.advanced_podcast_engine._get_yunet_detector") as mock_get_det:
                mock_get_det.return_value = mock_detector
                faces = detect_faces_in_frame(frame)

                # Verify _get_yunet_detector was called with the calculated dynamic target dimensions
                mock_get_det.assert_called_with(expected_w, expected_h, min_confidence=0.50)

            assert len(faces) == 1
            f = faces[0]
            # Normalization must stay strictly bounded in [0.0, 1.0]
            assert 0.0 <= f["x"] <= 1.0
            assert 0.0 <= f["y"] <= 1.0
            assert 0.0 < f["width"] <= 1.0
            assert 0.0 < f["height"] <= 1.0


class TestSFaceLandmarkRestoration:
    """Tests restoration of 15-element raw_face landmarks to full-resolution pixel space."""

    def test_raw_face_landmarks_rescaled_to_full_4k_pixel_space(self):
        """Verify all 14 spatial coordinates are rescaled by (scale_x, scale_y) while confidence at index 14 is untouched."""
        frame_4k = np.zeros((2160, 3840, 3), dtype=np.uint8)

        proxy_raw_face = np.array([
            250.0, 125.0, 100.0, 125.0,  # box x, y, w, h
            275.0, 162.5,                # right eye
            325.0, 162.5,                # left eye
            300.0, 187.5,                # nose tip
            280.0, 212.5,                # right mouth corner
            320.0, 212.5,                # left mouth corner
            0.95                         # confidence
        ], dtype=np.float32)

        mock_detector = MagicMock()
        mock_detector.detect.return_value = (None, np.array([proxy_raw_face]))

        with patch("backend.services.advanced_podcast_engine._get_yunet_detector", return_value=mock_detector):
            faces = detect_faces_in_frame(frame_4k)

        assert len(faces) == 1
        raw_scaled = faces[0]["raw_face"]
        assert len(raw_scaled) == 15

        # scale_x = 3840 / 960 = 4.0, scale_y = 2160 / 540 = 4.0
        assert raw_scaled[0] == pytest.approx(1000.0)  # x
        assert raw_scaled[1] == pytest.approx(500.0)   # y
        assert raw_scaled[2] == pytest.approx(400.0)   # w
        assert raw_scaled[3] == pytest.approx(500.0)   # h
        assert raw_scaled[4] == pytest.approx(1100.0)  # re_x
        assert raw_scaled[5] == pytest.approx(650.0)   # re_y
        assert raw_scaled[6] == pytest.approx(1300.0)  # le_x
        assert raw_scaled[7] == pytest.approx(650.0)   # le_y
        assert raw_scaled[8] == pytest.approx(1200.0)  # nose_x
        assert raw_scaled[9] == pytest.approx(750.0)   # nose_y
        assert raw_scaled[10] == pytest.approx(1120.0) # rcm_x
        assert raw_scaled[11] == pytest.approx(850.0)  # rcm_y
        assert raw_scaled[12] == pytest.approx(1280.0) # lcm_x
        assert raw_scaled[13] == pytest.approx(850.0)  # lcm_y
        # Confidence score at index 14 must remain strictly untouched!
        assert raw_scaled[14] == pytest.approx(0.95)

    def test_sface_align_crop_executes_accurately_on_rescaled_landmarks(self):
        """Verify SFace alignCrop successfully extracts 112x112 face patch and computes 128-dim embedding on 4K frame."""
        recognizer = _get_sface_recognizer()
        assert recognizer is not None, "SFace model must be available"

        frame_4k = np.zeros((2160, 3840, 3), dtype=np.uint8)
        # Paint face region with bright color in 4K frame
        frame_4k[500:1000, 1000:1400] = [0, 255, 255]

        # Synthetic proxy landmarks corresponding to face at (1000, 500, 400, 500)
        proxy_face = np.array([
            250.0, 125.0, 100.0, 125.0,
            275.0, 162.5, 325.0, 162.5, 300.0, 187.5, 280.0, 212.5, 320.0, 212.5,
            0.95
        ], dtype=np.float32)

        mock_detector = MagicMock()
        mock_detector.detect.return_value = (None, np.array([proxy_face]))

        with patch("backend.services.advanced_podcast_engine._get_yunet_detector", return_value=mock_detector):
            faces = detect_faces_in_frame(frame_4k)

        raw_face_scaled = np.array(faces[0]["raw_face"], dtype=np.float32)
        aligned = recognizer.alignCrop(frame_4k, raw_face_scaled)

        assert aligned is not None
        assert aligned.shape == (112, 112, 3)
        # Verify aligned face crop actually extracted the painted face region (not black background)
        assert aligned.mean() > 50.0

        feat = recognizer.feature(aligned)
        assert feat is not None
        assert feat.shape == (1, 128)


class TestResolutionThresholdBoundaries:
    """Tests native resolution bypass for <= 1080p and boundary edge cases."""

    def test_1080p_frames_remain_at_native_resolution(self):
        """Verify 1080p frame (1920x1080) bypasses downsampling and runs YuNet at native 1920x1080."""
        frame_1080p = np.zeros((1080, 1920, 3), dtype=np.uint8)

        mock_face = np.array([
            200.0, 150.0, 100.0, 120.0,
            225.0, 180.0, 275.0, 180.0, 250.0, 210.0, 230.0, 240.0, 270.0, 240.0,
            0.90
        ], dtype=np.float32)

        mock_detector = MagicMock()
        mock_detector.detect.return_value = (None, np.array([mock_face]))

        with patch("backend.services.advanced_podcast_engine._get_yunet_detector") as mock_get_det:
            mock_get_det.return_value = mock_detector
            faces = detect_faces_in_frame(frame_1080p)

            # Detector must be initialized with native (1920, 1080)
            mock_get_det.assert_called_with(1920, 1080, min_confidence=0.50)

        assert len(faces) == 1
        # raw_face coordinates must remain exactly equal to native coordinates (scale_x = 1.0, scale_y = 1.0)
        assert faces[0]["raw_face"][0] == pytest.approx(200.0)
        assert faces[0]["raw_face"][1] == pytest.approx(150.0)
        assert faces[0]["raw_face"][14] == pytest.approx(0.90)

    def test_720p_and_480p_frames_remain_at_native_resolution(self):
        """Verify 720p and 480p frames bypass proxy downsampling."""
        for h, w in [(720, 1280), (480, 640)]:
            frame = np.zeros((h, w, 3), dtype=np.uint8)
            with patch("backend.services.advanced_podcast_engine._get_yunet_detector") as mock_get_det:
                mock_detector = MagicMock()
                mock_detector.detect.return_value = (None, None)
                mock_get_det.return_value = mock_detector

                detect_faces_in_frame(frame)
                mock_get_det.assert_called_with(w, h, min_confidence=0.50)

    def test_threshold_boundary_edge_cases(self):
        """Verify strict boundary behavior at 1920x1080 vs 1921x1080 vs 1920x1081."""
        # Exact 1080p: native
        with patch("backend.services.advanced_podcast_engine._get_yunet_detector") as mock_get_det:
            mock_detector = MagicMock()
            mock_detector.detect.return_value = (None, None)
            mock_get_det.return_value = mock_detector
            detect_faces_in_frame(np.zeros((1080, 1920, 3), dtype=np.uint8))
            mock_get_det.assert_called_with(1920, 1080, min_confidence=0.50)

        # Width > 1920 by 1 pixel (1921x1080): triggers proxy
        with patch("backend.services.advanced_podcast_engine._get_yunet_detector") as mock_get_det:
            mock_detector = MagicMock()
            mock_detector.detect.return_value = (None, None)
            mock_get_det.return_value = mock_detector
            detect_faces_in_frame(np.zeros((1080, 1921, 3), dtype=np.uint8))
            # target_w = int(1921 * 540 / 1080) = 960
            mock_get_det.assert_called_with(960, 540, min_confidence=0.50)

        # Height > 1080 by 1 pixel (1920x1081): triggers proxy
        with patch("backend.services.advanced_podcast_engine._get_yunet_detector") as mock_get_det:
            mock_detector = MagicMock()
            mock_detector.detect.return_value = (None, None)
            mock_get_det.return_value = mock_detector
            detect_faces_in_frame(np.zeros((1081, 1920, 3), dtype=np.uint8))
            # target_w = int(1920 * 540 / 1081) = 959
            mock_get_det.assert_called_with(959, 540, min_confidence=0.50)

    def test_empty_or_blank_frames_handled_safely(self):
        """Verify None, empty numpy arrays, and blank 4K frames return [] without raising exceptions."""
        assert detect_faces_in_frame(None) == []
        assert detect_faces_in_frame(np.zeros((0, 0, 3), dtype=np.uint8)) == []

        blank_4k = np.zeros((2160, 3840, 3), dtype=np.uint8)
        res = detect_faces_in_frame(blank_4k)
        assert res == []


class TestSubtitleBurnInExclusionInvariant:
    """Verifies that all FFmpeg video rendering pipelines strictly exclude subtitle burn-in (-sn)."""

    def test_ffmpeg_rendering_pipelines_enforce_sn_flag(self):
        """Inspect source code of all video rendering functions in advanced_podcast_engine.py ensuring -sn is passed."""
        render_funcs = [
            render_camera_following_video,
            render_visibility_driven_video,
        ]

        for func in render_funcs:
            source = inspect.getsource(func)
            assert '"-sn"' in source or "'-sn'" in source, (
                f"Function {func.__name__} in advanced_podcast_engine.py must include '-sn' in FFmpeg argument list!"
            )
