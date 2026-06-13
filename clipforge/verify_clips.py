import subprocess
import json
import re
from pathlib import Path

def extract_x264_settings(clip_path: Path) -> tuple[str | None, str | None]:
    """Scan the file binary for the x264 configuration string containing crf and preset."""
    crf = None
    preset = None
    try:
        with open(clip_path, "rb") as f:
            # Read first 2MB which usually contains metadata and headers
            data = f.read(2 * 1024 * 1024)
            
            # Find the x264 configuration options in the stream
            match = re.search(b"options:\\s+([^\x00\x01]+)", data)
            if match:
                options_str = match.group(1).decode("utf-8", errors="ignore")
                
                # Extract crf
                crf_match = re.search(r"\bcrf=([\d\.]+)", options_str)
                if crf_match:
                    crf = crf_match.group(1)
                    
                # Extract preset
                preset_match = re.search(r"\bpreset=(\w+)", options_str)
                if preset_match:
                    preset = preset_match.group(1)
    except Exception as e:
        print(f"[Warning] Failed to scan binary for x264 settings: {e}")
    return crf, preset

def analyze_clip(clip_path: Path):
    """Run ffprobe to extract resolution and bitrate, and scan headers for encoding options."""
    cmd = [
        "ffprobe", "-v", "quiet",
        "-print_format", "json",
        "-show_streams",
        str(clip_path)
    ]
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"ffprobe failed: {result.stderr}")

    data = json.loads(result.stdout)
    for stream in data.get("streams", []):
        if stream.get("codec_type") == "video":
            width = stream.get("width")
            height = stream.get("height")
            bitrate = stream.get("bit_rate")
            codec = stream.get("codec_name")
            
            # Extract encoding settings (CRF / Preset) directly from stream header
            crf, preset = extract_x264_settings(clip_path)
            
            metrics = []
            if crf:
                metrics.append(f"crf={crf}")
            if preset:
                metrics.append(f"preset={preset}")
            metrics_str = f" ({', '.join(metrics)})" if metrics else ""

            # Standard stats logger
            bitrate_display = f"{int(bitrate)/1000000:.2f} Mbps" if bitrate else "unknown"
            print(f"[Check] {clip_path.relative_to(clip_path.parents[2])}: {width}x{height}, codec={codec}, bitrate={bitrate_display}{metrics_str}")
            
            # Regression checks
            if width < 1080 or height < 1920:
                print(f"  [WARNING] Resolution {width}x{height} is below the target 1080x1920.")
            if bitrate and int(bitrate) < 2000000:  # ~2 Mbps threshold
                print(f"  [WARNING] Bitrate ({bitrate_display}) is too low — output may look blurry.")
            if crf and float(crf) > 20.0:
                print(f"  [WARNING] High CRF value ({crf}) detected — video may contain compression artifacts.")
                
            return width, height, bitrate, codec, crf, preset
    return None

def verify_all_clips(output_dir: Path):
    """Scan all generated clips in the output directory."""
    print(f"Scanning for clips in: {output_dir.resolve()}...\n")
    clips_found = list(output_dir.rglob("final.mp4"))
    if not clips_found:
        print("No final.mp4 clips found. Verify your output directory path.")
        return
        
    for clip in clips_found:
        try:
            analyze_clip(clip)
        except Exception as e:
            print(f"[Error] Could not analyze {clip}: {e}")

if __name__ == "__main__":
    # Scans the outputs directory under the project root
    project_root = Path(__file__).resolve().parent
    verify_all_clips(project_root / "outputs")
