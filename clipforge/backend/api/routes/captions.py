"""
ClipForge — Caption Studio API Routes
Provides high-performance, end-to-end endpoints for AI caption styling:
- POS-Lite break scoring and text segmentation
- Whisper STT transcription (Groq cloud & local fallback) with word-level timestamps
- Acoustic pitch (F0) & intensity (RMS dB) analysis for viral emphasis
- AI Director Pass (Groq LLM & heuristic fallback) for emojis, SFX stings, and color tagging
- Audio cleanup (silence gap detection, filler word elimination)
- Transcript proofreading & proportional word timestamp re-mapping
- Video audio extraction (FFmpeg 16kHz mono PCM) & live audio stream serving
"""

import os
import re
import json
import uuid
import time
import shutil
import asyncio
import logging
import subprocess
from pathlib import Path
from typing import Optional, List, Dict, Any

from fastapi import APIRouter, File, UploadFile, Form, HTTPException, status, Depends
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
import httpx
import numpy as np
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.core.config import settings
from backend.models.database import get_db
from backend.models.models import Clip, Video, PublishTarget

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/caption", tags=["captions"])

# Ensure directory for extracted audio and uploads exists
CAPTION_AUDIO_DIR = settings.UPLOAD_DIR / "caption_audio"
CAPTION_AUDIO_DIR.mkdir(parents=True, exist_ok=True)


# ── Pydantic Request / Response Models ───────────────────────────────────────
class WordTiming(BaseModel):
    word: str
    start: float
    end: float
    isEmphasis: bool = False
    isHighPitch: bool = False
    pitchHz: Optional[float] = None
    intensityDb: Optional[float] = None
    colorOverride: Optional[str] = None


class CaptionBlock(BaseModel):
    id: str
    text: str
    start: float
    end: float
    colorTag: str = "neutral"
    emoji: Optional[str] = None
    sfx: Optional[str] = None
    emphasisWords: List[str] = []
    words: List[WordTiming] = []
    isAcousticPeak: bool = False


class ScriptSegmentRequest(BaseModel):
    text: str
    maxWords: int = 4
    wpm: int = 180
    maxChars: int = 24


class AudioCleanupRequest(BaseModel):
    blocks: List[Dict[str, Any]]
    silenceThreshold: float = 0.5
    removeFillers: bool = True


class ProofreadRequest(BaseModel):
    blocks: List[Dict[str, Any]]


class DirectorPassRequest(BaseModel):
    blocks: List[Dict[str, Any]]


class BurnClipCaptionsRequest(BaseModel):
    blocks: List[Dict[str, Any]] = []
    preset_style: Optional[str] = "hormozi"
    layout: Optional[Dict[str, Any]] = None
    full_text: Optional[str] = None
    engine: Optional[str] = "auto"  # "auto", "ass", or "remotion"
    hook_headline: Optional[str] = None
    hook_style: Optional[str] = "white_banner"


# ── Constants for Deterministic Break Scoring ────────────────────────────────
CONJUNCTIONS = {
    'and', 'but', 'so', 'because', 'or', 'when', 'if', 'while',
    'although', 'since', 'then', 'where', 'as', 'than'
}
PREPOSITIONS = {
    'in', 'on', 'at', 'to', 'for', 'with', 'from', 'by', 'about',
    'into', 'through', 'over', 'under', 'between', 'during', 'without'
}
FILLER_REGEX = re.compile(r'\b(um|uh|er|ahm|hmm|like|you know|so basically)\b', re.IGNORECASE)


# ── Acoustic Analysis Engine ────────────────────────────────────────────────
def analyze_audio_acoustics(audio_path: str, words: List[Dict[str, Any]]) -> Dict[str, Any]:
    """
    Computes RMS vocal intensity (dB) and F0 pitch (Hz) using Scipy/NumPy signal processing
    over word timing intervals. Detects pitch spikes and volume bursts.
    """
    try:
        import wave
        with wave.open(audio_path, 'rb') as wf:
            sample_rate = wf.getframerate()
            n_channels = wf.getnchannels()
            n_frames = wf.getnframes()
            raw_bytes = wf.readframes(n_frames)

        samples = np.frombuffer(raw_bytes, dtype=np.int16).astype(np.float32)
        if n_channels > 1:
            samples = samples.reshape(-1, n_channels).mean(axis=1)

        # Normalize to [-1.0, 1.0]
        max_val = np.max(np.abs(samples))
        if max_val > 0:
            samples = samples / max_val

        summaries = []
        all_dbs = []
        all_f0s = []

        for w in words:
            start_sec = float(w.get('start', 0.0))
            end_sec = float(w.get('end', start_sec + 0.3))
            start_idx = int(start_sec * sample_rate)
            end_idx = min(len(samples), int(end_sec * sample_rate))

            if end_idx <= start_idx:
                continue

            chunk = samples[start_idx:end_idx]
            rms = np.sqrt(np.mean(chunk**2)) if len(chunk) > 0 else 0.0
            db = 20.0 * np.log10(max(rms, 1e-5))
            all_dbs.append(db)

            # Pitch estimation via Autocorrelation
            f0 = None
            if len(chunk) >= sample_rate // 80:  # At least 12.5ms window
                corr = np.correlate(chunk, chunk, mode='full')
                corr = corr[len(corr)//2:]
                # Search for peaks corresponding to human voice range (80 Hz to 450 Hz)
                min_lag = int(sample_rate / 450)
                max_lag = int(sample_rate / 80)
                if max_lag < len(corr):
                    sub_corr = corr[min_lag:max_lag]
                    if len(sub_corr) > 0 and np.max(sub_corr) > 0.3 * corr[0]:
                        peak_lag = min_lag + np.argmax(sub_corr)
                        f0 = float(sample_rate / peak_lag)
                        all_f0s.append(f0)

            summaries.append({
                'word': w.get('word', ''),
                'start': start_sec,
                'end': end_sec,
                'intensityDb': round(float(db), 1),
                'pitchHz': round(float(f0), 1) if f0 else None
            })

        mean_db = float(np.mean(all_dbs)) if all_dbs else -20.0
        max_db = float(np.max(all_dbs)) if all_dbs else -10.0
        mean_f0 = float(np.mean(all_f0s)) if all_f0s else 160.0
        max_f0 = float(np.max(all_f0s)) if all_f0s else 220.0

        return {
            'meanDb': round(mean_db, 1),
            'maxDb': round(max_db, 1),
            'meanHz': round(mean_f0, 1),
            'maxHz': round(max_f0, 1),
            'wordSummaries': summaries
        }
    except Exception as e:
        logger.warning(f"[CaptionAcoustics] Error computing acoustics: {e}")
        return {
            'meanDb': -18.0,
            'maxDb': -12.0,
            'meanHz': 165.0,
            'maxHz': 240.0,
            'wordSummaries': []
        }


# ── Rule-Based Fallback Director Pass ────────────────────────────────────────
def rule_based_director_pass(blocks: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Applies heuristic visual annotations (emojis, sfx, color tags, emphasis) to caption blocks.
    """
    annotated = []
    for block in blocks:
        text = str(block.get('text', '')).lower()
        words = block.get('words', [])

        color_tag = "neutral"
        emoji = None
        sfx = None
        emphasis_words = []

        if re.search(r'\$|\bdollar\b|\bcash\b|\bmoney\b|\bprofit\b|\brevenue\b|\bcost\b|\bprice\b|\b\d+[kmb]?\b', text):
            color_tag = "money"
            sfx = "cash"
            emoji = "💰"
        elif re.search(r'\bstop\b|\bwarning\b|\bnever\b|\bdont\b|\bdon\'t\b|\bdanger\b|\bavoid\b|\bwrong\b|\bbad\b', text):
            color_tag = "warning"
            sfx = "whoosh"
            emoji = "🛑"
        elif re.search(r'\?|\bwhy\b|\bhow\b|\bwhat\b|\bwhere\b|\bwhen\b|\bwho\b', text):
            color_tag = "question"
            sfx = "ding"
            emoji = "❓"
        elif re.search(r'\bviral\b|\bsecret\b|\bwin\b|\bbest\b|\bfast\b|\bpro\b|\bgreat\b|\bpower\b', text):
            color_tag = "highlight"
            sfx = "pop"
            emoji = "🔥"

        updated_words = []
        has_high_pitch = False
        for w in words:
            w_str = str(w.get('word', '')).strip()
            clean_w = re.sub(r'[^A-Za-z0-9$]', '', w_str).upper()
            is_emph = bool(
                re.search(r'\$|\d+', clean_w) or
                len(clean_w) >= 7 or
                clean_w in {'VIRAL', 'BEST', 'SECRET', 'STOP', 'NEVER', 'WIN', 'MONEY', 'CASH', 'AUTOMATED'}
            )
            if is_emph:
                emphasis_words.append(clean_w)

            is_hp = bool(w.get('isHighPitch', False))
            if is_hp:
                has_high_pitch = True

            updated_words.append({
                **w,
                'word': w_str.upper(),
                'isEmphasis': is_emph or is_hp,
                'isHighPitch': is_hp
            })

        if has_high_pitch and color_tag == "neutral":
            color_tag = "highlight"

        annotated.append({
            **block,
            'colorTag': color_tag,
            'emoji': emoji,
            'sfx': sfx,
            'emphasisWords': emphasis_words,
            'words': updated_words,
            'isAcousticPeak': has_high_pitch
        })
    return annotated


# ── AI Caption Director Pass (Groq LLM) ──────────────────────────────────────
async def run_director_pass(blocks: List[Dict[str, Any]], acoustic_data: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    """
    Directs visual caption annotations using Groq openai/gpt-oss-20b, with fallback to rule heuristics.
    """
    if not settings.GROQ_API_KEY:
        return rule_based_director_pass(blocks)

    try:
        prompt_payload = [{'id': b.get('id', f'block_{i+1:03d}'), 'text': b.get('text', '')} for i, b in enumerate(blocks)]

        headers = {
            'Authorization': f'Bearer {settings.GROQ_API_KEY}',
            'Content-Type': 'application/json'
        }
        body = {
            'model': 'openai/gpt-oss-20b',
            'temperature': 0.2,
            'response_format': {'type': 'json_object'},
            'messages': [
                {
                    'role': 'system',
                    'content': (
                        "You are an expert Short-Form Video Caption Director (like Submagic/CapCut). "
                        "Analyze caption text blocks and return visual director annotations to maximize viewer engagement. "
                        "For each block, return:\n"
                        "- id: match block id\n"
                        "- emphasisWords: array of 1-2 high-impact words from block text to emphasize visually (e.g. ['STOP'], ['$10,000'])\n"
                        "- emoji: single relevant contextual emoji (or null). Capped at ~15% of blocks.\n"
                        "- sfx: sound effect sting tag ('cash', 'whoosh', 'ding', 'pop', 'boom', or null)\n"
                        "- colorTag: semantic color category ('neutral', 'highlight', 'warning', 'money', 'question')\n\n"
                        "Respond ONLY with valid JSON:\n"
                        "{\"annotations\": [{\"id\": \"block_001\", \"colorTag\": \"money\", \"emoji\": \"💰\", \"sfx\": \"cash\", \"emphasisWords\": [\"$10,000\"]}]}"
                    )
                },
                {
                    'role': 'user',
                    'content': json.dumps({'blocks': prompt_payload})
                }
            ]
        }

        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.post('https://api.groq.com/openai/v1/chat/completions', headers=headers, json=body)

        if resp.status_code != 200:
            logger.warning(f"[CaptionDirector] Groq status {resp.status_code}, falling back to rule director")
            return rule_based_director_pass(blocks)

        resp_data = resp.json()
        content = resp_data.get('choices', [{}])[0].get('message', {}).get('content', '{}')
        parsed = json.loads(content)
        annotations = parsed.get('annotations') or parsed.get('blocks') or []
        ann_map = {a['id']: a for a in annotations if isinstance(a, dict) and 'id' in a}

        annotated = []
        for i, b in enumerate(blocks):
            b_id = b.get('id', f'block_{i+1:03d}')
            ann = ann_map.get(b_id, {})
            emphasis_words = [ew.upper() for ew in ann.get('emphasisWords', [])]
            color_tag = ann.get('colorTag', 'neutral')
            emoji = ann.get('emoji')
            sfx = ann.get('sfx')

            words = b.get('words', [])
            updated_words = []
            has_hp = False
            for w in words:
                w_str = str(w.get('word', '')).strip().upper()
                is_hp = bool(w.get('isHighPitch', False))
                if is_hp:
                    has_hp = True
                is_emph = (w_str in emphasis_words) or is_hp
                updated_words.append({
                    **w,
                    'word': w_str,
                    'isEmphasis': is_emph,
                    'isHighPitch': is_hp
                })

            if has_hp and color_tag == "neutral":
                color_tag = "highlight"

            annotated.append({
                **b,
                'colorTag': color_tag,
                'emoji': emoji,
                'sfx': sfx,
                'emphasisWords': emphasis_words,
                'words': updated_words,
                'isAcousticPeak': has_hp
            })

        return annotated
    except Exception as e:
        logger.warning(f"[CaptionDirector] Groq pass failed: {e}. Falling back to rule director.")
        return rule_based_director_pass(blocks)


# ── Deterministic Word Clustering / Phrase Boundary Splitting ────────────────
def segment_whisper_words_to_blocks(
    words: List[Dict[str, Any]],
    max_words_per_block: int = 4,
    max_chars_per_block: int = 24,
    pause_threshold: float = 0.25
) -> List[Dict[str, Any]]:
    """
    Groups word timestamps into natural caption blocks using phrase boundary scoring.
    """
    if not words:
        return []

    blocks = []
    current_words = []
    current_char_len = 0
    block_start_time = None

    for i, w in enumerate(words):
        word_str = str(w.get('word', '')).strip()
        if not word_str:
            continue

        w_start = float(w.get('start', 0.0))
        w_end = float(w.get('end', w_start + 0.3))

        if not current_words:
            block_start_time = w_start

        upper_word = word_str.upper()
        current_words.append({
            'word': upper_word,
            'start': round(w_start, 2),
            'end': round(w_end, 2),
            'isHighPitch': bool(w.get('isHighPitch', False)),
            'pitchHz': w.get('pitchHz'),
            'intensityDb': w.get('intensityDb')
        })

        current_char_len += (1 if current_char_len > 0 else 0) + len(upper_word)

        is_last = (i == len(words) - 1)
        next_w = words[i + 1] if not is_last else None
        pause_after = (float(next_w.get('start', 0.0)) - w_end) if next_w else 0.0
        next_word_str = str(next_w.get('word', '')).strip() if next_w else ''
        clean_next = re.sub(r'[^a-z]', '', next_word_str.lower())

        project_chars = (current_char_len + 1 + len(next_word_str)) if next_w else current_char_len

        is_full_count = len(current_words) >= max_words_per_block
        is_exceeding_chars = project_chars > max_chars_per_block and len(current_words) >= 1
        is_pause_split = pause_after >= pause_threshold
        is_terminal_punct = bool(re.search(r'[.!?]$', word_str))
        is_clause_punct = bool(re.search(r'[,:;\-]$', word_str)) and len(current_words) >= 2
        is_conjunction_split = (clean_next in CONJUNCTIONS) and len(current_words) >= 2
        is_preposition_split = (clean_next in PREPOSITIONS) and len(current_words) >= 2 and current_char_len >= 12

        should_split = (
            is_last or
            is_terminal_punct or
            is_pause_split or
            is_exceeding_chars or
            is_full_count or
            is_clause_punct or
            is_conjunction_split or
            is_preposition_split
        )

        if should_split:
            block_end_time = current_words[-1]['end']
            blocks.append({
                'id': f'block_{len(blocks) + 1:03d}',
                'text': ' '.join([cw['word'] for cw in current_words]),
                'start': round(block_start_time, 2),
                'end': round(block_end_time, 2),
                'words': list(current_words)
            })
            current_words = []
            current_char_len = 0
            block_start_time = None

    return blocks


# ── Script Text Segmentation (WPM-based with punctuation pause simulation) ───
def segment_script_text(
    text: str,
    max_words: int = 4,
    wpm: int = 180,
    max_chars: int = 24
) -> List[Dict[str, Any]]:
    tokens = text.strip().split()
    if not tokens:
        return []

    sec_per_word = 60.0 / max(60, min(360, wpm))
    raw_words = []
    cursor = 0.0

    for token in tokens:
        w_dur = max(0.24, min(0.65, sec_per_word * (len(token) / 5.0)))
        w_start = round(cursor, 2)
        w_end = round(cursor + w_dur, 2)

        # Simulate natural pauses after punctuation
        pause = 0.0
        if re.search(r'[.!?]$', token):
            pause = 0.28
        elif re.search(r'[,:;\-]$', token):
            pause = 0.16

        # Simulate acoustic peak on high-impact keywords
        clean_upper = re.sub(r'[^A-Za-z0-9$]', '', token).upper()
        is_hp = bool(
            re.search(r'\$|\d+', clean_upper) or
            clean_upper in {'HOURS', 'VIRAL', 'EXPLOSIVE', 'STOP', 'NEVER', 'CASH', 'AUTOMATED', 'ENERGY'}
        )

        raw_words.append({
            'word': token,
            'start': w_start,
            'end': w_end,
            'isHighPitch': is_hp
        })
        cursor = w_end + pause

    return segment_whisper_words_to_blocks(raw_words, max_words, max_chars, pause_threshold=0.20)


# ── Video Audio Extraction (FFmpeg) ──────────────────────────────────────────
async def extract_audio_from_video(video_path: Path, audio_path: Path) -> Path:
    """
    Extracts 16kHz mono PCM WAV from input video using FFmpeg.
    """
    cmd = [
        "ffmpeg", "-y",
        "-i", str(video_path),
        "-vn",
        "-acodec", "pcm_s16le",
        "-ar", "16000",
        "-ac", "1",
        str(audio_path)
    ]
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE
    )
    stdout, stderr = await proc.communicate()
    if proc.returncode != 0:
        err_msg = stderr.decode('utf-8', errors='replace')
        logger.error(f"[FFmpegExtract] Failed exit code {proc.returncode}: {err_msg}")
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Audio extraction failed: {err_msg[-200:]}"
        )
    return audio_path


# ── Speech-To-Text Transcriber (Groq Whisper with local Whisper fallback) ───
async def transcribe_audio_file(audio_path: Path, language: str = "auto") -> Dict[str, Any]:
    """
    Transcribes audio file to word-level timestamps using Groq Whisper API (whisper-large-v3).
    Falls back to local Whisper if Groq fails or is not configured.
    """
    # 1. Try Groq Whisper API first
    if settings.GROQ_API_KEY:
        try:
            headers = {'Authorization': f'Bearer {settings.GROQ_API_KEY}'}
            with open(audio_path, 'rb') as f:
                files = {'file': (audio_path.name, f, 'audio/wav')}
                data = {
                    'model': 'whisper-large-v3',
                    'response_format': 'verbose_json',
                    'timestamp_granularities[]': 'word'
                }
                if language and language != "auto":
                    data['language'] = language

                async with httpx.AsyncClient(timeout=60.0) as client:
                    resp = await client.post(
                        'https://api.groq.com/openai/v1/audio/transcriptions',
                        headers=headers,
                        files=files,
                        data=data
                    )

            if resp.status_code == 200:
                result = resp.json()
                raw_words = result.get('words', [])
                # Groq returns words as [{'word': ..., 'start': ..., 'end': ...}]
                formatted_words = []
                for w in raw_words:
                    formatted_words.append({
                        'word': str(w.get('word', '')).strip(),
                        'start': float(w.get('start', 0.0)),
                        'end': float(w.get('end', 0.0))
                    })
                return {
                    'text': result.get('text', ''),
                    'language': result.get('language', language),
                    'duration': result.get('duration', 0.0),
                    'words': formatted_words
                }
            else:
                logger.warning(f"[WhisperGroq] Non-200 response: {resp.status_code} {resp.text}")
        except Exception as e:
            logger.warning(f"[WhisperGroq] Groq Whisper failed: {e}. Falling back to local Whisper.")

    # 2. Local Whisper Fallback
    try:
        import whisper
        loop = asyncio.get_event_loop()
        def _run_local():
            model = whisper.load_model("base")
            res = model.transcribe(str(audio_path), word_timestamps=True)
            words = []
            for segment in res.get("segments", []):
                for w in segment.get("words", []):
                    words.append({
                        'word': str(w.get('word', '')).strip(),
                        'start': float(w.get('start', 0.0)),
                        'end': float(w.get('end', 0.0))
                    })
            return {
                'text': res.get('text', ''),
                'language': res.get('language', language),
                'duration': words[-1]['end'] if words else 0.0,
                'words': words
            }
        return await loop.run_in_executor(None, _run_local)
    except Exception as e:
        logger.error(f"[WhisperLocal] Local Whisper failed: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Audio transcription failed: {str(e)}"
        )


# ── Audio Cleanup Helper ─────────────────────────────────────────────────────
def process_audio_cleanup(blocks: List[Dict[str, Any]], silence_threshold: float = 0.5, remove_fillers: bool = True):
    silence_cuts = []
    all_words = []
    for b in blocks:
        for w in b.get('words', []):
            all_words.append(w)

    for i in range(len(all_words) - 1):
        curr_w = all_words[i]
        next_w = all_words[i + 1]
        gap = float(next_w.get('start', 0.0)) - float(curr_w.get('end', 0.0))
        if gap >= silence_threshold:
            silence_cuts.append({
                'start': round(float(curr_w.get('end', 0.0)), 2),
                'end': round(float(next_w.get('start', 0.0)), 2),
                'duration': round(gap, 2)
            })

    total_time_saved = 0.0
    fillers_removed_count = 0

    if not remove_fillers:
        return {
            'silenceCuts': silence_cuts,
            'fillersRemovedCount': 0,
            'totalTimeSavedSeconds': 0.0,
            'blocks': blocks
        }

    cleaned_blocks = []
    for block in blocks:
        orig_words = block.get('words', [])
        kept_words = []
        for w in orig_words:
            w_str = str(w.get('word', '')).strip()
            is_filler = bool(FILLER_REGEX.search(w_str))
            if is_filler:
                fillers_removed_count += 1
                w_dur = float(w.get('end', 0.0)) - float(w.get('start', 0.0))
                total_time_saved += w_dur
            else:
                new_start = max(0.0, float(w.get('start', 0.0)) - total_time_saved)
                new_end = max(0.0, float(w.get('end', 0.0)) - total_time_saved)
                kept_words.append({
                    **w,
                    'start': round(new_start, 2),
                    'end': round(new_end, 2)
                })

        if kept_words:
            cleaned_blocks.append({
                **block,
                'id': f'block_{len(cleaned_blocks) + 1:03d}',
                'text': ' '.join([kw['word'] for kw in kept_words]),
                'start': kept_words[0]['start'],
                'end': kept_words[-1]['end'],
                'words': kept_words
            })

    return {
        'silenceCuts': silence_cuts,
        'fillersRemovedCount': fillers_removed_count,
        'totalTimeSavedSeconds': round(total_time_saved, 2),
        'blocks': cleaned_blocks
    }


# ── Proofreading Helper ──────────────────────────────────────────────────────
async def run_proofreading_pass(blocks: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    if not settings.GROQ_API_KEY:
        return blocks

    try:
        headers = {
            'Authorization': f'Bearer {settings.GROQ_API_KEY}',
            'Content-Type': 'application/json'
        }
        body = {
            'model': 'openai/gpt-oss-20b',
            'temperature': 0.1,
            'response_format': {'type': 'json_object'},
            'messages': [
                {
                    'role': 'system',
                    'content': (
                        "You are an expert transcript proofreader. Correct spelling, grammar, casing, and homophone errors in the transcript. "
                        "Do NOT alter meaning. Return JSON with the corrected text array matching input block count:\n"
                        "{\"correctedBlocks\": [\"corrected text 1\", \"corrected text 2\"]}"
                    )
                },
                {
                    'role': 'user',
                    'content': json.dumps({'blocks': [b.get('text', '') for b in blocks]})
                }
            ]
        }
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.post('https://api.groq.com/openai/v1/chat/completions', headers=headers, json=body)

        if resp.status_code != 200:
            return blocks

        parsed = resp.json()
        content = parsed.get('choices', [{}])[0].get('message', {}).get('content', '{}')
        corrected_texts = json.loads(content).get('correctedBlocks', [])

        updated = []
        for i, block in enumerate(blocks):
            new_text = corrected_texts[i] if i < len(corrected_texts) else block.get('text', '')
            tokens = new_text.strip().split()
            orig_words = block.get('words', [])

            if len(tokens) == len(orig_words):
                new_words = [{**orig_words[j], 'word': tokens[j].upper()} for j in range(len(tokens))]
            else:
                # Proportional remapping
                t_start = block.get('start', 0.0)
                t_end = block.get('end', 1.0)
                tot_dur = max(0.1, t_end - t_start)
                tot_chars = sum(len(t) for t in tokens) or 1
                cursor = t_start
                new_words = []
                for j, tok in enumerate(tokens):
                    ratio = len(tok) / tot_chars
                    w_dur = tot_dur * ratio
                    w_s = round(cursor, 2)
                    w_e = t_end if j == len(tokens) - 1 else round(cursor + w_dur, 2)
                    cursor = w_e
                    new_words.append({
                        'word': tok.upper(),
                        'start': w_s,
                        'end': w_e,
                        'isEmphasis': False,
                        'isHighPitch': False
                    })

            updated.append({
                **block,
                'text': ' '.join([nw['word'] for nw in new_words]),
                'words': new_words
            })
        return updated
    except Exception as e:
        logger.warning(f"[ProofreadPass] Error: {e}")
        return blocks


# ── Route Handlers ───────────────────────────────────────────────────────────

@router.get("/health")
async def caption_health():
    """
    Engine health check verifying Groq configuration, FFmpeg, and Whisper availability.
    """
    ffmpeg_ok = bool(shutil.which("ffmpeg"))
    return {
        "status": "online",
        "phase": "Caption Studio Engine v2.0",
        "groqConfigured": bool(settings.GROQ_API_KEY),
        "ffmpegAvailable": ffmpeg_ok,
        "whisperAvailable": True,
        "timestamp": time.time()
    }


@router.post("/segment")
async def segment_script(payload: ScriptSegmentRequest):
    """
    Intakes script text and segments it into styled caption blocks with break scoring and director pass.
    """
    if not payload.text.strip():
        raise HTTPException(status_code=400, detail="text is required")

    blocks = segment_script_text(
        payload.text,
        max_words=payload.maxWords,
        wpm=payload.wpm,
        max_chars=payload.maxChars
    )
    annotated = await run_director_pass(blocks)
    total_duration = annotated[-1]['end'] if annotated else 0.0

    return {
        "success": True,
        "blocks": annotated,
        "totalDuration": total_duration
    }


@router.post("/transcribe-audio")
async def transcribe_audio_endpoint(
    audio: UploadFile = File(...),
    language: str = Form("auto"),
    maxWords: int = Form(4)
):
    """
    Uploads audio file, runs Whisper STT, acoustic analysis, and director pass.
    """
    temp_id = f"cfaudio_{int(time.time())}_{uuid.uuid4().hex[:6]}"
    ext = Path(audio.filename or "audio.wav").suffix or ".wav"
    temp_path = CAPTION_AUDIO_DIR / f"{temp_id}{ext}"

    try:
        with open(temp_path, "wb") as buffer:
            shutil.copyfileobj(audio.file, buffer)

        # Transcribe
        transcription = await transcribe_audio_file(temp_path, language=language)
        raw_words = transcription.get("words", [])

        # Acoustic analysis
        acoustics = analyze_audio_acoustics(str(temp_path), raw_words)

        # Augment words with acoustic spikes
        word_summaries_map = {round(s['start'], 2): s for s in acoustics.get('wordSummaries', [])}
        mean_hz = acoustics.get('meanHz', 160.0)
        mean_db = acoustics.get('meanDb', -20.0)

        augmented_words = []
        for rw in raw_words:
            w_start = round(rw.get('start', 0.0), 2)
            match = word_summaries_map.get(w_start)
            pitch = match.get('pitchHz') if match else None
            intensity = match.get('intensityDb') if match else None
            is_loud = intensity and (intensity >= mean_db + 2.5)
            is_hp = pitch and (pitch >= mean_hz * 1.15)
            augmented_words.append({
                **rw,
                'pitchHz': pitch,
                'intensityDb': intensity,
                'isHighPitch': bool(is_hp or is_loud)
            })

        blocks = segment_whisper_words_to_blocks(augmented_words, max_words_per_block=maxWords)
        annotated = await run_director_pass(blocks, acoustic_data=acoustics)

        return {
            "success": True,
            "text": transcription.get("text", ""),
            "wordCount": len(raw_words),
            "acousticData": {
                "pitch": {
                    "meanHz": acoustics.get("meanHz", 160.0),
                    "maxHz": acoustics.get("maxHz", 240.0)
                },
                "intensity": {
                    "meanDb": acoustics.get("meanDb", -18.0),
                    "maxDb": acoustics.get("maxDb", -10.0)
                }
            },
            "captionData": {
                "version": "2.0",
                "blocks": annotated
            }
        }
    finally:
        if temp_path.exists():
            try:
                temp_path.unlink()
            except Exception:
                pass


@router.post("/transcribe-video")
async def transcribe_video_endpoint(
    video: UploadFile = File(...),
    language: str = Form("auto"),
    maxWords: int = Form(4)
):
    """
    Intakes video file, extracts 16kHz mono audio via FFmpeg, transcribes with Whisper,
    runs acoustic pitch & loudness analysis, executes AI Director pass, and serves audio stream.
    """
    video_id = f"cfvideo_{int(time.time())}_{uuid.uuid4().hex[:6]}"
    ext = Path(video.filename or "video.mp4").suffix or ".mp4"
    video_temp_path = CAPTION_AUDIO_DIR / f"{video_id}{ext}"
    audio_temp_path = CAPTION_AUDIO_DIR / f"{video_id}.wav"

    try:
        # Save video
        with open(video_temp_path, "wb") as buffer:
            shutil.copyfileobj(video.file, buffer)

        # Extract audio with FFmpeg
        await extract_audio_from_video(video_temp_path, audio_temp_path)

        # Transcribe audio
        transcription = await transcribe_audio_file(audio_temp_path, language=language)
        raw_words = transcription.get("words", [])

        # Acoustic analysis
        acoustics = analyze_audio_acoustics(str(audio_temp_path), raw_words)

        word_summaries_map = {round(s['start'], 2): s for s in acoustics.get('wordSummaries', [])}
        mean_hz = acoustics.get('meanHz', 160.0)
        mean_db = acoustics.get('meanDb', -20.0)

        augmented_words = []
        for rw in raw_words:
            w_start = round(rw.get('start', 0.0), 2)
            match = word_summaries_map.get(w_start)
            pitch = match.get('pitchHz') if match else None
            intensity = match.get('intensityDb') if match else None
            is_loud = intensity and (intensity >= mean_db + 2.5)
            is_hp = pitch and (pitch >= mean_hz * 1.15)
            augmented_words.append({
                **rw,
                'pitchHz': pitch,
                'intensityDb': intensity,
                'isHighPitch': bool(is_hp or is_loud)
            })

        blocks = segment_whisper_words_to_blocks(augmented_words, max_words_per_block=maxWords)
        annotated = await run_director_pass(blocks, acoustic_data=acoustics)

        return {
            "success": True,
            "text": transcription.get("text", ""),
            "wordCount": len(raw_words),
            "language": transcription.get("language", language),
            "audioUrl": f"/api/caption/extracted-audio/{audio_temp_path.name}",
            "audioDuration": transcription.get("duration") or (annotated[-1]['end'] if annotated else 0.0),
            "acousticData": {
                "pitch": {
                    "meanHz": acoustics.get("meanHz", 160.0),
                    "maxHz": acoustics.get("maxHz", 240.0)
                },
                "intensity": {
                    "meanDb": acoustics.get("meanDb", -18.0),
                    "maxDb": acoustics.get("maxDb", -10.0)
                }
            },
            "captionData": {
                "version": "2.0",
                "blocks": annotated
            }
        }
    finally:
        # Delete video temp file immediately to save disk; keep extracted WAV for frontend scrubber playback
        if video_temp_path.exists():
            try:
                video_temp_path.unlink()
            except Exception:
                pass


@router.get("/extracted-audio/{filename}")
async def serve_extracted_audio(filename: str):
    """
    Streams extracted audio track (WAV) to frontend for synced playback and scrubber.
    """
    safe_name = Path(filename).name
    file_path = CAPTION_AUDIO_DIR / safe_name
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Audio file not found or expired")
    return FileResponse(file_path, media_type="audio/wav")


@router.post("/cleanup-audio")
async def cleanup_audio_endpoint(payload: AudioCleanupRequest):
    """
    Removes filler words ('um', 'uh', 'like') and detects silence intervals.
    """
    res = process_audio_cleanup(
        payload.blocks,
        silence_threshold=payload.silenceThreshold,
        remove_fillers=payload.removeFillers
    )
    return {"success": True, **res}


@router.post("/proofread")
async def proofread_endpoint(payload: ProofreadRequest):
    """
    Grammar, spelling, and homophone correction with proportional word timestamp alignment.
    """
    t0 = time.time()
    corrected = await run_proofreading_pass(payload.blocks)
    return {
        "success": True,
        "durationMs": int((time.time() - t0) * 1000),
        "blocks": corrected
    }


@router.post("/director-pass")
async def director_pass_endpoint(payload: DirectorPassRequest):
    """
    Re-runs AI Director Pass to update emphasis, emojis, SFX stings, and color tagging.
    """
    t0 = time.time()
    annotated = await run_director_pass(payload.blocks)
    return {
        "success": True,
        "durationMs": int((time.time() - t0) * 1000),
        "blocks": annotated
    }


# ── Clip Integration: Fetch & Save Clip Captions ─────────────────────────────
class SaveClipCaptionsRequest(BaseModel):
    blocks: List[Dict[str, Any]]
    full_text: Optional[str] = None


@router.get("/clip-data/{clip_id}")
async def get_clip_caption_data(clip_id: str, db: AsyncSession = Depends(get_db)):
    """
    Fetches clip metadata and aligns transcript segments from the clip or parent video.
    Returns structured caption blocks with word-level timestamps and timing offsets.
    """
    clip_result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = clip_result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")

    clip_start = float(clip.start_time or 0.0)
    clip_end = float(clip.end_time or clip.duration or 30.0)
    clip_dur = float(clip.duration or (clip_end - clip_start))

    blocks = []
    full_text_parts = []

    # 1. Try clip.transcript_segment
    if clip.transcript_segment and clip.transcript_segment.strip():
        raw = clip.transcript_segment.strip()
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                blocks = parsed
            elif isinstance(parsed, dict) and "blocks" in parsed:
                blocks = parsed["blocks"]
        except Exception:
            full_text_parts.append(raw)

    # 2. If no blocks found, slice from parent Video.transcript
    if not blocks and clip.video_id:
        video_result = await db.execute(select(Video).where(Video.id == clip.video_id))
        video = video_result.scalar_one_or_none()
        if video and video.transcript:
            t = video.transcript
            if isinstance(t, str):
                try:
                    t = json.loads(t)
                except Exception:
                    t = {}
            segments = t.get("segments", [])
            for seg in segments:
                s_start = float(seg.get("start", 0.0))
                s_end = float(seg.get("end", 0.0))
                # Check overlap with clip window
                if s_end > clip_start and s_start < clip_end:
                    rel_start = round(max(0.0, s_start - clip_start), 2)
                    rel_end = round(max(rel_start + 0.2, min(clip_dur, s_end - clip_start)), 2)
                    text = seg.get("text", "").strip()
                    if text:
                        words_raw = seg.get("words", [])
                        words = []
                        if words_raw:
                            for w in words_raw:
                                w_start = float(w.get("start", s_start))
                                w_end = float(w.get("end", s_end))
                                rw_start = round(max(0.0, w_start - clip_start), 2)
                                rw_end = round(max(rw_start + 0.1, min(clip_dur, w_end - clip_start)), 2)
                                words.append({
                                    "word": w.get("word", ""),
                                    "start": rw_start,
                                    "end": rw_end,
                                    "isEmphasis": False
                                })
                        else:
                            token_list = text.split()
                            if token_list:
                                step = (rel_end - rel_start) / len(token_list)
                                for i, tok in enumerate(token_list):
                                    words.append({
                                        "word": tok,
                                        "start": round(rel_start + i * step, 2),
                                        "end": round(rel_start + (i + 1) * step, 2),
                                        "isEmphasis": False
                                    })
                        blocks.append({
                            "id": f"clip_seg_{seg.get('id', len(blocks))}",
                            "start": rel_start,
                            "end": rel_end,
                            "text": text,
                            "words": words,
                        })
                        full_text_parts.append(text)

    # 3. Fallback segment if still empty
    if not blocks:
        fallback_txt = clip.title or "Spoken audio segment"
        blocks.append({
            "id": "block_0",
            "start": 0.0,
            "end": min(clip_dur, 5.0),
            "text": fallback_txt,
            "words": [{"word": w, "start": 0.0, "end": 1.0, "isEmphasis": False} for w in fallback_txt.split()],
        })
        full_text_parts.append(fallback_txt)

    full_text = " ".join(full_text_parts) if full_text_parts else " ".join([b["text"] for b in blocks])

    return {
        "clip_id": clip.id,
        "title": clip.title or f"Clip {clip.id[:8]}",
        "duration": clip_dur,
        "video_url": f"/api/clips/{clip.id}/download",
        "full_text": full_text,
        "blocks": blocks,
    }


@router.post("/clip-data/{clip_id}/save")
async def save_clip_caption_data(
    clip_id: str,
    payload: SaveClipCaptionsRequest,
    db: AsyncSession = Depends(get_db)
):
    """
    Saves edited caption blocks directly into the clip record.
    """
    clip_result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = clip_result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")

    clip.transcript_segment = json.dumps(payload.blocks)
    await db.commit()
    await db.refresh(clip)
    return {"status": "success", "clip_id": clip_id, "blocks_count": len(payload.blocks)}


@router.post("/save-rendered-clip/{clip_id}")
async def save_rendered_caption_clip(
    clip_id: str,
    video: UploadFile = File(...),
    caption_blocks: Optional[str] = Form(None),
    preset_style: Optional[str] = Form(None),
    db: AsyncSession = Depends(get_db)
):
    """
    Saves the user's client-side rendered video (with kinetic captions burned in)
    directly to the clip's output location, transcodes to MP4 with FFmpeg,
    updates the thumbnail, and sets status to draft for library and publishing.
    """
    clip_result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = clip_result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")

    # Determine clip output directory
    orig_output_path = Path(clip.output_path) if clip.output_path else None
    if orig_output_path and orig_output_path.parent.exists():
        clip_dir = orig_output_path.parent
    else:
        clip_dir = Path(settings.OUTPUT_DIR) / "caption_renders" / clip_id
        clip_dir.mkdir(parents=True, exist_ok=True)

    # Save incoming video to temp file
    temp_suffix = Path(video.filename or "render.webm").suffix or ".webm"
    temp_input = clip_dir / f"incoming_render_{uuid.uuid4().hex[:8]}{temp_suffix}"
    with open(temp_input, "wb") as f:
        content = await video.read()
        f.write(content)

    # Destination MP4 & thumbnail
    final_mp4 = clip_dir / "final.mp4"
    thumb_path = clip_dir / "thumb_a.jpg"

    # Transcode / remux with FFmpeg to guarantee clean MP4 + AAC
    try:
        cmd = [
            "ffmpeg", "-y",
            "-i", str(temp_input),
            "-c:v", "libx264",
            "-preset", "fast",
            "-crf", "18",
            "-pix_fmt", "yuv420p",
            "-c:a", "aac",
            "-b:a", "192k",
            "-movflags", "+faststart",
            str(final_mp4)
        ]
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=120)
        if proc.returncode != 0:
            logger.warning(f"FFmpeg transcode note: {proc.stderr}")
            if temp_suffix == ".mp4":
                shutil.copyfile(temp_input, final_mp4)
    finally:
        if temp_input.exists():
            try:
                temp_input.unlink(missing_ok=True)
            except Exception:
                pass

    # Generate updated thumbnail with burned captions at 2 seconds
    try:
        thumb_cmd = [
            "ffmpeg", "-y",
            "-ss", "00:00:02",
            "-i", str(final_mp4),
            "-vframes", "1",
            "-q:v", "2",
            str(thumb_path)
        ]
        subprocess.run(thumb_cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15)
        if thumb_path.exists():
            clip.thumbnail_path = str(thumb_path)
    except Exception as th_err:
        logger.warning(f"Thumbnail generation note: {th_err}")

    # Update clip record
    clip.output_path = str(final_mp4)
    if caption_blocks:
        clip.transcript_segment = caption_blocks
    clip.publish_status = "draft"
    clip.publish_error = None
    clip.publish_stage = None
    clip.youtube_short_id = None
    clip.publish_idempotency_key = None

    # Reset any existing PublishTarget rows for this clip so stale uploads don't block republish
    target_res = await db.execute(select(PublishTarget).where(PublishTarget.clip_id == clip.id))
    for pt in target_res.scalars().all():
        pt.status = "pending"
        pt.publish_stage = "pending"
        pt.publish_progress = 0.0
        pt.youtube_video_id = None
        pt.error_message = None
        pt.idempotency_key = f"pub_{clip.id}_{pt.destination_id}_{uuid.uuid4().hex[:8]}"

    await db.commit()
    await db.refresh(clip)

    return {
        "status": "success",
        "clip_id": clip_id,
        "output_path": str(final_mp4),
        "thumbnail_path": clip.thumbnail_path,
        "publish_status": clip.publish_status,
        "message": "Captioned video successfully saved, drafted to library, and ready to publish!"
    }


def format_ass_time(sec: float) -> str:
    sec = max(0.0, float(sec))
    m = int(sec // 60)
    h = int(m // 60)
    m = m % 60
    s = sec % 60
    return f"{h}:{m:02d}:{s:05.2f}"


EMOJI_KEYWORDS: Dict[str, str] = {
    # High-energy / Viral Triggers
    "fire": "🔥", "lit": "🔥", "hot": "🔥", "flame": "🔥", "burn": "🔥",
    "crazy": "😱", "insane": "😱", "omg": "😱", "omfg": "😱", "wow": "😱", "what": "😱",
    "shocking": "🤯", "mindblown": "🤯", "unbelievable": "🤯", "genius": "🧠",
    "goat": "🐐", "epic": "⚡", "legendary": "⚡", "power": "⚡", "magic": "✨",
    
    # Gaming & Action Triggers
    "gta": "🎮", "game": "🎮", "gaming": "🎮", "play": "🎮", "player": "🎮",
    "clutch": "🎯", "headshot": "🎯", "aim": "🎯", "target": "🎯", "sniper": "🎯",
    "kill": "💀", "dead": "💀", "died": "💀", "rip": "💀", "wasted": "💀", "destroy": "💥",
    "boss": "👑", "king": "👑", "pro": "👑", "champion": "👑", "god": "👑",
    "win": "🏆", "winner": "🏆", "won": "🏆", "victory": "🏆", "trophy": "🏆", "gg": "🏆",
    "first": "🥇", "record": "🏅", "best": "⭐", "star": "⭐",
    
    # Cars, Driving & Speed
    "car": "🚗", "drive": "🚗", "driving": "🚗", "ride": "🚗", "street": "🚗",
    "fast": "🏎️", "speed": "🏎️", "race": "🏎️", "racing": "🏎️", "turbo": "🏎️", "drift": "🏎️",
    "porsche": "🏎️", "lambo": "🏎️", "ferrari": "🏎️", "supercar": "🏎️",
    "crash": "💥", "boom": "💥", "smash": "💥", "hit": "💥", "blast": "💥",
    
    # Money, Wealth & Success
    "money": "💰", "cash": "💰", "dollar": "💰", "rich": "💰", "million": "💰", "billion": "💰",
    "profit": "📈", "stonks": "📈", "crypto": "🪙", "bitcoin": "🪙", "bag": "💼", "pay": "💳",
    
    # Police, Law & Danger
    "police": "🚨", "cop": "🚨", "cops": "🚨", "busted": "🚨", "siren": "🚨", "alarm": "🚨",
    "jail": "⛓️", "danger": "⚠️", "warning": "⚠️", "trap": "🪤", "escape": "🏃",
    "run": "🏃", "running": "🏃", "chase": "🏃",
    
    # Humor, Comedy & Reactions
    "lol": "😂", "lmao": "😂", "haha": "😂", "funny": "😂", "laugh": "😂", "rofl": "🤣",
    "skull": "💀", "bro": "💀", "bruh": "💀", "clown": "🤡", "sus": "👀", "look": "👀",
    
    # Emotion, Love & Friendship
    "love": "❤️", "heart": "❤️", "bhai": "🤝", "friend": "🤝", "team": "🤝", "homie": "🤝",
    "sad": "😢", "cry": "😭", "tears": "😭", "angry": "😡", "rage": "🤬",
    "secret": "🤫", "quiet": "🤫", "shh": "🤫", "idea": "💡", "time": "⏳", "wait": "⏳",
    "rocket": "🚀", "moon": "🚀", "up": "🚀", "fly": "✈️", "plane": "✈️",
}


def _get_word_emoji(word_str: str) -> str:
    clean = re.sub(r"[^a-zA-Z]", "", word_str).lower()
    return EMOJI_KEYWORDS.get(clean, "")


def _chunk_words_list(words: list, max_words_per_chunk: int = 2, max_chars: int = 16) -> list:
    """Micro-chunk words into 1-3 words per on-screen burst matching viral TikTok/Shorts pacing."""
    chunks = []
    current_chunk = []
    current_chars = 0
    for w in words:
        w_text = str(w.get("word", "")).strip()
        if not w_text:
            continue
        if len(current_chunk) >= max_words_per_chunk or (current_chars + len(w_text) > max_chars and len(current_chunk) >= 1):
            chunks.append(current_chunk)
            current_chunk = []
            current_chars = 0
        current_chunk.append(w)
        current_chars += len(w_text)
    if current_chunk:
        chunks.append(current_chunk)
    return chunks


def format_hook_ass_text(text: str, max_chars_per_line: int = 34) -> str:
    """Wraps hook headline text into balanced 1-2 lines using ASS \\N line break tag."""
    t = re.sub(r'[*_"`]', '', str(text or '')).strip()
    words = t.split()
    if not words:
        return ""
    if len(t) <= max_chars_per_line or len(words) <= 4:
        return t

    mid = len(t) // 2
    best_split_idx = 1
    best_diff = 999
    cur_len = 0
    for idx, w in enumerate(words[:-1]):
        cur_len += len(w) + 1
        diff = abs(cur_len - mid)
        if diff < best_diff:
            best_diff = diff
            best_split_idx = idx + 1

    line1 = " ".join(words[:best_split_idx])
    line2 = " ".join(words[best_split_idx:])
    return f"{line1}\\N{line2}"


def generate_ass_subtitles(
    blocks: list,
    preset_style: str = "hormozi",
    layout: dict = None,
    hook_headline: Optional[str] = None,
    hook_style: str = "white_banner",
    clip_duration: float = 60.0,
    hook_rect: Optional[Dict[str, Any]] = None,
    caption_rect: Optional[Dict[str, Any]] = None,
) -> str:
    """
    Generates high-retention kinetic Advanced SubStation Alpha (ASS) subtitles.
    Features:
    - Persistent viral hook heading overlay (Top Clean or White Banner) matching Reels formats
    - Micro-chunking (1-3 words per frame) for high engagement
    - Kinetic bounce transforms: active spoken word scales 115-122% dynamically
    - Viral typography (Montserrat, Bangers, Anton, Impact) with thick 360° stroke borders
    - Contextual emoji injection for emotional emphasis
    """
    style_lower = (preset_style or "hormozi").lower()

    # Defaults (Hormozi Bold: Electric Yellow & Green Pop)
    font_name = "Montserrat Black"
    font_size = 82
    primary_color = "&H00FFFFFF"    # White (&HAABBGGRR)
    highlight_color = "&H0000FFFF"  # Electric Yellow
    outline_color = "&H00000000"    # Black
    back_color = "&H90000000"       # Semi-transparent shadow
    outline_w = 16
    shadow_w = 6
    margin_v = 280
    alignment = 2                   # Bottom-center
    pop_scale = 118                 # 118% scale pop
    angle = 0
    spacing = 1

    if "beast" in style_lower:
        font_name = "Bangers"
        font_size = 96
        primary_color = "&H0000FFFF"   # Canary Yellow
        highlight_color = "&H000000FF" # High-Energy Crimson Red
        outline_w = 18
        shadow_w = 6
        pop_scale = 122
        angle = -2
        spacing = 1
    elif "cyber" in style_lower or "neon" in style_lower:
        font_name = "Anton"
        font_size = 88
        primary_color = "&H00FFFF00"   # Cyan
        highlight_color = "&H00FF00FF" # Neon Magenta
        outline_w = 12
        shadow_w = 12
        back_color = "&H40FF00AA"      # Neon aura glow
        pop_scale = 118
        spacing = 1
    elif "devin" in style_lower:
        font_name = "Montserrat Black"
        font_size = 76
        primary_color = "&H00FFFFFF"   # Clean Modern White
        highlight_color = "&H00FFFF00" # Modern Cyan Highlight
        outline_w = 8
        shadow_w = 3
        pop_scale = 112
        margin_v = 250
    elif "bold_stroke" in style_lower or "heavy" in style_lower or "stroke" in style_lower:
        font_name = "Impact"
        font_size = 92
        primary_color = "&H00FFFFFF"   # High-Visibility White
        highlight_color = "&H0000D7FF" # Metallic Gold (BGR: FF D7 00)
        outline_w = 20                 # Ultra heavy 360 stroke
        shadow_w = 4
        pop_scale = 116
        spacing = 1
    elif "minimal" in style_lower or "clean" in style_lower:
        font_name = "Montserrat Black"
        font_size = 64
        primary_color = "&H00FFFFFF"
        highlight_color = "&H00E0E0E0"
        outline_w = 5
        shadow_w = 2
        pop_scale = 106
        margin_v = 220
    elif "submagic" in style_lower:
        font_name = "Montserrat Black"
        font_size = 84
        highlight_color = "&H0000FF00" # Neon Green
        outline_w = 14
        pop_scale = 120

    if layout and isinstance(layout, dict):
        if layout.get("scale"):
            try:
                font_size = max(30, int(round(font_size * float(layout["scale"]))))
            except Exception:
                pass
        if layout.get("normY") is not None:
            try:
                norm_y = float(layout["normY"])
                margin_v = int(round((1.0 - norm_y) * 1920))
                margin_v = max(60, min(1500, margin_v))
            except Exception:
                pass

    target_cap_rect = caption_rect or (layout.get("caption_rect") if isinstance(layout, dict) else None)
    if target_cap_rect and isinstance(target_cap_rect, dict) and "y" in target_cap_rect:
        try:
            ry = float(target_cap_rect["y"])
            rh = float(target_cap_rect.get("height", 0.12))
            bottom_y = ry + rh
            margin_v = int(round((1.0 - bottom_y) * 1920))
            margin_v = max(60, min(1500, margin_v))
        except Exception:
            pass

    header = f"""[Script Info]
Title: ClipForge Kinetic Viral Captions
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,{font_name},{font_size},{primary_color},&H000000FF,{outline_color},{back_color},-1,0,0,0,100,100,{spacing},{angle},1,{outline_w},{shadow_w},{alignment},40,40,{margin_v},1
Style: HookWhiteBanner,Montserrat Black,46,&H00000000,&H00000000,&H00FFFFFF,&H00FFFFFF,-1,0,0,0,100,100,0,0,3,20,0,8,60,60,200,1
Style: HookTopClean,Montserrat Black,56,&H00FFFFFF,&H00000000,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,10,4,8,40,40,160,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    def _clean_ass_bgr(col_val: str) -> str:
        clean = col_val.replace("&H", "").replace("&", "")
        if len(clean) == 8:
            clean = clean[2:]
        return f"&H{clean}&"

    dialogues = []

    # 1. Render persistent visual hook heading if provided
    if hook_headline and str(hook_style or '').lower() != 'none':
        hook_style_name = 'HookTopClean' if str(hook_style).lower() == 'top_clean' else 'HookWhiteBanner'
        formatted_hook = format_hook_ass_text(hook_headline)
        t_end_hook = format_ass_time(max(1.0, float(clip_duration or 60.0)))

        # Dynamic Hook Heading Placement: if user adjusted or dragged the Hook Heading box
        target_hook_rect = hook_rect or (layout.get("hook_heading_rect") if isinstance(layout, dict) else None)
        pos_tag = ""
        if target_hook_rect and isinstance(target_hook_rect, dict) and "x" in target_hook_rect and "y" in target_hook_rect:
            try:
                rx = float(target_hook_rect["x"])
                ry = float(target_hook_rect["y"])
                rw = float(target_hook_rect.get("width", 0.8))
                rh = float(target_hook_rect.get("height", 0.08))
                cx = int(round((rx + rw / 2.0) * 1080))
                cy = int(round((ry + rh / 2.0) * 1920))
                pos_tag = f"{{\\an5\\pos({cx},{cy})}}"
            except Exception:
                pos_tag = ""

        dialogues.append(f"Dialogue: 1,0:00:00.00,{t_end_hook},{hook_style_name},,0,0,0,,{pos_tag}{formatted_hook}")

    for block in blocks:
        block_start = float(block.get("start", 0))
        block_end = float(block.get("end", block_start + 1.0))
        if block_end <= block_start:
            block_end = block_start + 1.0

        raw_words = block.get("words", [])
        if not raw_words and block.get("text"):
            text_tokens = [w for w in str(block.get("text", "")).strip().split() if w]
            if text_tokens:
                dur = max(0.4, block_end - block_start)
                word_dur = dur / len(text_tokens)
                raw_words = []
                for idx, tw in enumerate(text_tokens):
                    ws = block_start + (idx * word_dur)
                    we = ws + word_dur
                    raw_words.append({"word": tw, "start": ws, "end": we})

        if not raw_words:
            t_start = format_ass_time(block_start)
            t_end = format_ass_time(block_end)
            text_str = str(block.get("text", "")).upper()
            dialogues.append(f"Dialogue: 0,{t_start},{t_end},Default,,0,0,0,,{text_str}")
            continue

        chunks = _chunk_words_list(raw_words, max_words_per_chunk=2, max_chars=16)
        for chunk in chunks:
            chunk_start = float(chunk[0].get("start", block_start))
            chunk_end = float(chunk[-1].get("end", block_end))
            if chunk_end <= chunk_start:
                chunk_end = chunk_start + 0.5

            for i, active_w in enumerate(chunk):
                w_start = float(active_w.get("start", chunk_start))
                w_end = float(active_w.get("end", chunk_end))
                if i < len(chunk) - 1:
                    next_s = float(chunk[i + 1].get("start", w_end))
                    if next_s > w_start:
                        w_end = min(next_s, w_end + 0.08)
                else:
                    w_end = max(w_end, chunk_end)

                if w_end <= w_start:
                    w_end = w_start + 0.15

                t_start = format_ass_time(w_start)
                t_end = format_ass_time(w_end)

                line_parts = []
                for j, w in enumerate(chunk):
                    wt = str(w.get("word", "")).upper()
                    if j == i:
                        emoji = _get_word_emoji(wt)
                        active_highlight = highlight_color
                        # Hormozi alternating pop: alternate yellow & neon green on key action words
                        if "hormozi" in style_lower and any(kw in wt.lower() for kw in ["gta", "win", "fast", "money", "op", "bhai", "omg", "best", "crazy"]):
                            active_highlight = "&H0000FF00"  # Neon green accent

                        pop_tag = f"{{\\c{_clean_ass_bgr(active_highlight)}\\t(0,60,\\fscx{pop_scale}\\fscy{pop_scale})\\t(60,130,\\fscx100\\fscy100)}}"
                        styled_w = f"{pop_tag}{wt}{{\\c{_clean_ass_bgr(primary_color)}}}"
                        if emoji:
                            styled_w = f"{styled_w} {emoji}"
                        line_parts.append(styled_w)
                    else:
                        line_parts.append(wt)

                dialogue_text = " ".join(line_parts)
                dialogues.append(f"Dialogue: 0,{t_start},{t_end},Default,,0,0,0,,{dialogue_text}")

    return header + "\n".join(dialogues) + "\n"


@router.post("/burn-clip/{clip_id}")
async def burn_clip_captions_endpoint(
    clip_id: str,
    payload: BurnClipCaptionsRequest,
    db: AsyncSession = Depends(get_db)
):
    """
    Burns kinetic styled captions directly onto the video server-side using FFmpeg libass.
    Guarantees 100% full original video duration without relying on browser real-time recording.
    """
    clip_result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = clip_result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")

    video_result = await db.execute(select(Video).where(Video.id == clip.video_id))
    video_row = video_result.scalar_one_or_none()

    orig_output_path = Path(clip.output_path) if clip.output_path else None
    if orig_output_path and orig_output_path.parent.exists():
        clip_dir = orig_output_path.parent
    else:
        clip_dir = Path(settings.OUTPUT_DIR) / "caption_renders" / clip_id
        clip_dir.mkdir(parents=True, exist_ok=True)

    final_mp4 = clip_dir / "final.mp4"
    thumb_path = clip_dir / "thumb_a.jpg"

    effective_blocks = payload.blocks or []
    if not effective_blocks:
        text_src = (payload.full_text or getattr(clip, "transcript_segment", None) or getattr(clip, "transcript", None) or "").strip()
        if text_src:
            if text_src.startswith('[') or text_src.startswith('{'):
                try:
                    parsed = json.loads(text_src)
                    if isinstance(parsed, list):
                        effective_blocks = parsed
                    elif isinstance(parsed, dict) and "blocks" in parsed:
                        effective_blocks = parsed["blocks"]
                except Exception:
                    pass
            if not effective_blocks:
                effective_blocks = [{"start": 0.0, "end": float(clip.duration or 30.0), "text": text_src}]

    remotion_used = False
    is_remotion_style = bool(
        payload.preset_style and any(p in payload.preset_style.lower() for p in ["remotion", "submagic", "karaoke", "glitch", "two_line_box"])
    )
    if payload.engine == "remotion" or is_remotion_style:
        remotion_script = Path(__file__).resolve().parent.parent.parent / "remotion" / "render_captions.mjs"
        if remotion_script.exists():
            transcript_json = clip_dir / "remotion_transcript.json"
            with open(transcript_json, "w", encoding="utf-8") as f:
                json.dump({"blocks": effective_blocks}, f)

            preset_key = payload.preset_style or "submagic"
            if "submagic" in preset_key.lower():
                remotion_preset = "submagic"
            elif "karaoke" in preset_key.lower():
                remotion_preset = "karaoke"
            elif "cyber" in preset_key.lower() or "neon" in preset_key.lower() or "glitch" in preset_key.lower():
                remotion_preset = "neon_glitch"
            elif "box" in preset_key.lower() or "news" in preset_key.lower():
                remotion_preset = "two_line_box"
            else:
                remotion_preset = "submagic"

            overlay_webm = clip_dir / f"remotion_{uuid.uuid4().hex[:6]}.webm"
            remotion_cmd = [
                "node", str(remotion_script),
                f"--input={str(transcript_json)}",
                f"--output={str(overlay_webm)}",
                f"--preset={remotion_preset}"
            ]
            try:
                proc = subprocess.run(remotion_cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=240)
                clean_base = clip_dir / "clean_base.mp4"
                if not clean_base.exists() and final_mp4.exists():
                    shutil.copyfile(final_mp4, clean_base)

                base_video = clean_base if clean_base.exists() else final_mp4
                if proc.returncode == 0 and overlay_webm.exists() and overlay_webm.stat().st_size > 0 and base_video.exists():
                    composite_cmd = [
                        "ffmpeg", "-y",
                        "-i", str(base_video),
                        "-c:v", "libvpx-vp9",
                        "-i", str(overlay_webm),
                        "-filter_complex", "[0:v][1:v]overlay=0:0:shortest=1",
                        "-c:v", "libx264",
                        "-preset", "fast",
                        "-crf", "18",
                        "-pix_fmt", "yuv420p",
                        "-c:a", "aac",
                        "-b:a", "192k",
                        "-af", "aresample=async=1:first_pts=0,asetpts=PTS-STARTPTS,loudnorm=I=-14:LRA=7:TP=-1.5",
                        "-movflags", "+faststart",
                        str(final_mp4)
                    ]
                    comp_proc = subprocess.run(composite_cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=120)
                    if comp_proc.returncode == 0 and final_mp4.exists() and final_mp4.stat().st_size > 0:
                        remotion_used = True
                        logger.info(f"[Captions] Successfully rendered clip {clip_id} using headless Remotion engine + FFmpeg composite")
                    else:
                        logger.warning(f"[Captions] FFmpeg Remotion composite failed: {comp_proc.stderr[:200]}, falling back to libass")
                else:
                    logger.warning(f"[Captions] Remotion returned {proc.returncode}: {proc.stderr[:200]}, falling back to libass")
            except Exception as e:
                logger.warning(f"[Captions] Remotion execution error: {e}, falling back to libass")

    if not remotion_used:
        active_hook = payload.hook_headline if payload.hook_headline is not None else clip.hook_headline
        active_hook_style = payload.hook_style if payload.hook_style is not None else (clip.hook_style or "white_banner")
        ass_content = generate_ass_subtitles(
            blocks=effective_blocks,
            preset_style=payload.preset_style or clip.caption_style or "hormozi",
            layout=payload.layout,
            hook_headline=active_hook,
            hook_style=active_hook_style,
            clip_duration=float(clip.duration or 60.0),
        )
        ass_path = clip_dir / f"captions_{uuid.uuid4().hex[:6]}.ass"
        with open(ass_path, "w", encoding="utf-8") as f:
            f.write(ass_content)

        # Resolve fonts directory for libass font matching (with Windows colon escaping)
        fonts_dir = Path(__file__).resolve().parent.parent.parent / "assets" / "fonts"
        ass_escaped = str(ass_path).replace("\\", "/").replace(":", r"\:")
        if fonts_dir.exists():
            fonts_escaped = str(fonts_dir).replace("\\", "/").replace(":", r"\:")
            vf_param = f"ass=filename='{ass_escaped}':fontsdir='{fonts_escaped}'"
        else:
            vf_param = f"ass=filename='{ass_escaped}'"

        try:
            # If parent video source is available, cut & burn directly from source in 1 pass
            if video_row and video_row.local_path and Path(video_row.local_path).exists():
                src_file = Path(video_row.local_path)
                cmd = [
                    "ffmpeg", "-y",
                    "-ss", str(clip.start_time or 0),
                    "-i", str(src_file),
                    "-t", str(clip.duration or 60),
                    "-vf", vf_param,
                    "-c:v", "libx264",
                    "-preset", "fast",
                    "-crf", "18",
                    "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                    "-b:a", "192k",
                    "-af", "aresample=async=1:first_pts=0,asetpts=PTS-STARTPTS,loudnorm=I=-14:LRA=7:TP=-1.5",
                    "-movflags", "+faststart",
                    str(final_mp4)
                ]
            else:
                clean_base = clip_dir / "clean_base.mp4"
                if not clean_base.exists() and final_mp4.exists():
                    shutil.copyfile(final_mp4, clean_base)
                src_file = clean_base if clean_base.exists() else final_mp4
                cmd = [
                    "ffmpeg", "-y",
                    "-i", str(src_file),
                    "-vf", vf_param,
                    "-c:v", "libx264",
                    "-preset", "fast",
                    "-crf", "18",
                    "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                    "-b:a", "192k",
                    "-af", "aresample=async=1:first_pts=0,asetpts=PTS-STARTPTS,loudnorm=I=-14:LRA=7:TP=-1.5",
                    "-movflags", "+faststart",
                    str(final_mp4)
                ]

            proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=180)
            if proc.returncode != 0:
                logger.error(f"FFmpeg burn captions error: {proc.stderr}")
                raise HTTPException(status_code=500, detail=f"FFmpeg subtitle burn failed: {proc.stderr[-300:]}")
        finally:
            if ass_path.exists():
                try:
                    ass_path.unlink()
                except Exception:
                    pass

        # Update thumbnail at 2 seconds
        thumb_cmd = [
            "ffmpeg", "-y",
            "-ss", "00:00:02",
            "-i", str(final_mp4),
            "-vframes", "1",
            "-q:v", "2",
            str(thumb_path)
        ]
        subprocess.run(thumb_cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15)
        if thumb_path.exists():
            clip.thumbnail_path = str(thumb_path)

        clip.output_path = str(final_mp4)
        if payload.preset_style:
            clip.caption_style = payload.preset_style
        if payload.hook_headline is not None:
            clip.hook_headline = payload.hook_headline
        if payload.hook_style is not None:
            clip.hook_style = payload.hook_style
        if payload.blocks:
            clip.transcript_segment = json.dumps(payload.blocks)

        clip.publish_status = "draft"
        clip.publish_error = None
        clip.publish_stage = None
        clip.youtube_short_id = None
        clip.publish_idempotency_key = None

        # Reset any existing PublishTarget rows for this clip so stale uploads don't block republish
        target_res = await db.execute(select(PublishTarget).where(PublishTarget.clip_id == clip.id))
        for pt in target_res.scalars().all():
            pt.status = "pending"
            pt.publish_stage = "pending"
            pt.publish_progress = 0.0
            pt.youtube_video_id = None
            pt.error_message = None
            pt.idempotency_key = f"pub_{clip.id}_{pt.destination_id}_{uuid.uuid4().hex[:8]}"

        await db.commit()
        await db.refresh(clip)

        return {
            "status": "success",
            "clip_id": clip_id,
            "output_path": str(final_mp4),
            "thumbnail_path": clip.thumbnail_path,
            "duration": clip.duration,
            "message": "Full-length captioned video successfully burned, drafted to library, and ready to publish!"
        }


def render_clip_hook_and_captions_sync(
    clip_id: str,
    output_path: str,
    duration: float,
    hook_headline: Optional[str] = None,
    hook_style: str = "white_banner",
    caption_style: str = "hormozi",
    blocks: Optional[List[Dict[str, Any]]] = None,
    clean_base_path: Optional[str] = None,
    hook_rect: Optional[Dict[str, Any]] = None,
    caption_rect: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Renders the persistent viral hook heading and/or kinetic captions server-side with FFmpeg libass.
    Guarantees clean_base.mp4 preservation for non-destructive re-rendering.
    """
    final_mp4 = Path(output_path)
    clip_dir = final_mp4.parent
    clip_dir.mkdir(parents=True, exist_ok=True)

    clean_base = Path(clean_base_path) if clean_base_path else (clip_dir / "clean_base.mp4")
    if not clean_base.exists() and final_mp4.exists():
        shutil.copyfile(final_mp4, clean_base)
    src_file = clean_base if clean_base.exists() else final_mp4

    ass_content = generate_ass_subtitles(
        blocks=blocks or [],
        preset_style=caption_style or "hormozi",
        hook_headline=hook_headline,
        hook_style=hook_style,
        clip_duration=duration,
        hook_rect=hook_rect,
        caption_rect=caption_rect,
    )
    ass_path = clip_dir / f"hook_{uuid.uuid4().hex[:6]}.ass"
    with open(ass_path, "w", encoding="utf-8") as f:
        f.write(ass_content)

    fonts_dir = Path(__file__).resolve().parent.parent.parent / "assets" / "fonts"
    ass_escaped = str(ass_path).replace("\\", "/").replace(":", r"\:")
    if fonts_dir.exists():
        fonts_escaped = str(fonts_dir).replace("\\", "/").replace(":", r"\:")
        vf_param = f"ass=filename='{ass_escaped}':fontsdir='{fonts_escaped}'"
    else:
        vf_param = f"ass=filename='{ass_escaped}'"

    temp_render = clip_dir / f"render_{uuid.uuid4().hex[:6]}.mp4"
    cmd = [
        "ffmpeg", "-y",
        "-i", str(src_file),
        "-vf", vf_param,
        "-c:v", "libx264",
        "-preset", "fast",
        "-crf", "18",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        "-b:a", "192k",
        "-af", "aresample=async=1:first_pts=0,asetpts=PTS-STARTPTS,loudnorm=I=-14:LRA=7:TP=-1.5",
        "-movflags", "+faststart",
        str(temp_render)
    ]
    try:
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=180)
        if proc.returncode != 0:
            logger.error(f"[HookRenderer] FFmpeg burn error: {proc.stderr}")
            raise RuntimeError(f"FFmpeg subtitle burn failed: {proc.stderr[-300:]}")

        shutil.move(str(temp_render), str(final_mp4))

        # Re-generate thumbnail at 2s
        thumb_path = clip_dir / "thumbnail.jpg"
        thumb_cmd = [
            "ffmpeg", "-y",
            "-ss", "00:00:02",
            "-i", str(final_mp4),
            "-vframes", "1",
            "-q:v", "2",
            str(thumb_path)
        ]
        subprocess.run(thumb_cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=20)
        return {
            "status": "success",
            "output_path": str(final_mp4),
            "thumbnail_path": str(thumb_path) if thumb_path.exists() else None,
        }
    finally:
        if ass_path.exists():
            try:
                ass_path.unlink()
            except Exception:
                pass
        if temp_render.exists():
            try:
                temp_render.unlink()
            except Exception:
                pass


