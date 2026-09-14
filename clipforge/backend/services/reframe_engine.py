"""
Reframe Engine — Handles advanced spatial layouts, dynamic face tracking,
backdrop blurring, and podcast split screens for vertical video generation.
"""
import asyncio
import numpy as np
from pathlib import Path
from backend.core.config import settings
from backend.services.clip_cutter import run_ffmpeg, get_video_dimensions
from backend.models.layout import LayoutPlan, ScaleMode
from backend.services.layout_engine import LayoutEngine

class KalmanFilter2D:
    """
    Lightweight 2D Constant Velocity Kalman Filter using NumPy.
    Tracks state x = [pos_x, vel_x, pos_y, vel_y]^T.
    """
    def __init__(self, init_x: float, init_y: float, dt: float = 0.2):
        self.dt = dt
        self.x = np.array([init_x, 0.0, init_y, 0.0], dtype=np.float32)
        self.F = np.array([
            [1.0, dt,  0.0, 0.0],
            [0.0, 1.0, 0.0, 0.0],
            [0.0, 0.0, 1.0, dt ],
            [0.0, 0.0, 0.0, 1.0]
        ], dtype=np.float32)
        self.H = np.array([
            [1.0, 0.0, 0.0, 0.0],
            [0.0, 0.0, 1.0, 0.0]
        ], dtype=np.float32)
        self.P = np.eye(4, dtype=np.float32) * 10.0
        self.Q = np.array([
            [0.1, 0.0, 0.0, 0.0],
            [0.0, 1.0, 0.0, 0.0],
            [0.0, 0.0, 0.1, 0.0],
            [0.0, 0.0, 0.0, 1.0]
        ], dtype=np.float32) * 0.5
        self.R = np.eye(2, dtype=np.float32) * 25.0

    def predict(self, decay_velocity: float = 0.95):
        self.x = np.dot(self.F, self.x)
        self.x[1] *= decay_velocity
        self.x[3] *= decay_velocity
        self.P = np.dot(np.dot(self.F, self.P), self.F.T) + self.Q

    def update(self, z_x: float, z_y: float):
        z = np.array([z_x, z_y], dtype=np.float32)
        y = z - np.dot(self.H, self.x)
        S = np.dot(np.dot(self.H, self.P), self.H.T) + self.R
        K = np.dot(np.dot(self.P, self.H.T), np.linalg.inv(S))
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
    default_x = (width - crop_w) // 2
    default_y = (height - crop_h) // 2
    coords = []
    try:
        import cv2
        import mediapipe as mp
        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened():
            return [(default_x, default_y, crop_w, crop_h)], [0], 25.0, 1

        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        step = max(1, int(fps / sample_fps))
        frame_indices = list(range(0, total_frames, step))

        kf = KalmanFilter2D(default_x, default_y, dt=1.0/sample_fps)
        smooth_w, smooth_h = crop_w, crop_h

        mp_face_mesh = mp.solutions.face_mesh
        mp_face_detection = mp.solutions.face_detection
        mp_pose = mp.solutions.pose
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
                    kf.predict(decay_velocity=0.9)
                    cx, cy = kf.position
                    coords.append((int(max(0, min(width - smooth_w, cx))), int(max(0, min(height - smooth_h, cy))), smooth_w, smooth_h))
                    continue

                h_f, w_f, _ = frame.shape
                rgb_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                results_mesh = face_mesh.process(rgb_frame)
                raw_x, raw_y = None, None
                target_w, target_h = crop_w, crop_h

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
                        lip_dist = abs(face_landmarks.landmark[13].y - face_landmarks.landmark[14].y) * h_f
                        current_faces.append({"center": (cx_mesh, cy_mesh), "box": (fx_min, fy_min, fw_mesh, fh_mesh), "lip_dist": lip_dist})
                    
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
                                if len(lip_dists) > 8: lip_dists.pop(0)
                                new_tracks[matched_id] = {"center": (fc_x, fc_y), "lip_dists": lip_dists}
                            else:
                                new_tracks[next_track_id] = {"center": (fc_x, fc_y), "lip_dists": [face["lip_dist"]]}
                                next_track_id += 1
                        tracks = new_tracks
                        highest_var, speaking_track_id = -1.0, None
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
                        zoom_scale = max(0.9, min(1.0, 0.9 + (face_ratio - 0.1) * (1.0 - 0.9) / (0.3 - 0.1)))
                        target_h = int(height * zoom_scale)
                        target_w = int(target_h * 9 / 16)
                        raw_x = bx_x + bx_w / 2 - target_w / 2
                        raw_y = max(0, bx_y - bx_h * 0.3)

                if raw_x is None:
                    results_det = face_detector.process(rgb_frame)
                    if results_det.detections:
                        largest_det = max(results_det.detections, key=lambda d: d.location_data.relative_bounding_box.width * d.location_data.relative_bounding_box.height)
                        box = largest_det.location_data.relative_bounding_box
                        fx, fy, fw, fh = int(box.xmin * w_f), int(box.ymin * h_f), int(box.width * w_f), int(box.height * h_f)
                        face_ratio = fh / h_f
                        zoom_scale = max(0.9, min(1.0, 0.9 + (face_ratio - 0.1) * (1.0 - 0.9) / (0.3 - 0.1)))
                        target_h = int(height * zoom_scale)
                        target_w = int(target_h * 9 / 16)
                        raw_x = fx + fw // 2 - target_w // 2
                        raw_y = max(0, fy - int(fh * 0.3))
                
                if raw_x is None:
                    results_pose = pose_detector.process(rgb_frame)
                    if results_pose.pose_landmarks:
                        landmarks = results_pose.pose_landmarks.landmark
                        key_indices = [0, 11, 12, 23, 24]
                        xs_pose = [landmarks[i].x * w_f for i in key_indices if landmarks[i].visibility > 0.5]
                        ys_pose = [landmarks[i].y * h_f for i in key_indices if landmarks[i].visibility > 0.5]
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
                            zoom_scale = max(0.9, min(1.0, 0.9 + (bh / h_f - 0.3) * (1.0 - 0.9) / (0.8 - 0.3)))
                            target_h = int(height * zoom_scale)
                            target_w = int(target_h * 9 / 16)
                            raw_x = int((x_min + x_max) / 2) - target_w // 2
                            raw_y = max(0, int((y_min + y_max) / 2) - target_h // 2)
                
                smooth_w = int(0.1 * target_w + 0.9 * smooth_w)
                smooth_h = int(smooth_w * 16 / 9)
                kf.predict(decay_velocity=0.95)
                if raw_x is not None and raw_y is not None:
                    kf.update(raw_x, raw_y)
                
                cx, cy = kf.position
                cx_clamped = int(max(0, min(width - smooth_w, cx)))
                cy_clamped = int(max(0, min(height - smooth_h, cy)))
                coords.append((cx_clamped, cy_clamped, smooth_w, smooth_h))

        cap.release()
        
        if coords:
            final_w = int(np.median([c[2] for c in coords]))
            if final_w % 2 != 0: final_w += 1
            final_h = int(final_w * 16 / 9)
            if final_h % 2 != 0: final_h += 1
            if final_h > height:
                final_h = (height // 2) * 2
                final_w = ((int(final_h * 9 / 16)) // 2) * 2
            if final_w > width:
                final_w = (width // 2) * 2
                final_h = ((int(final_w * 16 / 9)) // 2) * 2
            
            fixed_coords, prev_x, prev_y = [], None, None
            for cx, cy, _, _ in coords:
                cx_clamped = (int(max(0, min(width - final_w, cx))) // 2) * 2
                cy_clamped = (int(max(0, min(height - final_h, cy))) // 2) * 2
                if prev_x is not None:
                    cx_clamped = int(prev_x + max(-24, min(24, cx_clamped - prev_x)))
                    cy_clamped = int(prev_y + max(-16, min(16, cy_clamped - prev_y)))
                fixed_coords.append((cx_clamped, cy_clamped, final_w, final_h))
                prev_x, prev_y = cx_clamped, cy_clamped
            
            smoothed_coords, prev_x, prev_y = [], None, None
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
        print(f"[FaceCrop] tracking error: {e}. Defaulting to center crop.")
        return [(default_x, default_y, crop_w, crop_h)], [0], 25.0, 1

def detect_best_crop_x(video_path: Path, crop_w: int, width: int, height: int, start_sec: float = None, end_sec: float = None) -> int:
    default_x = (width - crop_w) // 2
    try:
        import cv2
        import mediapipe as mp
        if not video_path.exists(): return default_x
        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened(): return default_x
        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        start_frame = int(start_sec * fps) if start_sec is not None else 0
        end_frame = min(int(end_sec * fps), int(cap.get(cv2.CAP_PROP_FRAME_COUNT))) if end_sec is not None else int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        total_frames = end_frame - start_frame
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
                if not ret or frame is None: continue
                rgb_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                results = face_detector.process(rgb_frame)
                if results.detections:
                    largest_det = max(results.detections, key=lambda d: d.location_data.relative_bounding_box.width * d.location_data.relative_bounding_box.height)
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
        print(f"[FaceCrop] Static error: {e}")
    return default_x

async def burn_hook_title(input_path: Path, output_path: Path, title: str, video_width: int = 1080, font_size: int = 55, max_chars: int = 48, y_offset: int = 36) -> Path:
    from backend.services.clip_cutter import burn_hook_title as _burn
    return await _burn(input_path, output_path, title, video_width, font_size, max_chars, y_offset)

async def reframe_to_vertical(
    input_path: Path, 
    output_path: Path, 
    mode: str = None, 
    template_path: Path = None, 
    hook_title_text: str = None,
    plan: LayoutPlan = None
) -> Path:
    """
    Renders a final video given an input and a LayoutPlan.
    For legacy callers that pass a `mode` string ("split", "blur", "fit", "face"), 
    it will synthesize the corresponding validated LayoutPlan and pipe it to LayoutEngine.
    """
    width, height = await get_video_dimensions(input_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    target_w, target_h = 1080, 1920
    cmd_file_path = None
    
    # 1. Compatibility resolution: If no explicit plan is provided, build one from legacy 'mode'
    if plan is None:
        if mode is None:
            mode = getattr(settings, "REFRAME_MODE", "blur")
        
        print(f"[Reframe] Input: {width}x{height}, generating plan for legacy mode={mode}")
        
        input_ratio = width / height
        target_ratio = target_w / target_h
        
        if input_ratio <= target_ratio + 0.02 and mode not in ("split", "blur"):
            # Already vertical-ish
            plan = LayoutEngine.create_vertical_plan(width, height, target_w, target_h)
            plan.regions[0].scale_mode = ScaleMode.CONTAIN
            
        elif mode == "split":
            # Legacy split mode assumes top/bottom podcast split of the same single input
            plan = LayoutEngine.create_split_plan("top_bottom", target_w, target_h)
            # Both regions point to the identical source 0
            plan.regions[0].source_index = 0
            plan.regions[1].source_index = 0
            
            # Left side of video goes top, right side goes bottom (typical podcast dual-cam layout)
            plan.regions[0].crop_coords = (0, 0, width // 2, height)
            plan.regions[1].crop_coords = (width // 2, 0, width // 2, height)
            plan.regions[0].scale_mode = ScaleMode.CROP
            plan.regions[1].scale_mode = ScaleMode.CROP

        elif mode == "blur":
            plan = LayoutEngine.create_blur_plan(width, height, target_w, target_h)
            
        elif mode == "fit":
            plan = LayoutEngine.create_vertical_plan(width, height, target_w, target_h)
            plan.regions[0].scale_mode = ScaleMode.CONTAIN
            
        else:
            # Face-tracking dynamic crop Mode
            plan = LayoutEngine.create_vertical_plan(width, height, target_w, target_h)
            plan.regions[0].scale_mode = ScaleMode.CONTAIN # The face crop makes it 9:16 already
            
            crop_h = (height // 2) * 2
            crop_w = (int(crop_h * 9 / 16) // 2) * 2
            if crop_w > width:
                crop_w = (width // 2) * 2
                crop_h = (int(crop_w * 16 / 9) // 2) * 2
            
            try:
                coords, frame_indices, fps, total_frames = await asyncio.to_thread(build_dynamic_crop_coords, input_path, crop_w, crop_h, width, height)
                if len(coords) >= 1 and total_frames > 0:
                    all_coords = []
                    for f in range(total_frames):
                        idx = 0
                        while idx < len(frame_indices) - 1 and frame_indices[idx + 1] <= f: idx += 1
                        if idx >= len(frame_indices) - 1 or len(coords) <= 1: all_coords.append(coords[-1])
                        else:
                            f0, f1 = frame_indices[idx], frame_indices[idx + 1]
                            c0, c1 = coords[idx], coords[idx + 1]
                            t_ratio = (f - f0) / (f1 - f0) if f1 != f0 else 0
                            cx = int(c0[0] + (c1[0] - c0[0]) * t_ratio)
                            cy = int(c0[1] + (c1[1] - c0[1]) * t_ratio)
                            cw = int(c0[2] + (c1[2] - c0[2]) * t_ratio)
                            ch = int(c0[3] + (c1[3] - c0[3]) * t_ratio)
                            all_coords.append((cx, cy, cw, ch))
                    cmd_file_path = output_path.parent / f"{output_path.stem}_crop_cmd.txt"
                    with open(cmd_file_path, "w", encoding="utf-8") as f_cmd:
                        for idx_frame, (cx, cy, cw, ch) in enumerate(all_coords):
                            t = idx_frame / fps
                            f_cmd.write(f"{t:.4f} crop x {cx};\n")
                            f_cmd.write(f"{t:.4f} crop y {cy};\n")
                            f_cmd.write(f"{t:.4f} crop w {cw};\n")
                            f_cmd.write(f"{t:.4f} crop h {ch};\n")
                    
                    init_x, init_y, init_w, init_h = all_coords[0]
                    plan.regions[0].crop_coords = (init_x, init_y, init_w, init_h)
                    plan.regions[0].dynamic_crop_file = str(cmd_file_path)
                else: 
                    raise ValueError("No coords returned from dynamic crop")
            except Exception as dyn_err:
                print(f"[Reframe] Dynamic crop failed ({dyn_err})")
                crop_x = await asyncio.to_thread(detect_best_crop_x, input_path, crop_w, width, height)
                crop_y = (height - crop_h) // 2
                crop_x = (crop_x // 2) * 2
                crop_y = (crop_y // 2) * 2
                plan.regions[0].crop_coords = (crop_x, crop_y, crop_w, crop_h)
    
    # 2. Render using the canonical LayoutEngine
    try:
        # Determine how many times we need the input
        # To avoid ffmpeg 'split' deadlocks, we supply the input multiple times
        # Background blur needs 1 if used.
        # Regions need 1 each.
        from collections import defaultdict
        source_counts = defaultdict(int)
        
        if plan.background_policy == plan.background_policy.BLUR:
            # We will use source 0 for background blur, so that's 1 usage of input_path
            source_counts[0] += 1
            
        for r in plan.regions:
            source_counts[r.source_index] += 1
            
        flat_inputs = []
        source_mapping = defaultdict(list)
        
        # We only have `input_path` (source index 0) for legacy mode
        # But for generality, we map all.
        # Assuming all region.source_index refer to `input_path` for legacy wrapper.
        # So we just flatten input_path N times.
        for _ in range(sum(source_counts.values())):
            flat_inputs.append(input_path)
            
        # Re-assign source indices in the plan so each gets a unique input index
        current_idx = 0
        if plan.background_policy == plan.background_policy.BLUR:
            # We assume bg blur implicitly uses source 0 in LayoutEngine. 
            # If LayoutEngine hardcodes [0:v], we must make sure the FIRST input is for blur.
            # So current_idx=0 is for blur, we move to 1 for regions.
            current_idx += 1
            
        for r in plan.regions:
            r.source_index = current_idx
            current_idx += 1
            
        filtergraph = LayoutEngine.build_render_graph(plan, flat_inputs)
        
        ffmpeg_cmd = []
        for inp in flat_inputs:
            ffmpeg_cmd.extend(["-i", str(inp)])
            
        # Optional: unsharp mask (for upscaled outputs to add crispness) 
        # To avoid duplicating logic inside LayoutEngine, we can append standard post-processing
        # but let's strictly append it to outv instead
        filtergraph = filtergraph.replace("[outv]", ",unsharp=5:5:0.8:3:3:0.4[outv]")
        
        ffmpeg_cmd.extend([
            "-filter_complex", filtergraph,
            "-map", "[outv]"
        ])
        
        if "[outa]" in filtergraph:
            ffmpeg_cmd.extend(["-map", "[outa]"])
        else:
            # Map primary audio natively
            ffmpeg_cmd.extend(["-map", "0:a?"])
            
        ffmpeg_cmd.extend([
            "-y",
            "-c:v", "libx264", "-c:a", "aac", 
            "-preset", "fast", "-crf", "18", 
            str(output_path)
        ])
        
        code, _, err = await run_ffmpeg(ffmpeg_cmd)
        if code != 0: 
            raise RuntimeError(f"FFmpeg reframe failed: {err}")
            
    finally:
        if cmd_file_path and cmd_file_path.exists():
            try: cmd_file_path.unlink()
            except Exception: pass

    # 3. Post-processing
    if hook_title_text:
        titled_path = output_path.with_suffix(".titled.mp4")
        try:
            await burn_hook_title(input_path=output_path, output_path=titled_path, title=hook_title_text)
            titled_path.replace(output_path)
        except Exception as ht_err:
            print(f"[HookTitle] Failed: {ht_err}")
            if titled_path.exists(): titled_path.unlink()

    return output_path
