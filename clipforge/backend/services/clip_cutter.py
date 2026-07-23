"""
Clip Cutter — FFmpeg-based video cutting and 9:16 reframing
"""
import asyncio
import subprocess
import json
from pathlib import Path
from backend.core.config import settings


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


async def cut_clip(
    input_path: Path,
    output_path: Path,
    start: float,
    end: float,
) -> Path:
    """Cut a clip from start to end seconds."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    duration = end - start

    code, _, err = await run_ffmpeg([
        "-ss", str(start),
        "-i", str(input_path),
        "-t", str(duration),
        "-c:v", "libx264",
        "-c:a", "aac",
        "-preset", "fast",
        "-crf", "23",
        str(output_path)
    ])

    if code != 0:
        raise RuntimeError(f"FFmpeg cut failed: {err}")
    return output_path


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
    Scans the video using OpenCV face detection (Haar Cascade) to find the best horizontal crop X.
    Centers the crop around the main subject (median face X coordinate).
    """
    default_x = (width - crop_w) // 2
    try:
        import cv2
        import numpy as np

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

        face_cascade = get_face_cascade()
        if face_cascade is None or face_cascade.empty():
            cap.release()
            return default_x

        # Sample 1 frame per second (limit to max 30 frames to keep it fast)
        sample_interval = max(1, int(fps))
        frame_indices = list(range(start_frame, start_frame + total_frames, sample_interval))
        if len(frame_indices) > 30:
            step = len(frame_indices) / 30
            frame_indices = [frame_indices[int(i * step)] for i in range(30)]

        face_x_coords = []

        for idx in frame_indices:
            cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
            ret, frame = cap.read()
            if not ret or frame is None:
                continue
            
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            # minSize is 5% of height to filter out tiny false positives
            min_size = int(height * 0.05)
            faces = face_cascade.detectMultiScale(
                gray, 
                scaleFactor=1.3, 
                minNeighbors=5, 
                minSize=(min_size, min_size)
            )
            
            if len(faces) > 0:
                # Pick the largest face (main speaker/subject)
                largest_face = max(faces, key=lambda f: f[2] * f[3])
                x, y, w, h = largest_face
                face_center_x = x + w // 2
                face_x_coords.append(face_center_x)

        cap.release()

        if face_x_coords:
            median_face_x = int(np.median(face_x_coords))
            crop_x = median_face_x - crop_w // 2
            return max(0, min(width - crop_w, crop_x))
    except Exception as e:
        print(f"[FaceCrop] Error during face detection: {e}. Defaulting to center crop.")
    
    return default_x


async def reframe_to_vertical(input_path: Path, output_path: Path, mode: str = None) -> Path:
    """
    Convert video to vertical 9:16 format (1080x1920) for Shorts/Reels/TikTok.

    Modes:
      "crop" -> center-crop landscape to fill 9:16 (no black bars, crops left/right)
      "fit"  -> scale to fit inside 9:16, pad with black bars (full frame visible)
      "blur" -> scale/crop background, blur it, overlay centered uncropped landscape video

    If source is already vertical (aspect <= 9:16), always skips crop and just scales.
    """
    if mode is None:
        mode = getattr(settings, "REFRAME_MODE", "blur")

    width, height = await get_video_dimensions(input_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    target_w, target_h = 1080, 1920
    input_ratio = width / height          # e.g. 1.78 for 16:9 landscape, 0.5625 for 9:16 vertical
    target_ratio = target_w / target_h   # 0.5625

    print(f"[Reframe] Input: {width}x{height} (ratio={input_ratio:.3f}), mode={mode}")

    # Case 1: Source is already vertical or square — just scale + pad, NO crop, NO zoom
    if input_ratio <= target_ratio + 0.02:
        print(f"[Reframe] Source is already vertical — scaling without crop")
        vf = (
            f"setsar=1,"
            f"scale={target_w}:{target_h}:force_original_aspect_ratio=decrease,"
            f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
        )

    # Case 2: Landscape + fit mode — letterbox (full frame, black bars on top/bottom)
    elif mode == "fit":
        print(f"[Reframe] Landscape + fit mode — letterboxing full frame to 9:16")
        vf = (
            f"setsar=1,"
            f"scale={target_w}:-2:force_original_aspect_ratio=decrease,"
            f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
        )

    # Case 3: Landscape + blur mode — glassmorphic duplicate stack
    elif mode == "blur":
        print(f"[Reframe] Landscape + blur mode — creating blurred stack background")
        vf = (
            f"split[original][copy];"
            f"[copy]scale={target_w}:{target_h}:force_original_aspect_ratio=increase,"
            f"crop={target_w}:{target_h},"
            f"boxblur=20:10[bg];"
            f"[original]scale={target_w}:-2[fg];"
            f"[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1"
        )

    # Case 4: Landscape + crop mode (default) — smart-crop 9:16 strip, fills frame
    else:
        crop_h = height
        crop_w = int(height * 9 / 16)
        if crop_w > width:
            crop_w = width
            crop_h = int(width * 16 / 9)
        crop_x = await asyncio.to_thread(detect_best_crop_x, input_path, crop_w, width, height)
        crop_y = (height - crop_h) // 2
        print(f"[Reframe] Landscape + crop mode — smart crop {crop_w}x{crop_h} at ({crop_x},{crop_y})")
        vf = (
            f"setsar=1,"
            f"crop={crop_w}:{crop_h}:{crop_x}:{crop_y},"
            f"scale={target_w}:{target_h}:force_original_aspect_ratio=decrease,"
            f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
        )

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
        raise RuntimeError(f"FFmpeg reframe failed: {err}")
    return output_path


async def extract_thumbnail(video_path: Path, output_path: Path, time: float = 1.0) -> Path:
    """Extract a thumbnail image from video at given time."""
    output_path.parent.mkdir(parents=True, exist_ok=True)

    code, _, err = await run_ffmpeg([
        "-ss", str(time),
        "-i", str(video_path),
        "-vframes", "1",
        "-q:v", "2",
        str(output_path)
    ])
    if code != 0:
        raise RuntimeError(f"Thumbnail extraction failed: {err}")
    return output_path


async def burn_captions(
    input_path: Path,
    output_path: Path,
    srt_path: Path,
) -> Path:
    """Burn styled SRT captions into video."""
    output_path.parent.mkdir(parents=True, exist_ok=True)

    # Style: white bold text, black outline, centered, positioned cleanly at the bottom
    # Note: ffmpeg's subtitles filter for SRT defaults to PlayResY=288.
    # Therefore, MarginV=30 is ~10% up from the bottom, and FontSize=14 is perfectly proportioned.
    style = (
        "FontName=Arial,FontSize=14,Bold=1,"
        "PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,"
        "Outline=2,Shadow=1,Alignment=2,MarginV=30"
    )

    vf = f"subtitles={str(srt_path).replace(chr(92), '/')}:force_style='{style}'"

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
            f.write(f"{fmt_time(seg['start'])} --> {fmt_time(seg['end'])}\n")
            # Split long lines
            text = seg["text"].strip()
            words = text.split()
            if len(words) > 8:
                mid = len(words) // 2
                text = " ".join(words[:mid]) + "\n" + " ".join(words[mid:])
            f.write(f"{text}\n\n")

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
