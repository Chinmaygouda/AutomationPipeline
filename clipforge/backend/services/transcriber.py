import subprocess
import tempfile
import httpx
import os
import time
import random
import shutil
import threading
import logging
import concurrent.futures
from pathlib import Path
from backend.core.config import settings

logger = logging.getLogger(__name__)

_model = None


class GroqTranscriptionError(Exception):
    """Raised when Groq transcription fails or retry attempts are exhausted."""
    pass


def load_model():
    """Load Whisper model once (cached in memory)."""
    global _model
    if _model is None:
        import whisper
        import torch
        device = "cuda" if torch.cuda.is_available() else "cpu"
        print(f"[Whisper] Loading local '{settings.WHISPER_MODEL}' model on {device}...")
        _model = whisper.load_model(settings.WHISPER_MODEL, device=device)
        print("[Whisper] Local model loaded.")
    return _model


def get_audio_duration(file_path: Path) -> float:
    """Obtains accurate media duration in seconds via ffprobe."""
    try:
        cmd = [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            str(file_path)
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=15)
        if res.returncode == 0 and res.stdout.strip():
            return max(0.0, float(res.stdout.strip()))
    except Exception as e:
        logger.debug(f"[Transcriber] ffprobe duration check failed for {file_path}: {e}")
    return 0.0


def extract_speech_audio(video_path: Path, output_mp3_path: Path, bitrate: str = None) -> Path:
    """
    Extracts mono 16kHz speech-optimized MP3 with -sn flag (no subtitle burn-in).
    """
    bitrate = bitrate or getattr(settings, "AUDIO_EXTRACTION_BITRATE", "32k")
    cmd = [
        "ffmpeg", "-y", "-i", str(video_path),
        "-vn", "-sn",
        "-acodec", "libmp3lame",
        "-ac", "1",
        "-ar", "16000",
        "-b:a", str(bitrate),
        str(output_mp3_path)
    ]
    subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
    return output_mp3_path


def split_audio_into_chunks(audio_path: Path, output_dir: Path, chunk_duration_sec: int = None) -> list[dict]:
    """
    Splits audio into sequential chunks using FFmpeg segment muxer or sequential seek/trim.
    Returns list of dicts:
        [{
            "index": int,
            "chunk_index": int,
            "file_path": Path,
            "path": Path,
            "start_time": float,
            "start_sec": float,
            "end_time": float,
            "end_sec": float,
            "duration": float,
            "duration_sec": float
        }, ...]
    """
    audio_path = Path(audio_path)
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    chunk_duration_sec = chunk_duration_sec or int(getattr(settings, "AUDIO_CHUNK_DURATION_SEC", 1000))

    total_duration = get_audio_duration(audio_path)
    if 0 < total_duration <= chunk_duration_sec:
        return [{
            "index": 0,
            "chunk_index": 0,
            "file_path": audio_path,
            "path": audio_path,
            "start_time": 0.0,
            "start_sec": 0.0,
            "end_time": total_duration,
            "end_sec": total_duration,
            "duration": total_duration,
            "duration_sec": total_duration,
        }]

    list_csv = output_dir / "chunks.csv"
    chunk_pattern = output_dir / "chunk_%03d.mp3"
    cmd = [
        "ffmpeg", "-y", "-i", str(audio_path),
        "-vn", "-sn",
        "-f", "segment",
        "-segment_time", str(chunk_duration_sec),
        "-segment_list", str(list_csv),
        "-segment_list_type", "csv",
        "-c", "copy",
        str(chunk_pattern)
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)

    chunks = []
    if proc.returncode == 0 and list_csv.exists():
        with open(list_csv, "r", encoding="utf-8") as f:
            for line in f:
                parts = line.strip().split(",")
                if len(parts) >= 3:
                    c_name = parts[0].strip()
                    chunk_file = output_dir / c_name
                    if chunk_file.exists():
                        s_time = float(parts[1].strip())
                        e_time = float(parts[2].strip())
                        dur = e_time - s_time
                        if dur < 0.5 and len(chunks) > 0:
                            continue
                        idx = len(chunks)
                        chunks.append({
                            "index": idx,
                            "chunk_index": idx,
                            "file_path": chunk_file,
                            "path": chunk_file,
                            "start_time": s_time,
                            "start_sec": s_time,
                            "end_time": e_time,
                            "end_sec": e_time,
                            "duration": dur,
                            "duration_sec": dur,
                        })

    if not chunks:
        # Fallback to sequential seek/trim
        if total_duration <= 0:
            total_duration = get_audio_duration(audio_path)
        calc_chunks = max(1, int(total_duration // chunk_duration_sec) + (1 if total_duration % chunk_duration_sec > 0.5 else 0)) if total_duration > 0 else 1
        for i in range(calc_chunks):
            s_time = float(i * chunk_duration_sec)
            dur = min(float(chunk_duration_sec), total_duration - s_time) if total_duration > 0 else float(chunk_duration_sec)
            if dur < 0.5 and i > 0:
                break
            chunk_file = output_dir / f"chunk_{i:03d}.mp3"
            trim_cmd = [
                "ffmpeg", "-y",
                "-ss", f"{s_time:.3f}",
                "-t", f"{dur:.3f}",
                "-i", str(audio_path),
                "-vn", "-sn",
                "-acodec", "libmp3lame",
                "-ac", "1",
                "-ar", "16000",
                "-b:a", getattr(settings, "AUDIO_EXTRACTION_BITRATE", "32k"),
                str(chunk_file)
            ]
            subprocess.run(trim_cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
            chunks.append({
                "index": i,
                "chunk_index": i,
                "file_path": chunk_file,
                "path": chunk_file,
                "start_time": s_time,
                "start_sec": s_time,
                "end_time": s_time + dur,
                "end_sec": s_time + dur,
                "duration": dur,
                "duration_sec": dur,
            })

    return chunks


def transcribe_groq_chunk(
    chunk_path: Path,
    client: httpx.Client = None,
    max_retries: int = 3,
    language: str = "en"
) -> dict:
    """
    Submits a single audio chunk to the Groq Whisper API with retry and backoff.
    """
    chunk_path = Path(chunk_path)
    url = "https://api.groq.com/openai/v1/audio/transcriptions"
    headers = {"Authorization": f"Bearer {settings.GROQ_API_KEY}"}

    with open(chunk_path, "rb") as f:
        audio_bytes = f.read()

    files = [
        ("file", (chunk_path.name, audio_bytes, "audio/mpeg")),
        ("model", (None, settings.GROQ_MODEL)),
        ("response_format", (None, "verbose_json")),
        ("language", (None, language)),
        ("timestamp_granularities[]", (None, "word")),
        ("timestamp_granularities[]", (None, "segment")),
    ]

    close_client = False
    if client is None:
        client = httpx.Client(timeout=180.0)
        close_client = True

    try:
        for attempt in range(1, max_retries + 1):
            try:
                response = client.post(url, headers=headers, files=files)
                if response.status_code == 200:
                    return response.json()
                elif response.status_code == 429:
                    retry_after = response.headers.get("retry-after")
                    wait = float(retry_after) if retry_after else (2 ** attempt)
                    wait += random.uniform(0.1, 0.5)
                    logger.warning(
                        f"[Groq] Rate limited (429) on {chunk_path.name}. Retrying in {wait:.2f}s "
                        f"(attempt {attempt}/{max_retries})..."
                    )
                    if attempt == max_retries:
                        raise GroqTranscriptionError(
                            f"Groq 429 rate limit exceeded after {max_retries} retries: {response.text}"
                        )
                    time.sleep(wait)
                elif response.status_code >= 500:
                    wait = (2 ** attempt) + random.uniform(0.1, 0.5)
                    logger.warning(
                        f"[Groq] Server error ({response.status_code}) on {chunk_path.name}. Retrying in {wait:.2f}s "
                        f"(attempt {attempt}/{max_retries})..."
                    )
                    if attempt == max_retries:
                        raise GroqTranscriptionError(
                            f"Groq server error {response.status_code} after {max_retries} retries: {response.text}"
                        )
                    time.sleep(wait)
                elif response.status_code == 401:
                    raise GroqTranscriptionError(f"Groq authentication error (401): {response.text}")
                else:
                    raise GroqTranscriptionError(f"Groq API error ({response.status_code}): {response.text}")
            except (httpx.ConnectError, httpx.TimeoutException, httpx.NetworkError) as net_err:
                wait = (2 ** attempt) + random.uniform(0.1, 0.5)
                logger.warning(
                    f"[Groq] Network error ({type(net_err).__name__}) on {chunk_path.name}. Retrying in {wait:.2f}s "
                    f"(attempt {attempt}/{max_retries})..."
                )
                if attempt == max_retries:
                    raise GroqTranscriptionError(
                        f"Groq connection failure after {max_retries} retries: {net_err}"
                    )
                time.sleep(wait)
    finally:
        if close_client:
            client.close()


def merge_chunk_transcripts(chunk_results: list[dict]) -> dict:
    """
    Merges chunk transcripts, adjusting segment and word offsets by chunk start_time,
    re-indexing segment IDs monotonically (0, 1, 2, ...), and returning:
    {'text': str, 'segments': list, 'words': list}
    """
    sorted_chunks = sorted(
        chunk_results,
        key=lambda x: x.get("chunk_index", x.get("index", 0))
    )

    merged_text_parts = []
    merged_segments = []
    merged_words = []
    global_seg_id = 0

    for item in sorted_chunks:
        t_offset = float(item.get("start_sec", item.get("start_time", 0.0)))
        res = item.get("result", item)

        chunk_text = res.get("text", "").strip()
        if chunk_text:
            merged_text_parts.append(chunk_text)

        chunk_all_words = res.get("words", [])
        adjusted_chunk_words = []
        for w in chunk_all_words:
            adj_w = dict(w)
            adj_w["start"] = round(t_offset + float(w.get("start", 0.0)), 3)
            adj_w["end"] = round(t_offset + float(w.get("end", 0.0)), 3)
            adjusted_chunk_words.append(adj_w)
            merged_words.append(adj_w)

        for seg in res.get("segments", []):
            s_start = round(t_offset + float(seg.get("start", 0.0)), 3)
            s_end = round(t_offset + float(seg.get("end", 0.0)), 3)
            seg_words = seg.get("words", [])
            adjusted_seg_words = []

            if seg_words:
                for sw in seg_words:
                    adj_sw = dict(sw)
                    adj_sw["start"] = round(t_offset + float(sw.get("start", 0.0)), 3)
                    adj_sw["end"] = round(t_offset + float(sw.get("end", 0.0)), 3)
                    adjusted_seg_words.append(adj_sw)
            elif adjusted_chunk_words:
                adjusted_seg_words = [
                    w for w in adjusted_chunk_words
                    if float(w.get("start", 0.0)) >= s_start - 0.05
                    and float(w.get("end", 0.0)) <= s_end + 0.15
                ]

            merged_segments.append({
                "id": global_seg_id,
                "start": s_start,
                "end": s_end,
                "text": seg.get("text", "").strip(),
                "words": adjusted_seg_words,
            })
            global_seg_id += 1

    # Parity check: If merged_words is empty but segments have words, populate merged_words
    if not merged_words:
        for seg in merged_segments:
            merged_words.extend(seg.get("words", []))

    return {
        "text": " ".join(merged_text_parts).strip(),
        "segments": merged_segments,
        "words": merged_words,
    }


def transcribe_via_groq(video_path: Path, update_fn=None) -> dict:
    """Extract speech audio and transcribe via Groq API (single-file or multi-chunk parallel)."""
    video_path = Path(video_path)
    print(f"[Groq] Transcribing via Groq API...")

    with tempfile.TemporaryDirectory(prefix="clipforge_groq_") as temp_dir:
        temp_dir_path = Path(temp_dir)
        is_mp3 = video_path.suffix.lower() == ".mp3"
        file_size_mb = video_path.stat().st_size / (1024 * 1024) if video_path.exists() else 0.0
        max_file_size_mb = float(getattr(settings, "GROQ_MAX_FILE_SIZE_MB", 24.0))
        chunk_duration_sec = int(getattr(settings, "AUDIO_CHUNK_DURATION_SEC", 1000))

        # 1. Determine or extract speech-optimized audio
        if is_mp3 and file_size_mb <= max_file_size_mb:
            print(f"[Groq] Input is already MP3 ({file_size_mb:.1f} MB), skipping extraction.")
            working_audio = video_path
            if update_fn:
                update_fn(20, "Extracting audio for AI transcription • 20% (MP3 ready)")
        else:
            if update_fn:
                update_fn(10, "Extracting audio for AI transcription • 10% (FFmpeg MP3)")
            working_audio = temp_dir_path / f"{video_path.stem}_speech.mp3"
            extract_speech_audio(video_path, working_audio)
            file_size_mb = working_audio.stat().st_size / (1024 * 1024)
            print(f"[Groq] Extracted speech audio file size: {file_size_mb:.1f} MB")
            if update_fn:
                update_fn(25, "Audio extracted • 25% (Evaluating cloud transcription payload)")

        duration = get_audio_duration(working_audio)

        # 2. Single request if within limits
        if file_size_mb <= max_file_size_mb and duration <= chunk_duration_sec:
            if update_fn:
                update_fn(50, "Transcribing speech with Groq Whisper AI • 50%")
            with httpx.Client(timeout=180.0) as client:
                raw_result = transcribe_groq_chunk(working_audio, client=client)
            if update_fn:
                update_fn(90, "Processing speech timestamps and segments • 90%")
            merged = merge_chunk_transcripts([{"chunk_index": 0, "start_sec": 0.0, "result": raw_result}])
            if update_fn:
                update_fn(100, f"Speech transcription complete • 100% ({len(merged['segments'])} segments)")
            return merged

        # 3. Multi-chunk parallel execution if audio exceeds limit or long duration
        chunks_dir = temp_dir_path / "chunks"
        if update_fn:
            update_fn(28, "Splitting audio into chunks for parallel cloud transcription • 28%")
        chunks = split_audio_into_chunks(working_audio, chunks_dir, chunk_duration_sec=chunk_duration_sec)
        if not chunks:
            raise GroqTranscriptionError(f"No audio chunks generated from {working_audio}")

        total_chunks = len(chunks)
        print(f"[Groq] Split audio into {total_chunks} chunks for parallel transcription.")
        if update_fn:
            update_fn(30, f"Transcribing audio chunks (0/{total_chunks}) • 30%")

        max_workers = min(int(getattr(settings, "GROQ_CONCURRENT_WORKERS", 3)), total_chunks)
        chunk_results = []
        completed_count = 0

        with httpx.Client(timeout=180.0) as client:
            with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as executor:
                future_to_chunk = {
                    executor.submit(transcribe_groq_chunk, chunk["path"], client): chunk
                    for chunk in chunks
                }
                for future in concurrent.futures.as_completed(future_to_chunk):
                    chunk = future_to_chunk[future]
                    raw_result = future.result()
                    completed_count += 1
                    pct = min(30 + int((completed_count / total_chunks) * 60), 90)
                    if update_fn:
                        update_fn(pct, f"Transcribing audio chunks ({completed_count}/{total_chunks}) • {pct}%")
                    chunk_results.append({
                        "chunk_index": chunk["chunk_index"],
                        "start_sec": chunk["start_sec"],
                        "result": raw_result
                    })

        if update_fn:
            update_fn(95, "Merging chunk transcripts and aligning timestamps • 95%")
        merged = merge_chunk_transcripts(chunk_results)
        if update_fn:
            update_fn(100, f"Speech transcription complete • 100% ({len(merged['segments'])} segments)")
        return merged


def transcribe_video(video_path: Path, update_fn=None, is_test: bool = False) -> dict:
    video_path = Path(video_path)
    """
    Transcribe video and return full result with timestamps.
    Automatically uses Groq API if GROQ_API_KEY is defined, else falls back to local Whisper.

    update_fn: optional callable(progress: int, step: str) for live DB progress updates.
    
    Canned synthetic transcript is strictly isolated:
    Only returned when is_test is True (verified from trusted backend state)
    AND the file matches an explicit synthetic test fixture.
    Ordinary jobs (is_test=False) always execute real audio transcription (Groq / Whisper).
    """
    is_fixture_file = (
        "synthetic_test_fixture" in video_path.name.lower()
        or video_path.name.lower().startswith("synth_")
        or "test_fixture" in video_path.name.lower()
    )
    if is_test and is_fixture_file:
        if update_fn:
            update_fn(35, "Transcribing audio...")
        return {
            "text": "This is a synthetic test transcript for testing the full end to end processing lifecycle of ClipForge.",
            "segments": [
                {
                    "id": 0,
                    "start": 0.0,
                    "end": 9.5,
                    "text": "This is a synthetic test transcript for testing the full end to end processing lifecycle",
                    "words": []
                },
                {
                    "id": 1,
                    "start": 9.5,
                    "end": 19.5,
                    "text": "of ClipForge and verifying the pipeline with the configured Celery worker.",
                    "words": []
                }
            ],
            "words": []
        }

    if settings.GROQ_API_KEY and settings.GROQ_API_KEY.strip():
        try:
            return transcribe_via_groq(video_path, update_fn=update_fn)
        except Exception as e:
            logger.warning(f"[Whisper] Groq transcription failed ({type(e).__name__}: {e}). Falling back to local Whisper...")
            print(f"[Whisper] Groq transcription failed ({type(e).__name__}: {e}). Falling back to local Whisper...")
    else:
        logger.info("[Whisper] GROQ_API_KEY not configured. Falling back to local Whisper...")
        print("[Whisper] GROQ_API_KEY not configured. Falling back to local Whisper...")

    # ── Local Whisper fallback ────────────────────────────────────────────────
    duration_sec = get_audio_duration(video_path)

    # Background heartbeat: estimates progress 15→95% over expected transcription time
    _stop_heartbeat = threading.Event()

    def _heartbeat():
        import time
        elapsed = 0
        estimated_total = max((duration_sec * 4), 30)  # at least 30s
        while not _stop_heartbeat.wait(4):
            elapsed += 4
            pct = min(15 + int((elapsed / estimated_total) * 80), 95)
            rem = max(0, int(estimated_total - elapsed))
            if update_fn:
                update_fn(pct, f"Transcribing speech (Whisper) • {pct}% (~{rem}s remaining)")

    heartbeat = threading.Thread(target=_heartbeat, daemon=True)
    heartbeat.start()

    try:
        model = load_model()
        result = model.transcribe(
            str(video_path),
            word_timestamps=True,
            verbose=False,
            language="en",
            task="transcribe",
            fp16=False,
        )
    finally:
        _stop_heartbeat.set()
        heartbeat.join(timeout=2)

    if update_fn:
        update_fn(100, f"Speech transcription complete • 100% ({len(result.get('segments', []))} segments)")

    all_words = []
    segments = []
    for seg in result.get("segments", []):
        seg_words = seg.get("words", [])
        all_words.extend(seg_words)
        segments.append({
            "id": seg["id"],
            "start": seg["start"],
            "end": seg["end"],
            "text": seg["text"].strip(),
            "words": seg_words,
        })

    return {
        "text": result.get("text", "").strip(),
        "segments": segments,
        "words": all_words,
    }


def get_transcript_text(segments: list[dict]) -> str:
    """Join all segments into plain text."""
    return " ".join(seg["text"] for seg in segments)


def get_segments_in_range(segments: list[dict], start: float, end: float) -> list[dict]:
    """Get transcript segments that fall within a time range."""
    return [
        seg for seg in segments
        if seg["start"] >= start and seg["end"] <= end
    ]
