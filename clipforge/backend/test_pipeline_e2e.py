import asyncio
import sys
from pathlib import Path

# Add app folder to path
sys.path.append(str(Path(__file__).parent.parent))

from backend.services.clip_cutter import generate_ass, reframe_to_vertical

async def test_style(style_name: str):
    print(f"\n==================================================")
    print(f"Testing subtitle burning for style: {style_name}")
    print(f"==================================================")

    # 1. Mock transcription segment data
    mock_segments = [
        {
            "start": 0.0,
            "end": 2.5,
            "text": "Wait, this is a test segment.",
            "words": [
                {"word": "Wait,", "start": 0.0, "end": 0.5},
                {"word": "this", "start": 0.6, "end": 1.0},
                {"word": "is", "start": 1.0, "end": 1.2},
                {"word": "a", "start": 1.2, "end": 1.4},
                {"word": "test", "start": 1.4, "end": 1.8},
                {"word": "segment.", "start": 1.8, "end": 2.5}
            ]
        },
        {
            "start": 2.5,
            "end": 5.0,
            "text": "We are testing word level highlights.",
            "words": [
                {"word": "We", "start": 2.5, "end": 2.8},
                {"word": "are", "start": 2.8, "end": 3.1},
                {"word": "testing", "start": 3.1, "end": 3.6},
                {"word": "word", "start": 3.6, "end": 4.0},
                {"word": "level", "start": 4.0, "end": 4.4},
                {"word": "highlights.", "start": 4.4, "end": 5.0}
            ]
        }
    ]

    # 2. Output paths
    output_dir = Path("/app/outputs")
    output_dir.mkdir(parents=True, exist_ok=True)

    ass_path = output_dir / f"test_{style_name}.ass"
    video_output = output_dir / f"e2e_test_{style_name}.mp4"
    video_input = Path("/app/uploads/dummy_landscape.mp4")

    # Ensure input video exists
    if not video_input.exists():
        print(f"Error: Input video '{video_input}' does not exist inside container!")
        return

    # 3. Generate ASS subtitle file
    print("Generating ASS file...")
    generate_ass(mock_segments, ass_path, style_mode=style_name)
    print(f"ASS file saved: {ass_path}")

    # 4. Run reframer with subtitles burned in
    print("Running FFmpeg reframing and subtitle burning...")
    try:
        await reframe_to_vertical(
            input_path=video_input,
            output_path=video_output,
            mode="blur",
            srt_path=ass_path,
            use_ass=True,
            hook_title_text=f"{style_name.upper()} Subtitles"
        )
        print(f"Success! Output video saved: {video_output}")
    except Exception as e:
        print(f"Failed to render video for style {style_name}: {e}")

async def main():
    styles = ["modern_pop", "hormozi", "tiktok"]
    for s in styles:
        await test_style(s)

if __name__ == "__main__":
    asyncio.run(main())
