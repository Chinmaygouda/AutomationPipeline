"""
Clip Cutter — FFmpeg-based video cutting, 9:16 reframing, and caption burn-in.

Reframe modes:
  crop     — Smart crop: OpenCV face detection + EMA smoothing → dynamic pan-and-scan strip
  fit      — Letterbox: full landscape frame centered in 9:16 with black bars
  blur     — Blurred background stack (duplicate + boxblur + overlay)
  template — Custom background image as canvas; landscape video centered at original ratio
"""
import asyncio
import subprocess
import json
import os
import textwrap
from pathlib import Path
from backend.core.config import settings


# ── FFmpeg helpers ──────────────────────────────────────────────────────────

async def run_ffmpeg(args: list[str]) -> tuple[int, str, str]:
    """Run an ffmpeg command asynchronously."""
    cmd = ["ffmpeg", "-y"] + args
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE
    )
    stdout, stderr = await proc.communicate()
    return proc.returncode, stdout.decode(), stderr.decode()


async def get_video_dimensions(video_path: Path) -> tuple[int, int]:
    """Get width and height of video using ffprobe."""
    cmd = [
        "ffprobe", "-v", "quiet",
        "-print_format", "json",
        "-show_streams",
        str(video_path)
    ]
    proc = await asyncio.create_subprocess_exec(
        *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
    )
    stdout, _ = await proc.communicate()
    data = json.loads(stdout.decode())
    for stream in data.get("streams", []):
        if stream.get("codec_type") == "video":
            return stream["width"], stream["height"]
    return 1920, 1080


# ── Caption Rendering ──────────────────────────────────────────────────────────

def build_drawtext_filter(
    caption: str,
    position: str = "top",
    font_size: int = 24,
    video_width: int = 1080,
    video_height: int = 1920,
    duration: float = None,
) -> str:
    """
    Build an FFmpeg drawtext filter string for burning captions into video.
    
    Args:
        caption: Text to draw
        position: "top" or "bottom" (default: "top")
        font_size: Font size in pixels
        video_width: Video width (for centering)
        video_height: Video height
        duration: How long to show caption in seconds (None = entire video)
    
    Returns:
        FFmpeg drawtext filter string
    """
    # Escape special characters for FFmpeg
    escaped_text = caption.replace("'", "\\'").replace(":", "\\:")
    
    # Calculate Y position (top or bottom with padding)
    padding = 20
    if position.lower() == "top":
        y_pos = padding
    else:
        y_pos = video_height - font_size - padding
    
    # Center text horizontally
    x_pos = "(w-text_w)/2"
    
    # Build duration condition (if duration is specified)
    time_condition = ""
    if duration:
        # Show caption only for the first `duration` seconds
        time_condition = f":enable='lte(t\\,{duration})'"
    
    # Build the drawtext filter
    # Using:
    # - box=1: Draw background box for readability
    # - boxcolor: White with transparency
    # - borderw: Outline width for contrast
    # - fontcolor: Bold white text
    drawtext_filter = (
        f"drawtext="
        f"text='{escaped_text}':"
        f"fontfile='C\\:/Windows/Fonts/arial.ttf':"
        f"fontsize={font_size}:"
        f"fontcolor=white:"
        f"x={x_pos}:"
        f"y={y_pos}:"
        f"box=1:"
        f"boxcolor=black@0.7:"
        f"boxborderw=2:"
        f"borderw=2:"
        f"bordercolor=black"
        f"{time_condition}"
    )
    
    return drawtext_filter


def should_apply_caption_filter(vf: str) -> str:
    """
    Add caption drawtext filter to existing FFmpeg filter chain.
    
    This function is used to append a drawtext filter to an existing
    video filter string. It handles both simple and complex filters.
    """
    # This is a helper that will be used in reframe_to_vertical
    # We'll modify reframe_to_vertical to accept and apply captions
    return vf


# ── Kalman Filter & MediaPipe Face Tracker ───────────────────────────────────

import numpy as np

class KalmanFilter2D:
    """
    Lightweight 2D Constant Velocity Kalman Filter using NumPy.
    Tracks state x = [pos_x, vel_x, pos_y, vel_y]^T.
    """
    def __init__(self, init_x: float, init_y: float, dt: float = 0.2):
        self.dt = dt
        # State vector: [x, vx, y, vy]
        self.x = np.array([init_x, 0.0, init_y, 0.0], dtype=np.float32)
        
        # State transition matrix F
        self.F = np.array([
            [1.0, dt,  0.0, 0.0],
            [0.0, 1.0, 0.0, 0.0],
            [0.0, 0.0, 1.0, dt ],
            [0.0, 0.0, 0.0, 1.0]
        ], dtype=np.float32)
        
        # Measurement matrix H (we only measure px and py)
        self.H = np.array([
            [1.0, 0.0, 0.0, 0.0],
            [0.0, 0.0, 1.0, 0.0]
        ], dtype=np.float32)
        
        # Covariance matrix P
        self.P = np.eye(4, dtype=np.float32) * 10.0
        
        # Process noise covariance Q
        self.Q = np.array([
            [0.1, 0.0, 0.0, 0.0],
            [0.0, 1.0, 0.0, 0.0],
            [0.0, 0.0, 0.1, 0.0],
            [0.0, 0.0, 0.0, 1.0]
        ], dtype=np.float32) * 0.5
        
        # Measurement noise covariance R (std deviation of ~5 pixels)
        self.R = np.eye(2, dtype=np.float32) * 25.0

    def predict(self, decay_velocity: float = 0.95):
        """Predict the next state and apply friction decay to velocity."""
        self.x = np.dot(self.F, self.x)
        # Apply velocity decay to prevent camera drifting infinitely when tracking is lost
        self.x[1] *= decay_velocity
        self.x[3] *= decay_velocity
        self.P = np.dot(np.dot(self.F, self.P), self.F.T) + self.Q

    def update(self, z_x: float, z_y: float):
        """Update the state with a new position measurement [z_x, z_y]."""
        z = np.array([z_x, z_y], dtype=np.float32)
        y = z - np.dot(self.H, self.x)  # Residual
        S = np.dot(np.dot(self.H, self.P), self.H.T) + self.R
        K = np.dot(np.dot(self.P, self.H.T), np.linalg.inv(S))  # Kalman Gain
        self.x = self.x + np.dot(K, y)
        I = np.eye(4, dtype=np.float32)
        self.P = np.dot(I - np.dot(K, self.H), self.P)

    @property
    def position(self) -> tuple[float, float]:
        return float(self.x[0]), float(self.x[2])


def build_dynamic_crop_coords(
    video_path: Path,
    crop_w: int,
    crop_h: int,
    width: int,
    height: int,
    alpha: float = 0.15,
    sample_fps: float = 5.0,
) -> tuple[list[tuple[int, int, int, int]], list[int], float, int]:
    """
    Run MediaPipe Face Mesh, Face Detection, and Pose Detection to track the subject
    and generate dynamic crop coordinates (x, y, w, h).
    
    Returns:
      coords: list of tuples (cx, cy, cw, ch) for each sampled frame
      frame_indices: list of frame indices sampled
      fps: video FPS
      total_frames: total frames in video
    """
    default_x = (width - crop_w) // 2
    default_y = (height - crop_h) // 2
    coords = []

    try:
        import cv2
        import numpy as np
        import mediapipe as mp

        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened():
            return [(default_x, default_y, crop_w, crop_h)], [0], 25.0, 1

        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))

        # Sample every Nth frame to hit ~sample_fps
        step = max(1, int(fps / sample_fps))
        frame_indices = list(range(0, total_frames, step))

        # Initialize Kalman Filter at center
        kf = KalmanFilter2D(default_x, default_y, dt=1.0/sample_fps)
        
        # Initialize smoothed width and height
        smooth_w = crop_w
        smooth_h = crop_h

        # Initialize detectors
        mp_face_mesh = mp.solutions.face_mesh
        mp_face_detection = mp.solutions.face_detection
        mp_pose = mp.solutions.pose
        
        # Simple tracking state for active speaker detection
        tracks = {}
        next_track_id = 0

        with (
            mp_face_mesh.FaceMesh(max_num_faces=3, refine_landmarks=True, min_detection_confidence=0.5) as face_mesh,
            mp_face_detection.FaceDetection(model_selection=0, min_detection_confidence=0.5) as face_detector,
            mp_pose.Pose(static_image_mode=False, min_detection_confidence=0.5, min_tracking_confidence=0.5) as pose_detector
        ):
            for idx in frame_indices:
                cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
                ret, frame = cap.read()
                if not ret or frame is None:
                    # Let Kalman filter coast
                    kf.predict(decay_velocity=0.9)
                    cx, cy = kf.position
                    coords.append((
                        int(max(0, min(width - smooth_w, cx))),
                        int(max(0, min(height - smooth_h, cy))),
                        smooth_w,
                        smooth_h
                    ))
                    continue

                h_f, w_f, _ = frame.shape
                rgb_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                
                # Run Face Mesh first (for multi-face speaker tracking + precise zooming)
                results_mesh = face_mesh.process(rgb_frame)
                
                raw_x = None
                raw_y = None
                target_w = crop_w
                target_h = crop_h

                if results_mesh.multi_face_landmarks:
                    current_faces = []
                    for face_landmarks in results_mesh.multi_face_landmarks:
                        xs_mesh = [l.x * w_f for l in face_landmarks.landmark]
                        ys_mesh = [l.y * h_f for l in face_landmarks.landmark]
                        fx_min, fx_max = min(xs_mesh), max(xs_mesh)
                        fy_min, fy_max = min(ys_mesh), max(ys_mesh)
                        cx_mesh = (fx_min + fx_max) / 2
                        cy_mesh = (fy_min + fy_max) / 2
                        fw_mesh = fx_max - fx_min
                        fh_mesh = fy_max - fy_min
                        
                        # Lip distance using landmark 13 (upper lip) and 14 (lower lip)
                        lip_dist = abs(face_landmarks.landmark[13].y - face_landmarks.landmark[14].y) * h_f
                        current_faces.append({
                            "center": (cx_mesh, cy_mesh),
                            "box": (fx_min, fy_min, fw_mesh, fh_mesh),
                            "lip_dist": lip_dist
                        })
                    
                    best_face = None
                    if len(current_faces) == 1:
                        best_face = current_faces[0]
                    else:
                        new_tracks = {}
                        for face in current_faces:
                            fc_x, fc_y = face["center"]
                            matched_id = None
                            min_dist = 120.0
                            for tid, tinfo in tracks.items():
                                tc_x, tc_y = tinfo["center"]
                                dist = np.sqrt((fc_x - tc_x)**2 + (fc_y - tc_y)**2)
                                if dist < min_dist:
                                    min_dist = dist
                                    matched_id = tid
                            
                            if matched_id is not None:
                                lip_dists = tracks[matched_id]["lip_dists"] + [face["lip_dist"]]
                                if len(lip_dists) > 8:
                                    lip_dists.pop(0)
                                new_tracks[matched_id] = {
                                    "center": (fc_x, fc_y),
                                    "lip_dists": lip_dists
                                }
                            else:
                                new_tracks[next_track_id] = {
                                    "center": (fc_x, fc_y),
                                    "lip_dists": [face["lip_dist"]]
                                }
                                next_track_id += 1
                        
                        tracks = new_tracks
                        
                        highest_var = -1.0
                        speaking_track_id = None
                        for tid, tinfo in tracks.items():
                            if len(tinfo["lip_dists"]) >= 3:
                                var = float(np.var(tinfo["lip_dists"]))
                                if var > highest_var:
                                    highest_var = var
                                    speaking_track_id = tid
                        
                        if speaking_track_id is not None and highest_var > 0.05:
                            sc_x, sc_y = tracks[speaking_track_id]["center"]
                            min_face_dist = 10.0
                            for face in current_faces:
                                fc_x, fc_y = face["center"]
                                dist = np.sqrt((fc_x - sc_x)**2 + (fc_y - sc_y)**2)
                                if dist < min_face_dist:
                                    min_face_dist = dist
                                    best_face = face
                        
                        if best_face is None:
                            best_face = max(current_faces, key=lambda f: f["box"][2] * f["box"][3])
                    
                    if best_face:
                        bx_x, bx_y, bx_w, bx_h = best_face["box"]
                        face_ratio = bx_h / h_f
                        
                        # Less aggressive zoom (keep it between 0.9 and 1.0)
                        zoom_scale = 0.9 + (face_ratio - 0.1) * (1.0 - 0.9) / (0.3 - 0.1)
                        zoom_scale = max(0.9, min(1.0, zoom_scale))
                        target_h = int(height * zoom_scale)
                        target_w = int(target_h * 9 / 16)

                        raw_x = bx_x + bx_w / 2 - target_w / 2
                        raw_y = max(0, bx_y - bx_h * 0.3)

                # Priority 2: Standard Face Detection (if Face Mesh didn't catch it)
                if raw_x is None:
                    results_det = face_detector.process(rgb_frame)
                    if results_det.detections:
                        largest_det = max(
                            results_det.detections,
                            key=lambda d: d.location_data.relative_bounding_box.width * d.location_data.relative_bounding_box.height
                        )
                        box = largest_det.location_data.relative_bounding_box
                        fx = int(box.xmin * w_f)
                        fy = int(box.ymin * h_f)
                        fw = int(box.width * w_f)
                        fh = int(box.height * h_f)
                        face_ratio = fh / h_f
                        zoom_scale = 0.9 + (face_ratio - 0.1) * (1.0 - 0.9) / (0.3 - 0.1)
                        zoom_scale = max(0.9, min(1.0, zoom_scale))
                        target_h = int(height * zoom_scale)
                        target_w = int(target_h * 9 / 16)

                        raw_x = fx + fw // 2 - target_w // 2
                        raw_y = max(0, fy - int(fh * 0.3))
                
                # Priority 3: Pose/Body Detection
                if raw_x is None:
                    results_pose = pose_detector.process(rgb_frame)
                    if results_pose.pose_landmarks:
                        landmarks = results_pose.pose_landmarks.landmark
                        key_indices = [0, 11, 12, 23, 24]
                        xs_pose = []
                        ys_pose = []
                        for idx_l in key_indices:
                            l = landmarks[idx_l]
                            if l.visibility > 0.5:
                                xs_pose.append(l.x * w_f)
                                ys_pose.append(l.y * h_f)
                        
                        if not xs_pose or not ys_pose:
                            xs_pose = [l.x * w_f for l in landmarks if l.visibility > 0.3]
                            ys_pose = [l.y * h_f for l in landmarks if l.visibility > 0.3]
                        
                        if not xs_pose or not ys_pose:
                            xs_pose = [l.x * w_f for l in landmarks]
                            ys_pose = [l.y * h_f for l in landmarks]
                        
                        if xs_pose and ys_pose:
                            x_min, x_max = min(xs_pose), max(xs_pose)
                            y_min, y_max = min(ys_pose), max(ys_pose)
                            
                            bh = y_max - y_min
                            body_ratio = bh / h_f
                            zoom_scale = 0.9 + (body_ratio - 0.3) * (1.0 - 0.9) / (0.8 - 0.3)
                            zoom_scale = max(0.9, min(1.0, zoom_scale))
                            target_h = int(height * zoom_scale)
                            target_w = int(target_h * 9 / 16)

                            raw_x = int((x_min + x_max) / 2) - target_w // 2
                            raw_y = max(0, int((y_min + y_max) / 2) - target_h // 2)
                            print(f"[FaceCrop] Tracking body with zoom {zoom_scale:.2f}")

                # Smooth the dynamic zoom dimensions via slow EMA (alpha=0.1)
                smooth_w = int(0.1 * target_w + 0.9 * smooth_w)
                smooth_h = int(smooth_w * 16 / 9)

                # Predict state (Kalman Filter)
                kf.predict(decay_velocity=0.95)

                if raw_x is not None and raw_y is not None:
                    # Correct state using measurement
                    kf.update(raw_x, raw_y)
                else:
                    # Priority 4: Default Center Crop Fallback
                    # Let the filter coast instead of snapping back to center on every missed detection.
                    pass

                # Fetch and clamp position
                cx, cy = kf.position
                cx_clamped = int(max(0, min(width - smooth_w, cx)))
                cy_clamped = int(max(0, min(height - smooth_h, cy)))
                coords.append((cx_clamped, cy_clamped, smooth_w, smooth_h))

        cap.release()
        
        if coords:
            # Lock crop dimensions (w, h) for the entire clip to prevent FFmpeg from dropping frames or freezing
            import numpy as np
            final_w = int(np.median([c[2] for c in coords]))
            if final_w % 2 != 0:
                final_w += 1
            final_h = int(final_w * 16 / 9)
            if final_h % 2 != 0:
                final_h += 1
            
            # Ensure final_h does not exceed height
            if final_h > height:
                final_h = (height // 2) * 2
                final_w = int(final_h * 9 / 16)
                final_w = (final_w // 2) * 2

            # Ensure final_w does not exceed width
            if final_w > width:
                final_w = (width // 2) * 2
                final_h = int(final_w * 16 / 9)
                final_h = (final_h // 2) * 2
                
            fixed_coords = []
            prev_x, prev_y = None, None
            for cx, cy, _, _ in coords:
                cx_clamped = (int(max(0, min(width - final_w, cx))) // 2) * 2
                cy_clamped = (int(max(0, min(height - final_h, cy))) // 2) * 2
                if prev_x is not None:
                    cx_clamped = int(prev_x + max(-24, min(24, cx_clamped - prev_x)))
                    cy_clamped = int(prev_y + max(-16, min(16, cy_clamped - prev_y)))
                fixed_coords.append((cx_clamped, cy_clamped, final_w, final_h))
                prev_x, prev_y = cx_clamped, cy_clamped

            # Extra temporal smoothing on the final crop path
            smoothed_coords = []
            prev_x, prev_y = None, None
            for cx, cy, cw, ch in fixed_coords:
                if prev_x is None:
                    smoothed_coords.append((cx, cy, cw, ch))
                else:
                    smooth_x = int(prev_x + (cx - prev_x) * 0.25)
                    smooth_y = int(prev_y + (cy - prev_y) * 0.25)
                    smoothed_coords.append((smooth_x, smooth_y, cw, ch))
                prev_x, prev_y = smoothed_coords[-1][0], smoothed_coords[-1][1]

            coords = smoothed_coords

        return (coords if coords else [(default_x, default_y, crop_w, crop_h)]), (frame_indices if coords else [0]), fps, total_frames

    except Exception as e:
        print(f"[FaceCrop] MediaPipe/Kalman tracking error: {e}. Defaulting to center crop.")
        return [(default_x, default_y, crop_w, crop_h)], [0], 25.0, 1


_face_cascade = None

def get_face_cascade():
    global _face_cascade
    if _face_cascade is None:
        import cv2
        cascade_path = cv2.data.haarcascades + 'haarcascade_frontalface_default.xml'
        _face_cascade = cv2.CascadeClassifier(cascade_path)
    return _face_cascade


def detect_best_crop_x(video_path: Path, crop_w: int, width: int, height: int, start_sec: float = None, end_sec: float = None) -> int:
    """
    Static fallback: scan video with MediaPipe Face Detection and return the median face center X.
    Used when dynamic EMA tracking is not available.
    """
    default_x = (width - crop_w) // 2
    try:
        import cv2
        import mediapipe as mp

        if not video_path.exists():
            return default_x

        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened():
            return default_x

        fps = cap.get(cv2.CAP_PROP_FPS)
        if not fps or fps <= 0:
            fps = 25.0

        if start_sec is not None and end_sec is not None:
            start_frame = int(start_sec * fps)
            end_frame = min(int(end_sec * fps), int(cap.get(cv2.CAP_PROP_FRAME_COUNT)))
            total_frames = end_frame - start_frame
        else:
            start_frame = 0
            total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        sample_interval = max(1, int(fps))
        frame_indices = list(range(start_frame, start_frame + total_frames, sample_interval))
        if len(frame_indices) > 30:
            step = len(frame_indices) / 30
            frame_indices = [frame_indices[int(i * step)] for i in range(30)]

        face_x_coords = []
        
        mp_face_detection = mp.solutions.face_detection
        with mp_face_detection.FaceDetection(model_selection=0, min_detection_confidence=0.5) as face_detector:
            for idx in frame_indices:
                cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
                ret, frame = cap.read()
                if not ret or frame is None:
                    continue
                rgb_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                results = face_detector.process(rgb_frame)
                if results.detections:
                    largest_det = max(
                        results.detections,
                        key=lambda d: d.location_data.relative_bounding_box.width * d.location_data.relative_bounding_box.height
                    )
                    box = largest_det.location_data.relative_bounding_box
                    h_f, w_f, _ = frame.shape
                    fx = int(box.xmin * w_f)
                    fw = int(box.width * w_f)
                    face_x_coords.append(fx + fw // 2)

        cap.release()
        if face_x_coords:
            median_x = int(np.median(face_x_coords))
            return max(0, min(width - crop_w, median_x - crop_w // 2))

    except Exception as e:
        print(f"[FaceCrop] Static detection error: {e}")

    return default_x


# ── Hook Title Bar Generator ─────────────────────────────────────────────────

def _find_emoji_font() -> str | None:
    """Find a Noto Color Emoji font installed in the system."""
    candidates = [
        "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf",
        "/usr/share/fonts/noto/NotoColorEmoji.ttf",
        "/usr/share/fonts/truetype/noto-color-emoji/NotoColorEmoji.ttf",
    ]
    for c in candidates:
        if os.path.exists(c):
            return c
    return None


def _find_bold_font() -> str | None:
    """Find a bold sans-serif font installed in the system."""
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
        "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
    ]
    for c in candidates:
        if os.path.exists(c):
            return c
    return None


async def burn_hook_title(
    input_path: Path,
    output_path: Path,
    title: str,
    video_width: int = 1080,
    font_size: int = 55,
    max_chars: int = 48,
    y_offset: int = 36,
) -> Path:
    """
    Burn a static hook-title directly on top of the video (no black bar background).
    Renders white bold text with a thick dark shadow on a transparent PNG,
    then overlays it at the top of the full-size video.
    """
    import tempfile
    try:
        from PIL import Image, ImageDraw, ImageFont
    except ImportError:
        print("[HookTitle] Pillow not available — skipping hook title")
        import shutil
        shutil.copy2(str(input_path), str(output_path))
        return output_path

    # Truncate title to max_chars (1 line)
    title = title.strip()
    if len(title) > max_chars:
        title = title[:max_chars - 1].rstrip() + "…"

    # Load bold font
    font_path = _find_bold_font()
    try:
        font = ImageFont.truetype(font_path, font_size) if font_path else ImageFont.load_default()
    except Exception:
        font = ImageFont.load_default()

    # Create a tall-enough transparent canvas to hold the text
    canvas_h = font_size + y_offset + 30
    img = Image.new("RGBA", (video_width, canvas_h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    x = 24
    y = y_offset

    # Draw thick dark stroke/shadow in all 8 directions for readability on any background
    shadow_color = (0, 0, 0, 220)
    for dx in range(-3, 4):
        for dy in range(-3, 4):
            if dx != 0 or dy != 0:
                draw.text((x + dx, y + dy), title, font=font, fill=shadow_color)

    # Draw white text on top
    draw.text((x, y), title, font=font, fill=(255, 255, 255, 255))

    # Save transparent PNG to temp file
    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tmp:
        tmp_png = Path(tmp.name)
    img.save(str(tmp_png), "PNG")

    # FFmpeg: overlay transparent text PNG at top of full video (no scaling)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        code, _, err = await run_ffmpeg([
            "-i", str(input_path),
            "-i", str(tmp_png),
            "-filter_complex",
            "[0:v][1:v]overlay=0:0,setsar=1[out]",
            "-map", "[out]",
            "-map", "0:a?",
            "-c:v", "libx264",
            "-c:a", "aac",
            "-preset", "fast",
            "-crf", "18",
            str(output_path)
        ])
    finally:
        try:
            tmp_png.unlink()
        except Exception:
            pass

    if code != 0:
        raise RuntimeError(f"[HookTitle] FFmpeg overlay failed: {err}")

    print(f"[HookTitle] Burned hook title: '{title}'")
    return output_path


# ── Core Cut ────────────────────────────────────────────────────────────────

async def cut_clip(input_path: Path, output_path: Path, start: float, end: float) -> Path:
    """Cut a clip from start to end seconds."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    duration = end - start
    code, _, err = await run_ffmpeg([
        "-ss", str(start),
        "-i", str(input_path),
        "-t", str(duration),
        "-c:v", "libx264",
        "-c:a", "copy",
        "-preset", "ultrafast",
        "-crf", "17",
        str(output_path)
    ])
    if code != 0:
        raise RuntimeError(f"FFmpeg cut failed: {err}")
    return output_path


# ── Reframing ───────────────────────────────────────────────────────────────

async def reframe_to_vertical(
    input_path: Path,
    output_path: Path,
    mode: str = None,
    template_path: Path = None,
    srt_path: Path = None,
    use_ass: bool = False,
    caption: str = None,
    caption_style: str = "top",
    caption_font_size: int = 24,
    caption_duration: float = None,
    hook_title_text: str = None,
) -> Path:
    """
    Convert video to vertical 9:16 format (1080x1920) for Shorts/Reels/TikTok.

    Modes:
      "crop"     → EMA face-tracked dynamic pan-and-scan; falls back to static center-crop.
      "fit"      → Scale to fit inside 9:16 with black bars (full frame visible).
      "blur"     → Blurred duplicate background with original centered on top.
      "template" → Custom background image canvas; landscape video centered at original ratio.

    If source is already vertical (aspect ≤ 9:16), always skips crop and scales only.
    
    Caption Parameters:
      caption: Text to overlay on video
      caption_style: Position of caption ("top" or "bottom")
      caption_font_size: Font size in pixels
      caption_duration: How long to show caption (None = entire video)
    """
    if mode is None:
        mode = getattr(settings, "REFRAME_MODE", "blur")

    width, height = await get_video_dimensions(input_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    cmd_file_path = None

    target_w, target_h = 1080, 1920
    input_ratio = width / height
    target_ratio = target_w / target_h  # 0.5625

    print(f"[Reframe] Input: {width}x{height} (ratio={input_ratio:.3f}), mode={mode}")

    # ── Case 1: Already vertical — just scale ──────────────────────────────
    if input_ratio <= target_ratio + 0.02:
        print("[Reframe] Source is already vertical — scaling without crop")
        vf = (
            f"setsar=1,"
            f"scale={target_w}:{target_h}:force_original_aspect_ratio=decrease,"
            f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
        )
        if srt_path:
            sub_path_str = str(srt_path).replace("\\", "/")
            if use_ass:
                vf += f",ass={sub_path_str}"
            else:
                style = (
                    "FontName=Arial,FontSize=16,Bold=1,"
                    "PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,"
                    "Outline=2,Shadow=1,Alignment=2,MarginV=60"
                )
                vf += f",subtitles={sub_path_str}:force_style='{style}'"
        
        # Apply caption for already vertical videos
        if caption:
            caption_filter = build_drawtext_filter(
                caption=caption,
                position=caption_style,
                font_size=caption_font_size,
                video_width=target_w,
                video_height=target_h,
                duration=caption_duration
            )
            vf += f",{caption_filter}"

        code, _, err = await run_ffmpeg([
            "-i", str(input_path), "-vf", vf,
            "-c:v", "libx264", "-c:a", "aac", "-preset", "fast", "-crf", "18",
            str(output_path)
        ])
        if code != 0:
            raise RuntimeError(f"FFmpeg scale failed: {err}")
        return output_path

    # ── Case 2: Template mode — custom background image ────────────────────
    if mode == "template":
        bg_path = template_path or _find_default_template()
        if bg_path and bg_path.exists():
            print(f"[Reframe] Template mode — background: {bg_path}")
            # Scale background image to fill 9:16, scale video to fit width with original ratio
            vf_complex = (
                f"[0:v]scale={target_w}:{target_h}:force_original_aspect_ratio=increase,"
                f"crop={target_w}:{target_h}[bg];"
                f"[1:v]scale={target_w}:-2:force_original_aspect_ratio=decrease[fg];"
                f"[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1"
            )
            if srt_path:
                sub_path_str = str(srt_path).replace("\\", "/")
                if use_ass:
                    vf_complex += f",ass={sub_path_str}"
                else:
                    style = (
                        "FontName=Arial,FontSize=16,Bold=1,"
                        "PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,"
                        "Outline=2,Shadow=1,Alignment=2,MarginV=60"
                    )
                    vf_complex += f",subtitles={sub_path_str}:force_style='{style}'"
            
            # Apply caption to template mode
            if caption:
                caption_filter = build_drawtext_filter(
                    caption=caption,
                    position=caption_style,
                    font_size=caption_font_size,
                    video_width=target_w,
                    video_height=target_h,
                    duration=caption_duration
                )
                vf_complex += f",{caption_filter}"

            code, _, err = await run_ffmpeg([
                "-loop", "1", "-i", str(bg_path),
                "-i", str(input_path),
                "-filter_complex", vf_complex,
                "-map", "1:a?",
                "-c:v", "libx264", "-c:a", "aac",
                "-preset", "fast", "-crf", "18",
                "-shortest",
                str(output_path)
            ])
            if code == 0:
                return output_path
            print(f"[Reframe] Template mode FFmpeg failed: {err[:300]}. Falling back to blur.")

        print("[Reframe] Template image not found — falling back to blur mode")
        mode = "blur"

    # ── Case 3: Fit mode — letterbox ──────────────────────────────────────
    if mode == "fit":
        print("[Reframe] Landscape + fit mode — letterboxing full frame to 9:16")
        vf = (
            f"setsar=1,"
            f"scale={target_w}:-2:force_original_aspect_ratio=decrease,"
            f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
        )

    # ── Case 4: Blur mode — blurred duplicate stack ────────────────────────
    elif mode == "blur":
        print("[Reframe] Landscape + blur mode — creating blurred stack background")
        vf = (
            f"split[original][copy];"
            f"[copy]scale={target_w}:{target_h}:force_original_aspect_ratio=increase,"
            f"crop={target_w}:{target_h},"
            f"boxblur=20:10[bg];"
            f"[original]scale={target_w}:-2[fg];"
            f"[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1"
        )

    # ── Case 5: Crop mode — Kalman dynamic face tracking + dynamic zoom ────────
    else:
        crop_h = (height // 2) * 2
        crop_w = int(crop_h * 9 / 16)
        crop_w = (crop_w // 2) * 2
        if crop_w > width:
            crop_w = (width // 2) * 2
            crop_h = int(crop_w * 16 / 9)
            crop_h = (crop_h // 2) * 2

        # Run Kalman face tracking + dynamic zoom across sampled frames
        cmd_file_path = None
        try:
            import cv2
            coords, frame_indices, fps, total_frames = await asyncio.to_thread(
                build_dynamic_crop_coords, input_path, crop_w, crop_h, width, height
            )

            if len(coords) >= 1 and total_frames > 0:
                # Interpolate all 4 dimensions (x, y, w, h) per frame for silky smooth motion
                all_coords = []
                for f in range(total_frames):
                    idx = 0
                    while idx < len(frame_indices) - 1 and frame_indices[idx + 1] <= f:
                        idx += 1
                    if idx >= len(frame_indices) - 1 or len(coords) <= 1:
                        all_coords.append(coords[-1])
                    else:
                        f0, f1 = frame_indices[idx], frame_indices[idx + 1]
                        c0, c1 = coords[idx], coords[idx + 1]
                        t_ratio = (f - f0) / (f1 - f0) if f1 != f0 else 0
                        cx = int(c0[0] + (c1[0] - c0[0]) * t_ratio)
                        cy = int(c0[1] + (c1[1] - c0[1]) * t_ratio)
                        cw = int(c0[2] + (c1[2] - c0[2]) * t_ratio)
                        ch = int(c0[3] + (c1[3] - c0[3]) * t_ratio)
                        all_coords.append((cx, cy, cw, ch))

                # Write to temp command file (x, y, w, h per frame for dynamic zoom+pan)
                cmd_file_path = output_path.parent / f"{output_path.stem}_crop_cmd.txt"
                with open(cmd_file_path, "w", encoding="utf-8") as f_cmd:
                     for idx_frame, (cx, cy, cw, ch) in enumerate(all_coords):
                        t = idx_frame / fps
                        f_cmd.write(f"{t:.4f} crop x {cx};\n")
                        f_cmd.write(f"{t:.4f} crop y {cy};\n")
                        f_cmd.write(f"{t:.4f} crop w {cw};\n")
                        f_cmd.write(f"{t:.4f} crop h {ch};\n")

                cmd_path_str = str(cmd_file_path).replace("\\", "/")
                # Initialize crop with first frame's dimensions
                init_x, init_y, init_w, init_h = all_coords[0]
                print(f"[Reframe] Dynamic tracking enabled. {total_frames} frames, zoom range: {min(c[2] for c in all_coords)}-{max(c[2] for c in all_coords)}px")
                vf = (
                    f"setsar=1,"
                    f"sendcmd=f='{cmd_path_str}',"
                    f"crop={init_w}:{init_h}:{init_x}:{init_y},"
                    f"scale={target_w}:{target_h}:flags=lanczos:force_original_aspect_ratio=decrease,"
                    f"unsharp=5:5:0.8:3:3:0.4,"
                    f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
                )
            else:
                raise ValueError("No coords returned")

        except Exception as dyn_err:
            print(f"[Reframe] Dynamic crop failed ({dyn_err}) — using static face detection")
            crop_x = await asyncio.to_thread(detect_best_crop_x, input_path, crop_w, width, height)
            crop_y = (height - crop_h) // 2
            crop_x = (crop_x // 2) * 2
            crop_y = (crop_y // 2) * 2
            vf = (
                f"setsar=1,"
                f"crop={crop_w}:{crop_h}:{crop_x}:{crop_y},"
                f"scale={target_w}:{target_h}:flags=lanczos:force_original_aspect_ratio=decrease,"
                f"unsharp=5:5:0.8:3:3:0.4,"
                f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
            )

    if srt_path:
        sub_path_str = str(srt_path).replace("\\", "/")
        if use_ass:
            vf += f",ass={sub_path_str}"
        else:
            style = (
                "FontName=Arial,FontSize=16,Bold=1,"
                "PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,"
                "Outline=2,Shadow=1,Alignment=2,MarginV=60"
            )
            vf += f",subtitles={sub_path_str}:force_style='{style}'"

    # ── Apply Caption Overlay ──────────────────────────────────────────────
    if caption:
        caption_filter = build_drawtext_filter(
            caption=caption,
            position=caption_style,
            font_size=caption_font_size,
            video_width=target_w,
            video_height=target_h,
            duration=caption_duration
        )
        vf += f",{caption_filter}"
        print(f"[Reframe] Applied caption: '{caption}'")

    try:
        code, _, err = await run_ffmpeg([
            "-i", str(input_path),
            "-vf" if mode != "blur" else "-filter_complex", vf,
            "-c:v", "libx264",
            "-c:a", "aac",
            "-preset", "fast",
            "-crf", "18",
            str(output_path)
        ])
    finally:
        # Clean up sendcmd file if it was created
        if cmd_file_path is not None and cmd_file_path.exists():
            try:
                cmd_file_path.unlink()
            except Exception as cleanup_err:
                print(f"[Reframe] Failed to delete temp sendcmd file: {cleanup_err}")

    if code != 0:
        raise RuntimeError(f"FFmpeg reframe failed: {err}")

    # ── Hook Title Overlay (post-reframe pass) ─────────────────────────────
    if hook_title_text:
        titled_path = output_path.with_suffix(".titled.mp4")
        try:
            await burn_hook_title(
                input_path=output_path,
                output_path=titled_path,
                title=hook_title_text,
            )
            # Replace the reframed output with the titled version
            titled_path.replace(output_path)
        except Exception as ht_err:
            print(f"[HookTitle] Failed — skipping title overlay: {ht_err}")
            if titled_path.exists():
                titled_path.unlink()

    return output_path


def _find_default_template() -> Path | None:
    """Look for the custom background template image in known locations."""
    candidates = [
        settings.BASE_DIR / "Gemini_Generated_Image_2rh1j72rh1j72rh1.png",
        settings.BASE_DIR.parent / "Gemini_Generated_Image_2rh1j72rh1j72rh1.png",
        Path("Gemini_Generated_Image_2rh1j72rh1j72rh1.png"),
    ]
    for p in candidates:
        if p.exists():
            return p
    return None


# ── Thumbnail ────────────────────────────────────────────────────────────────

async def extract_thumbnail(video_path: Path, output_path: Path, time: float = 1.0) -> Path:
    """Extract a thumbnail image from video at given time."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    code, _, err = await run_ffmpeg([
        "-ss", str(time),
        "-i", str(video_path),
        "-vframes", "1",
        "-q:v", "2",
        "-strict", "unofficial",
        str(output_path)
    ])
    if code != 0:
        raise RuntimeError(f"Thumbnail extraction failed: {err}")
    return output_path


async def burn_captions(
    input_path: Path,
    output_path: Path,
    srt_path: Path,
    use_ass: bool = False,
) -> Path:
    """Burn styled SRT captions into video."""
    output_path.parent.mkdir(parents=True, exist_ok=True)

    if use_ass:
        sub_path_str = str(srt_path).replace("\\", "/")
        vf = f"ass={sub_path_str}"
    else:
        style = (
            "FontName=Arial,FontSize=14,Bold=1,"
            "PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,"
            "Outline=2,Shadow=1,Alignment=2,MarginV=30"
        )
        sub_path_str = str(srt_path).replace("\\", "/")
        vf = f"subtitles={sub_path_str}:force_style=\'{style}\'"

    code, _, err = await run_ffmpeg([
        "-i", str(input_path),
        "-vf", vf,
        "-c:v", "libx264",
        "-c:a", "aac",
        "-preset", "fast",
        "-crf", "23",
        str(output_path)
    ])

    if code != 0:
        raise RuntimeError(f"Caption burn failed: {err}")
    return output_path


# ── SRT Caption Generator ────────────────────────────────────────────────────

def generate_srt(segments: list[dict], output_path: Path) -> Path:
    """Generate SRT subtitle file from Whisper segments."""
    output_path.parent.mkdir(parents=True, exist_ok=True)

    def fmt_time(seconds: float) -> str:
        h = int(seconds // 3600)
        m = int((seconds % 3600) // 60)
        s = int(seconds % 60)
        ms = int((seconds % 1) * 1000)
        return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"

    with open(output_path, "w", encoding="utf-8") as f:
        for i, seg in enumerate(segments, 1):
            f.write(f"{i}\n")
            start_ts = fmt_time(seg["start"])
            end_ts = fmt_time(seg["end"])
            f.write(f"{start_ts} --> {end_ts}\n")
            text = seg["text"].strip()
            words = text.split()
            if len(words) > 8:
                mid = len(words) // 2
                text = " ".join(words[:mid]) + "\n" + " ".join(words[mid:])
            f.write(f"{text}\n\n")

    return output_path


# ── ASS Subtitle Generator (Styled) ─────────────────────────────────────────

def chunk_words(words: list[dict], max_words: int = 3, max_duration: float = 1.5, max_gap: float = 0.3) -> list[list[dict]]:
    """
    Group words into small readable visual chunks.
    Splits when:
    - Count reaches max_words (default 3)
    - Duration reaches max_duration (default 1.5s)
    - Gap between words exceeds max_gap (default 0.3s)
    - The word ends with punctuation (., !, ?, ,)
    """
    chunks = []
    current_chunk = []
    
    for w in words:
        word_text = w["word"].strip()
        word_start = w["start"]
        word_end = w["end"]
        
        if current_chunk:
            chunk_start = current_chunk[0]["start"]
            chunk_duration = word_end - chunk_start
            prev_word = current_chunk[-1]
            gap = word_start - prev_word["end"]
            
            # Check for punctuation on previous word
            prev_text = prev_word["word"].strip()
            ends_in_punctuation = prev_text and prev_text[-1] in {'.', '?', '!', ','}
            
            if (len(current_chunk) >= max_words or
                chunk_duration > max_duration or
                gap > max_gap or
                ends_in_punctuation):
                chunks.append(current_chunk)
                current_chunk = []
                
        current_chunk.append({
            "word": word_text,
            "start": word_start,
            "end": word_end
        })
        
    if current_chunk:
        chunks.append(current_chunk)
        
    return chunks


def get_all_words(segments: list[dict]) -> list[dict]:
    """
    Extract all words from segments. If a segment does not have a 'words' list,
    interpolate the word timings linearly across the segment's start and end.
    """
    all_words = []
    for seg in segments:
        seg_start = float(seg.get("start", 0.0))
        seg_end = float(seg.get("end", 0.0))
        seg_text = seg.get("text", "").strip()
        
        words = seg.get("words", [])
        if not words:
            # Interpolate word timings
            words_split = seg_text.split()
            if words_split:
                n = len(words_split)
                dur = max(0.01, seg_end - seg_start)
                avg_dur = dur / n
                words = []
                for idx, w in enumerate(words_split):
                    w_start = seg_start + idx * avg_dur
                    w_end = w_start + avg_dur
                    words.append({
                        "word": w,
                        "start": w_start,
                        "end": w_end
                    })
        
        for w in words:
            all_words.append({
                "word": w.get("word", "").strip(),
                "start": float(w.get("start", seg_start)),
                "end": float(w.get("end", seg_end))
            })
            
    all_words.sort(key=lambda x: x["start"])
    return all_words


def generate_ass(segments: list[dict], output_path: Path, video_w: int = 1080, video_h: int = 1920, style_mode: str = "dynamic") -> Path:
    """
    Generate an Advanced SubStation Alpha (.ass) subtitle file with:
      - Premium styling presets (hormozi, tiktok, modern_pop)
      - Word-by-word active highlighting (karaoke style)
      - Smart chunking for short-form visual flow
    """
    output_path.parent.mkdir(parents=True, exist_ok=True)

    def fmt_ass_time(seconds: float) -> str:
        seconds = max(0.0, seconds)
        h = int(seconds // 3600)
        m = int((seconds % 3600) // 60)
        s = int(seconds % 60)
        cs = int((seconds % 1) * 100)  # centiseconds
        return f"{h}:{m:02d}:{s:02d}.{cs:02d}"

    # ASS color format: &HAABBGGRR  (alpha, blue, green, red)
    white        = "&H00FFFFFF"
    black        = "&H00000000"
    yellow_pop   = "&H0000FFFF"  # bright yellow for emphasis words
    shadow_alpha = "&H88000000"  # semi-transparent shadow

    mode = style_mode.lower() if style_mode else "dynamic"

    # Style defaults (Modern Pop / Dynamic)
    font_name = "Arial"
    font_size_def = 60
    bold = -1
    outline = 3
    shadow = 2
    border_style = 1
    primary_colour = white
    secondary_colour = yellow_pop
    outline_colour = black
    back_colour = "&H00FFC0C0"  # soft indigo shadow glow
    margin_v = 160
    uppercase = False
    animate = True
    active_color_code = "&H00FFFF&"  # Yellow active highlight in events

    if mode in ("hormozi", "impact"):
        font_name = "Arial"  # Standard system bold font
        font_size_def = 75
        bold = -1
        outline = 6
        shadow = 0
        border_style = 1
        primary_colour = white
        secondary_colour = yellow_pop
        outline_colour = black
        back_colour = black
        margin_v = 180
        uppercase = True
        animate = False
        active_color_code = "&H00FFFF&"  # Yellow active highlight
    elif mode == "tiktok":
        font_name = "Arial"
        font_size_def = 52
        bold = -1
        outline = 4
        shadow = 0
        border_style = 3  # background box mode
        primary_colour = white
        secondary_colour = yellow_pop
        outline_colour = "&H80000000"  # semi-transparent black background box
        back_colour = black
        margin_v = 150
        uppercase = False
        animate = False
        active_color_code = "&HFFFF00&"  # Neon Cyan active highlight (BB=FF, GG=FF, RR=00)
    elif mode == "minimal":
        font_name = "Arial"
        font_size_def = 36
        bold = 0
        outline = 1.5
        shadow = 0
        border_style = 1
        primary_colour = white
        secondary_colour = white
        outline_colour = black
        back_colour = black
        margin_v = 100
        uppercase = False
        animate = False
        active_color_code = "&HFFFFFF&"  # No color change

    header = f"""\uFEFF[Script Info]
ScriptType: v4.00+
PlayResX: {video_w}
PlayResY: {video_h}
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.601

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,{font_name},{font_size_def},{primary_colour},{secondary_colour},{outline_colour},{back_colour},{bold},0,0,0,100,100,0,0,{border_style},{outline},{shadow},2,40,40,{margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""

    # Extract all words from the segments
    words = get_all_words(segments)
    
    # Run the smart chunking algorithm
    chunks = chunk_words(words, max_words=3, max_duration=1.5, max_gap=0.3)

    lines = []
    for chunk in chunks:
        chunk_start = chunk[0]["start"]
        chunk_end = chunk[-1]["end"]
        
        # Output one Dialogue line per active word in the chunk
        for active_idx, active_word in enumerate(chunk):
            start = fmt_ass_time(active_word["start"])
            
            # The event ends when the next word starts, or when the chunk ends if it's the last word
            if active_idx < len(chunk) - 1:
                end = fmt_ass_time(chunk[active_idx + 1]["start"])
            else:
                end = fmt_ass_time(chunk_end)
                
            # Reconstruct the line text with the active word highlighted
            formatted_words = []
            for idx, w in enumerate(chunk):
                word_text = w["word"]
                if uppercase:
                    word_text = word_text.upper()
                
                if idx == active_idx:
                    # Highlight the active word using inline primary color tag
                    formatted_words.append(f"{{\\1c{active_color_code}}}{word_text}{{\\r}}")
                else:
                    formatted_words.append(word_text)
                    
            text_line = " ".join(formatted_words)
            
            # Apply entrance animation ONLY to the first word event in the chunk (if animate is enabled)
            if animate and active_idx == 0:
                text_line = rf"{{\fad(80,0)\t(0,100,\fscx106\fscy106)\t(100,200,\fscx100\fscy100)}}{text_line}"
                
            lines.append(f"Dialogue: 0,{start},{end},Default,,0,0,0,,{text_line}")

    with open(output_path, "w", encoding="utf-8-sig") as f:
        f.write(header)
        f.write("\n".join(lines))
        f.write("\n")

    return output_path


# ── Caption Burn-In ──────────────────────────────────────────────────────────

async def burn_captions(
    input_path: Path,
    output_path: Path,
    srt_path: Path,
    use_ass: bool = False,
) -> Path:
    """
    Burn styled captions into video.
    If use_ass=True, expects srt_path to actually be an .ass file (more visual control).
    Otherwise uses SRT with force_style for basic styling.
    """
    output_path.parent.mkdir(parents=True, exist_ok=True)

    if use_ass:
        # ASS subtitles: FFmpeg uses `ass` filter directly
        sub_path_str = str(srt_path).replace("\\", "/")
        vf = f"ass={sub_path_str}"
    else:
        # SRT with inline styling
        style = (
            "FontName=Arial,FontSize=16,Bold=1,"
            "PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,"
            "Outline=2,Shadow=1,Alignment=2,MarginV=60"
        )
        sub_path_str = str(srt_path).replace("\\", "/")
        vf = f"subtitles={sub_path_str}:force_style='{style}'"

    code, _, err = await run_ffmpeg([
        "-i", str(input_path),
        "-vf", vf,
        "-c:v", "libx264",
        "-c:a", "aac",
        "-preset", "fast",
        "-crf", "23",
        str(output_path)
    ])

    if code != 0:
        raise RuntimeError(f"Caption burn failed: {err}")
    return output_path


async def extract_final_clip(
    input_path: Path,
    output_path: Path,
    start: float,
    end: float,
    srt_path: Path = None,
    mode: str = None
) -> Path:
    """
    Unified, single-pass video pipeline step:
    1. Cut segment (seek start, limit duration).
    2. Reframe (blur/fit/crop) to 9:16 vertical.
    3. Burn subtitles/captions (if srt_path provided).
    All done in a single FFmpeg command to eliminate intermediate files and multiple re-encodings.
    """
    if mode is None:
        mode = getattr(settings, "REFRAME_MODE", "blur")

    width, height = await get_video_dimensions(input_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    target_w, target_h = 1080, 1920
    input_ratio = width / height
    target_ratio = target_w / target_h

    # Case 1: Source is already vertical or square — just scale + pad
    if input_ratio <= target_ratio + 0.02:
        vf = (
            f"setsar=1,"
            f"scale={target_w}:{target_h}:force_original_aspect_ratio=decrease,"
            f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
        )

    # Case 2: Landscape + fit mode — letterbox
    elif mode == "fit":
        vf = (
            f"setsar=1,"
            f"scale={target_w}:-2:force_original_aspect_ratio=decrease,"
            f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
        )

    # Case 3: Landscape + blur mode
    elif mode == "blur":
        vf = (
            f"split[original][copy];"
            f"[copy]scale={target_w}:{target_h}:force_original_aspect_ratio=increase,"
            f"crop={target_w}:{target_h},"
            f"boxblur=20:10[bg];"
            f"[original]scale={target_w}:-2[fg];"
            f"[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1"
        )

    # Case 4: Landscape + crop mode (smart face detection)
    else:
        crop_h = height
        crop_w = int(height * 9 / 16)
        if crop_w > width:
            crop_w = width
            crop_h = int(width * 16 / 9)
        crop_x = await asyncio.to_thread(detect_best_crop_x, input_path, crop_w, width, height, start, end)
        crop_y = (height - crop_h) // 2
        vf = (
            f"setsar=1,"
            f"crop={crop_w}:{crop_h}:{crop_x}:{crop_y},"
            f"scale={target_w}:{target_h}:force_original_aspect_ratio=decrease,"
            f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
        )

    # Append subtitles if provided
    if srt_path and srt_path.exists():
        style = (
            "FontName=Arial,FontSize=14,Bold=1,"
            "PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,"
            "Outline=2,Shadow=1,Alignment=2,MarginV=30"
        )
        subtitles_filter = f"subtitles={str(srt_path).replace(chr(92), '/')}:force_style='{style}'"
        vf = vf + f",{subtitles_filter}"

    duration = end - start
    code, _, err = await run_ffmpeg([
        "-ss", str(start),
        "-i", str(input_path),
        "-t", str(duration),
        "-vf", vf,
        "-c:v", "libx264",
        "-c:a", "aac",
        "-preset", "fast",
        "-crf", "23",
        str(output_path)
    ])

    if code != 0:
        raise RuntimeError(f"FFmpeg pipeline extraction failed: {err}")
    return output_path
