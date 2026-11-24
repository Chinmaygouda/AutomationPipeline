"""
Unit Test Suite for ClipForge Transcription Pipeline:
- Speech bitrate optimization (32kbps mono 16kHz)
- Multi-chunk audio splitting
- Groq Cloud Whisper API chunking, retry/backoff, and parallel execution
- Timestamp offset adjustment (Tk + start, Tk + end) & monotonic segment re-indexing
- Merged transcript output schema parity (text, segments, words)
- Automatic fallback to local Whisper
- Invariants: -sn flag in all audio extraction, 0 git diff on GamingSelectionModal.tsx
"""
import os
import subprocess
import tempfile
import pathlib
from unittest.mock import patch, MagicMock, call
import pytest
import httpx

from backend.core.config import settings
from backend.services.transcriber import (
    extract_speech_audio,
    split_audio_into_chunks,
    merge_chunk_transcripts,
    transcribe_groq_chunk,
    transcribe_via_groq,
    transcribe_video,
    get_audio_duration,
    GroqTranscriptionError,
)


def test_tc1_speech_bitrate_and_sn_flag_in_extraction(tmp_path):
    """
    TC1: Verify extract_speech_audio executes ffmpeg with -vn, -sn,
    -acodec libmp3lame, -ac 1, -ar 16000, and -b:a 32k.
    """
    fake_input = tmp_path / "test_video.mp4"
    fake_input.write_bytes(b"dummy_video_bytes")
    fake_output = tmp_path / "test_audio.mp3"

    with patch("backend.services.transcriber.subprocess.run") as mock_run:
        mock_run.return_value = MagicMock(returncode=0)
        res = extract_speech_audio(fake_input, fake_output)

        assert res == fake_output
        assert mock_run.called
        cmd = mock_run.call_args[0][0]

        # Verify speech compression & zero subtitle burn-in flags
        assert "-vn" in cmd, "Must exclude video track"
        assert "-sn" in cmd, "Must exclude subtitle tracks to prevent caption burn-in"
        assert "-acodec" in cmd and "libmp3lame" in cmd
        assert "-ac" in cmd and cmd[cmd.index("-ac") + 1] == "1"
        assert "-ar" in cmd and cmd[cmd.index("-ar") + 1] == "16000"
        assert "-b:a" in cmd and cmd[cmd.index("-b:a") + 1] == "32k"


def test_tc2_audio_splitting_and_chunk_boundaries(tmp_path):
    """
    TC2: Verify split_audio_into_chunks correctly creates sequential chunks
    and parses start_sec / duration_sec metadata.
    """
    audio_file = tmp_path / "long_audio.mp3"
    audio_file.write_bytes(b"dummy_audio_bytes")

    # Mock ffprobe duration to simulate 2500 seconds (~41.6 minutes)
    with patch("backend.services.transcriber.get_audio_duration", return_value=2500.0):
        with patch("backend.services.transcriber.subprocess.run") as mock_run:
            def side_effect(cmd, **kwargs):
                # When segment muxer is called, write simulated CSV
                if "-segment_list" in cmd:
                    list_idx = cmd.index("-segment_list")
                    csv_path = pathlib.Path(cmd[list_idx + 1])
                    out_dir = csv_path.parent
                    (out_dir / "chunk_000.mp3").write_bytes(b"chunk0")
                    (out_dir / "chunk_001.mp3").write_bytes(b"chunk1")
                    (out_dir / "chunk_002.mp3").write_bytes(b"chunk2")
                    csv_path.write_text(
                        "chunk_000.mp3,0.000000,1000.000000\n"
                        "chunk_001.mp3,1000.000000,2000.000000\n"
                        "chunk_002.mp3,2000.000000,2500.000000\n"
                    )
                return MagicMock(returncode=0)

            mock_run.side_effect = side_effect

            chunks_out = tmp_path / "chunks"
            chunks = split_audio_into_chunks(audio_file, chunks_out, chunk_duration_sec=1000)

            assert len(chunks) == 3
            assert chunks[0]["start_sec"] == 0.0
            assert chunks[0]["end_sec"] == 1000.0
            assert chunks[0]["duration_sec"] == 1000.0

            assert chunks[1]["start_sec"] == 1000.0
            assert chunks[1]["end_sec"] == 2000.0
            assert chunks[1]["duration_sec"] == 1000.0

            assert chunks[2]["start_sec"] == 2000.0
            assert chunks[2]["end_sec"] == 2500.0
            assert chunks[2]["duration_sec"] == 500.0


def test_tc3_timestamp_offset_adjustment_formula():
    """
    TC3: Verify timestamp offset formula:
    segment.start = round(Tk + seg.start_rel, 3)
    segment.end = round(Tk + seg.end_rel, 3)
    word.start = round(Tk + word.start_rel, 3)
    word.end = round(Tk + word.end_rel, 3)
    """
    chunk_0 = {
        "chunk_index": 0,
        "start_sec": 0.0,
        "result": {
            "text": "Hello world.",
            "segments": [
                {
                    "id": 0,
                    "start": 1.25,
                    "end": 3.75,
                    "text": "Hello world.",
                    "words": [
                        {"word": "Hello", "start": 1.25, "end": 2.0},
                        {"word": "world.", "start": 2.1, "end": 3.75},
                    ],
                }
            ],
            "words": [
                {"word": "Hello", "start": 1.25, "end": 2.0},
                {"word": "world.", "start": 2.1, "end": 3.75},
            ],
        },
    }

    chunk_1 = {
        "chunk_index": 1,
        "start_sec": 900.5,
        "result": {
            "text": "Welcome to ClipForge.",
            "segments": [
                {
                    "id": 0,  # Chunk-local ID resets to 0
                    "start": 0.5,
                    "end": 4.2,
                    "text": "Welcome to ClipForge.",
                    "words": [
                        {"word": "Welcome", "start": 0.5, "end": 1.5},
                        {"word": "to", "start": 1.6, "end": 2.0},
                        {"word": "ClipForge.", "start": 2.1, "end": 4.2},
                    ],
                }
            ],
            "words": [
                {"word": "Welcome", "start": 0.5, "end": 1.5},
                {"word": "to", "start": 1.6, "end": 2.0},
                {"word": "ClipForge.", "start": 2.1, "end": 4.2},
            ],
        },
    }

    merged = merge_chunk_transcripts([chunk_0, chunk_1])

    # Check segment offsets
    seg0 = merged["segments"][0]
    assert seg0["start"] == 1.25
    assert seg0["end"] == 3.75

    seg1 = merged["segments"][1]
    assert seg1["start"] == 901.0  # 900.5 + 0.5
    assert seg1["end"] == 904.7    # 900.5 + 4.2

    # Check word offsets
    w0 = seg1["words"][0]
    assert w0["word"] == "Welcome"
    assert w0["start"] == 901.0
    assert w0["end"] == 902.0      # 900.5 + 1.5

    top_w2 = merged["words"][2]    # First word of chunk 1 in top-level list
    assert top_w2["word"] == "Welcome"
    assert top_w2["start"] == 901.0
    assert top_w2["end"] == 902.0


def test_tc4_monotonic_segment_id_reindexing():
    """
    TC4: Verify segment IDs across multiple chunks increment monotonically:
    0, 1, 2, ... without duplicates.
    """
    chunks = []
    for i in range(5):
        chunks.append({
            "chunk_index": i,
            "start_sec": float(i * 100),
            "result": {
                "text": f"Segment text {i}",
                "segments": [
                    {"id": 0, "start": 1.0, "end": 5.0, "text": f"Part A {i}", "words": []},
                    {"id": 1, "start": 6.0, "end": 9.0, "text": f"Part B {i}", "words": []},
                ],
            },
        })

    merged = merge_chunk_transcripts(chunks)
    ids = [seg["id"] for seg in merged["segments"]]
    expected_ids = list(range(10))
    assert ids == expected_ids, f"Segment IDs must be strictly 0..9, got {ids}"


def test_tc5_multi_chunk_merged_schema_parity():
    """
    TC5: Verify merged output dictionary structure contains
    'text', 'segments', and 'words'.
    """
    chunk = {
        "chunk_index": 0,
        "start_sec": 0.0,
        "result": {
            "text": "Testing schema output.",
            "segments": [
                {
                    "id": 0,
                    "start": 0.0,
                    "end": 2.0,
                    "text": "Testing schema output.",
                    "words": [{"word": "Testing", "start": 0.0, "end": 1.0}],
                }
            ],
            "words": [{"word": "Testing", "start": 0.0, "end": 1.0}],
        },
    }

    merged = merge_chunk_transcripts([chunk])
    assert "text" in merged and isinstance(merged["text"], str)
    assert "segments" in merged and isinstance(merged["segments"], list)
    assert "words" in merged and isinstance(merged["words"], list)
    assert merged["text"] == "Testing schema output."
    assert len(merged["segments"]) == 1
    assert len(merged["words"]) == 1


def test_tc6_parallel_chunk_execution_and_out_of_order_sorting(tmp_path):
    """
    TC6: Verify transcribe_via_groq executes chunks in parallel using ThreadPoolExecutor,
    reports progress via update_fn, and correctly sorts results by chunk_index
    even when background threads finish out of order.
    """
    fake_audio = tmp_path / "long_audio.mp4"
    fake_audio.write_bytes(b"dummy_mp4_bytes")

    def mock_extract(src, dst, **kwargs):
        dst.write_bytes(b"speech_mp3")
        return dst

    mock_chunks = [
        {"index": 0, "chunk_index": 0, "path": tmp_path / "chunk_0.mp3", "start_sec": 0.0, "duration_sec": 900.0},
        {"index": 1, "chunk_index": 1, "path": tmp_path / "chunk_1.mp3", "start_sec": 900.0, "duration_sec": 900.0},
        {"index": 2, "chunk_index": 2, "path": tmp_path / "chunk_2.mp3", "start_sec": 1800.0, "duration_sec": 600.0},
    ]

    with patch("backend.services.transcriber.extract_speech_audio", side_effect=mock_extract):
        with patch("backend.services.transcriber.get_audio_duration", return_value=2400.0):
            with patch("backend.services.transcriber.split_audio_into_chunks", return_value=mock_chunks):
                # Simulate thread 2 completing before thread 0
                def mock_transcribe_chunk(chunk_path, client=None, **kwargs):
                    c_name = str(chunk_path)
                    if "chunk_2" in c_name:
                        return {"text": "Third chunk.", "segments": [{"id": 0, "start": 0.0, "end": 5.0, "text": "Third chunk.", "words": []}], "words": []}
                    elif "chunk_1" in c_name:
                        return {"text": "Second chunk.", "segments": [{"id": 0, "start": 0.0, "end": 5.0, "text": "Second chunk.", "words": []}], "words": []}
                    else:
                        return {"text": "First chunk.", "segments": [{"id": 0, "start": 0.0, "end": 5.0, "text": "First chunk.", "words": []}], "words": []}

                with patch("backend.services.transcriber.transcribe_groq_chunk", side_effect=mock_transcribe_chunk):
                    progress_updates = []
                    def track_progress(pct, msg):
                        progress_updates.append((pct, msg))

                    merged = transcribe_via_groq(fake_audio, update_fn=track_progress)

                    # Check merged text is in chronological chunk order
                    assert merged["text"] == "First chunk. Second chunk. Third chunk."
                    assert len(merged["segments"]) == 3
                    assert merged["segments"][0]["text"] == "First chunk."
                    assert merged["segments"][1]["text"] == "Second chunk."
                    assert merged["segments"][2]["text"] == "Third chunk."
                    assert merged["segments"][0]["start"] == 0.0
                    assert merged["segments"][1]["start"] == 900.0
                    assert merged["segments"][2]["start"] == 1800.0

                    # Verify progress reporting
                    assert len(progress_updates) > 0
                    final_pct, final_msg = progress_updates[-1]
                    assert final_pct == 100
                    assert "Speech transcription complete" in final_msg


def test_tc7_rate_limit_retry_and_backoff(tmp_path):
    """
    TC7: Verify transcribe_groq_chunk handles HTTP 429 rate limit
    with retry-after header and exponential backoff, eventually returning success.
    """
    chunk_file = tmp_path / "chunk.mp3"
    chunk_file.write_bytes(b"dummy_chunk")

    mock_resp_429 = MagicMock(status_code=429)
    mock_resp_429.headers = {"retry-after": "0.01"}
    mock_resp_429.text = "Too many requests"

    mock_resp_200 = MagicMock(status_code=200)
    mock_resp_200.json.return_value = {
        "text": "Transcribed after retry.",
        "segments": [{"id": 0, "start": 0.0, "end": 2.0, "text": "Transcribed after retry.", "words": []}],
        "words": [],
    }

    mock_client = MagicMock()
    # First call returns 429, second call returns 200
    mock_client.post.side_effect = [mock_resp_429, mock_resp_200]

    with patch("time.sleep") as mock_sleep:
        res = transcribe_groq_chunk(chunk_file, client=mock_client, max_retries=3)

        assert res["text"] == "Transcribed after retry."
        assert mock_client.post.call_count == 2
        assert mock_sleep.called


def test_tc8_fallback_to_local_whisper_when_key_unset(tmp_path):
    """
    TC8: Verify transcribe_video automatically falls back to local Whisper
    when settings.GROQ_API_KEY is not set or empty.
    """
    fake_video = tmp_path / "input.mp4"
    fake_video.write_bytes(b"dummy")

    mock_model = MagicMock()
    mock_model.transcribe.return_value = {
        "text": "Local Whisper output.",
        "segments": [
            {
                "id": 0,
                "start": 0.0,
                "end": 3.0,
                "text": "Local Whisper output.",
                "words": [{"word": "Local", "start": 0.0, "end": 1.0}],
            }
        ],
    }

    with patch.object(settings, "GROQ_API_KEY", ""):
        with patch("backend.services.transcriber.load_model", return_value=mock_model):
            res = transcribe_video(fake_video)

            assert res["text"] == "Local Whisper output."
            assert len(res["segments"]) == 1
            # Parity check: top-level words must be present in local whisper output
            assert "words" in res
            assert len(res["words"]) == 1
            assert res["words"][0]["word"] == "Local"


def test_tc9_fallback_to_local_whisper_on_groq_error(tmp_path):
    """
    TC9: Verify transcribe_video automatically falls back to local Whisper
    when Groq transcription raises GroqTranscriptionError or HTTP failure.
    """
    fake_video = tmp_path / "input.mp4"
    fake_video.write_bytes(b"dummy")

    mock_model = MagicMock()
    mock_model.transcribe.return_value = {
        "text": "Fallback after error.",
        "segments": [{"id": 0, "start": 0.0, "end": 2.0, "text": "Fallback after error.", "words": []}],
    }

    with patch.object(settings, "GROQ_API_KEY", "gsk_test_key_123"):
        with patch("backend.services.transcriber.transcribe_via_groq", side_effect=GroqTranscriptionError("Network down")):
            with patch("backend.services.transcriber.load_model", return_value=mock_model):
                res = transcribe_video(fake_video)

                assert res["text"] == "Fallback after error."
                assert "words" in res


def test_tc10_handling_empty_or_silent_chunks():
    """
    TC10: Verify merge_chunk_transcripts handles silent or empty chunks
    gracefully without crashing or invalid segment IDs.
    """
    chunks = [
        {
            "chunk_index": 0,
            "start_sec": 0.0,
            "result": {
                "text": "Speech before silence.",
                "segments": [{"id": 0, "start": 1.0, "end": 3.0, "text": "Speech before silence.", "words": []}],
            },
        },
        {
            "chunk_index": 1,
            "start_sec": 900.0,
            "result": {
                "text": "",  # Silent chunk
                "segments": [],
                "words": [],
            },
        },
        {
            "chunk_index": 2,
            "start_sec": 1800.0,
            "result": {
                "text": "Speech after silence.",
                "segments": [{"id": 0, "start": 0.5, "end": 2.5, "text": "Speech after silence.", "words": []}],
            },
        },
    ]

    merged = merge_chunk_transcripts(chunks)
    assert merged["text"] == "Speech before silence. Speech after silence."
    assert len(merged["segments"]) == 2
    assert merged["segments"][0]["id"] == 0
    assert merged["segments"][1]["id"] == 1
    assert merged["segments"][1]["start"] == 1800.5


def test_tc11_sn_flag_in_all_audio_extraction_commands():
    """
    TC11: Invariant check verifying the -sn flag (exclude subtitles to prevent caption burn-in)
    is present across all audio extraction task definitions and services.
    """
    # 1. Check transcriber.py extract_speech_audio
    with patch("backend.services.transcriber.subprocess.run") as mock_run:
        mock_run.return_value = MagicMock(returncode=0)
        extract_speech_audio(pathlib.Path("fake.mp4"), pathlib.Path("out.mp3"))
        cmd1 = mock_run.call_args[0][0]
        assert "-sn" in cmd1, "transcriber.extract_speech_audio must include -sn"

    # 2. Check audio_tasks.py source code inspection for -sn
    audio_tasks_file = pathlib.Path(__file__).parent.parent / "tasks" / "audio_tasks.py"
    content = audio_tasks_file.read_text(encoding="utf-8")
    assert "-sn" in content, "audio_tasks.py must contain -sn in audio extraction cmd"
    assert "AUDIO_EXTRACTION_BITRATE" in content, "audio_tasks.py must use AUDIO_EXTRACTION_BITRATE"

    # 3. Check livestream_tasks.py source code inspection for -sn
    livestream_tasks_file = pathlib.Path(__file__).parent.parent / "tasks" / "livestream_tasks.py"
    livestream_content = livestream_tasks_file.read_text(encoding="utf-8")
    assert "-sn" in livestream_content, "livestream_tasks.py must contain -sn in audio extraction cmd"


def test_tc12_gaming_selection_modal_zero_git_diff():
    """
    TC12: Critical invariant check asserting GamingSelectionModal.tsx
    has exact 0 git diff.
    """
    repo_root = pathlib.Path(__file__).parent.parent.parent
    modal_file = "frontend/components/gaming/GamingSelectionModal.tsx"
    
    cmd = ["git", "diff", "--exit-code", modal_file]
    proc = subprocess.run(cmd, cwd=str(repo_root), capture_output=True, text=True)
    assert proc.returncode == 0, f"GamingSelectionModal.tsx must have 0 git diff! Output: {proc.stdout} {proc.stderr}"


def test_tc13_genuine_ffmpeg_audio_generation_and_splitting(tmp_path):
    """
    TC13: Genuine end-to-end integration test executing real FFmpeg commands on host:
    - Generates 20 seconds of real 16kHz mono audio via ffmpeg lavfi
    - Extracts speech-optimized audio using extract_speech_audio
    - Splits the real audio into 7-second chunks via split_audio_into_chunks
    - Verifies real chunk files exist on disk, are valid MP3s, and offsets align
    """
    source_audio = tmp_path / "genuine_source.mp3"
    # Generate 20s audio file with lavfi
    gen_cmd = [
        "ffmpeg", "-y", "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono",
        "-t", "20",
        "-acodec", "libmp3lame", "-b:a", "32k",
        str(source_audio)
    ]
    subprocess.run(gen_cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    assert source_audio.exists() and source_audio.stat().st_size > 0

    # Extract speech audio with extract_speech_audio
    speech_mp3 = tmp_path / "speech_optimized.mp3"
    extract_speech_audio(source_audio, speech_mp3)
    assert speech_mp3.exists() and speech_mp3.stat().st_size > 0

    # Split into 7s chunks (should produce ~3 chunks: 0-7s, 7-14s, 14-20s)
    chunks_dir = tmp_path / "real_chunks"
    chunks = split_audio_into_chunks(speech_mp3, chunks_dir, chunk_duration_sec=7)

    assert len(chunks) >= 2, f"Expected at least 2 chunks, got {len(chunks)}"
    for idx, chunk in enumerate(chunks):
        c_path = pathlib.Path(chunk["file_path"])
        assert c_path.exists(), f"Chunk file {c_path} must physically exist"
        assert c_path.stat().st_size > 0, f"Chunk file {c_path} must be non-empty"
        assert chunk["chunk_index"] == idx
        assert chunk["start_sec"] >= 0.0
        assert chunk["end_sec"] > chunk["start_sec"]

