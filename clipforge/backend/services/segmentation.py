"""
backend/services/segmentation.py
================================
Deterministic video segmentation strategies for ClipForge.
Supports fixed target duration splitting and equal division clip count splitting.
"""
import math
import logging
import re
from typing import List, Dict, Any, Optional

logger = logging.getLogger(__name__)

MAX_EQUAL_SPLIT_CLIPS = 120  # Informational reference limit
DISALLOWED_SETUP_CONJUNCTIONS = {"and", "but", "so", "or"}


def _reconstruct_sentence_units(segments: list[dict]) -> list[dict]:
    """
    Reconstruct coherent sentence units from transcript segments and word timestamps
    using terminal punctuation ('.', '!', '?').
    """
    if not segments:
        return []

    sentences = []
    # Check if word-level timestamps are present
    has_words = any("words" in s and s["words"] for s in segments)

    if has_words:
        all_words = []
        for s in segments:
            for w in s.get("words", []):
                all_words.append(w)

        current_words = []
        for w in all_words:
            w_text = w.get("word", "").strip()
            if not w_text:
                continue
            current_words.append(w)
            if re.search(r'[.!?]["\']?$', w_text):
                sent_text = " ".join(item.get("word", "").strip() for item in current_words)
                s_start = float(current_words[0].get("start", 0.0))
                s_end = float(current_words[-1].get("end", s_start + 1.0))
                sentences.append({
                    "text": sent_text,
                    "start": s_start,
                    "end": max(s_end, s_start + 0.1),
                })
                current_words = []
        if current_words:
            sent_text = " ".join(item.get("word", "").strip() for item in current_words)
            s_start = float(current_words[0].get("start", 0.0))
            s_end = float(current_words[-1].get("end", s_start + 1.0))
            sentences.append({
                "text": sent_text,
                "start": s_start,
                "end": max(s_end, s_start + 0.1),
            })
    else:
        # Segment-level text reconstruction
        curr_text_parts = []
        curr_start = None
        curr_end = None

        for seg in segments:
            seg_text = seg.get("text", "").strip()
            if not seg_text:
                continue
            s_start = float(seg.get("start", 0.0))
            s_end = float(seg.get("end", s_start + 1.0))

            tokens = re.split(r'((?<=[.!?])\s+)', seg_text)
            if len(tokens) == 1:
                if curr_start is None:
                    curr_start = s_start
                curr_end = s_end
                curr_text_parts.append(seg_text)
                if re.search(r'[.!?]["\']?$', seg_text):
                    sentences.append({
                        "text": " ".join(curr_text_parts),
                        "start": curr_start,
                        "end": curr_end
                    })
                    curr_text_parts = []
                    curr_start = None
            else:
                total_chars = max(1, len(seg_text))
                accum_chars = 0
                for part in tokens:
                    if not part.strip():
                        continue
                    if curr_start is None:
                        curr_start = s_start + (accum_chars / total_chars) * (s_end - s_start)
                    accum_chars += len(part)
                    curr_text_parts.append(part)
                    if re.search(r'[.!?]["\']?$', part):
                        part_end = s_start + (accum_chars / total_chars) * (s_end - s_start)
                        sentences.append({
                            "text": " ".join(curr_text_parts),
                            "start": curr_start,
                            "end": max(part_end, curr_start + 0.1)
                        })
                        curr_text_parts = []
                        curr_start = None

        if curr_text_parts and curr_start is not None:
            sentences.append({
                "text": " ".join(curr_text_parts),
                "start": curr_start,
                "end": curr_end if curr_end is not None else curr_start + 1.0
            })

    if not sentences and segments:
        for seg in segments:
            seg_text = seg.get("text", "").strip()
            if seg_text:
                s_start = float(seg.get("start", 0.0))
                s_end = float(seg.get("end", s_start + 1.0))
                sentences.append({
                    "text": seg_text,
                    "start": s_start,
                    "end": max(s_end, s_start + 0.1)
                })

    # Classify narrative roles on each sentence
    for sent in sentences:
        clean_lead = re.sub(r'^[^\w]+', '', sent["text"]).strip()
        first_token = clean_lead.split()[0].lower() if clean_lead.split() else ""
        sent["can_be_setup"] = first_token not in DISALLOWED_SETUP_CONJUNCTIONS
        
        # Narrative role heuristics
        if sent["can_be_setup"] and (sent["text"].strip().endswith("?") or any(sent["text"].lower().startswith(q) for q in ("why", "how", "what", "who", "when", "imagine", "have you", "did you", "the truth", "here is"))):
            sent["narrative_role"] = "setup"
        elif sent["text"].strip().endswith("!") or any(sent["text"].lower().startswith(p) for p in ("finally", "in the end", "that's why", "turns out", "so basically", "the result", "boom")):
            sent["narrative_role"] = "payoff"
        else:
            sent["narrative_role"] = "buildup"

    return sentences


def generate_semantic_story_arcs(
    segments: list[dict],
    min_dur: float = 15.0,
    max_dur: float = 60.0
) -> list[dict]:
    """
    Construct narrative story-arc candidate windows from transcript segments.

    1. Reconstruct coherent sentence units from transcript segments/words
       using terminal punctuation ('.', '!', '?') and word timestamps.
    2. Classify narrative roles (Setup, Build-up, Payoff).
       Sentences beginning with coordinating conjunctions ("and", "but", "so", "or")
       are strictly disallowed as Setup start boundaries.
    3. Form candidate narrative story-arc windows covering Setup -> Build-up -> Payoff
       within [min_dur, max_dur].

    Returns:
        List of candidate narrative story-arc dicts with start, end, duration, text,
        setup, payoff, buildup, narrative_structure, story_arc=True.
    """
    if not segments:
        return []

    sentences = _reconstruct_sentence_units(segments)
    if not sentences:
        return []

    candidates = []
    num_s = len(sentences)

    for i in range(num_s):
        if not sentences[i].get("can_be_setup", True):
            continue

        setup_text = sentences[i]["text"]
        w_start = sentences[i]["start"]

        for j in range(i, num_s):
            w_end = sentences[j]["end"]
            duration = w_end - w_start

            if duration > max_dur:
                break

            if duration >= min_dur:
                payoff_text = sentences[j]["text"]
                buildup_sentences = [sentences[k]["text"] for k in range(i + 1, j)]
                buildup_text = " ".join(buildup_sentences).strip()

                arc_text = " ".join(sentences[k]["text"] for k in range(i, j + 1)).strip()

                if j > i + 1:
                    narrative_structure = "Setup -> Build-up -> Payoff"
                elif j > i:
                    narrative_structure = "Setup -> Payoff"
                else:
                    narrative_structure = "Setup / Complete Arc"

                candidates.append({
                    "start": round(w_start, 3),
                    "end": round(w_end, 3),
                    "duration": round(duration, 3),
                    "text": arc_text,
                    "setup": setup_text,
                    "payoff": payoff_text,
                    "buildup": buildup_text,
                    "narrative_structure": narrative_structure,
                    "story_arc": True,
                    "source": "semantic_story_arc"
                })

    # Robust fallback: If strict conjunction filtering produced no candidate arcs
    # but transcript duration is sufficient, generate candidate windows covering available sentences
    if not candidates and num_s > 0:
        for i in range(num_s):
            w_start = sentences[i]["start"]
            for j in range(i, num_s):
                w_end = sentences[j]["end"]
                duration = w_end - w_start
                if duration > max_dur:
                    break
                if duration >= min_dur:
                    arc_text = " ".join(sentences[k]["text"] for k in range(i, j + 1)).strip()
                    candidates.append({
                        "start": round(w_start, 3),
                        "end": round(w_end, 3),
                        "duration": round(duration, 3),
                        "text": arc_text,
                        "setup": sentences[i]["text"],
                        "payoff": sentences[j]["text"],
                        "buildup": " ".join(sentences[k]["text"] for k in range(i + 1, j)).strip(),
                        "narrative_structure": "Setup -> Payoff",
                        "story_arc": True,
                        "source": "semantic_story_arc"
                    })

    return candidates



def generate_equal_splits(
    video_duration: float,
    num_clips: int | None = None,
    target_duration: float | None = None,
    max_clip_duration: float | None = None,
) -> list[dict]:
    """
    Compute deterministic equal-length split boundaries covering the entire source video.

    Semantics (Definitive Equal Splits Specification):
    1. Validation:
       - video_duration must be positive, non-zero, and finite (raises ValueError).
       - In Equal Splits mode (target_duration or max_clip_duration provided):
         * Duration limit Lmax is mandatory, must be numeric, strictly positive (> 0), and finite.
         * A missing, None, zero, negative, NaN, or infinite duration limit cleanly raises ValueError.
         * A missing duration must NEVER silently produce three clips or fall back to a default count.
         * A manually supplied num_clips is completely ignored when target duration is specified.
       - In manual division mode (when target duration is omitted and num_clips is explicitly supplied):
         * num_clips must be a positive integer (raises ValueError if <= 0 or non-integer).
         * Divides total video duration evenly into N = num_clips equal segments.
       - If NEITHER target_duration NOR num_clips is provided:
         * Cleanly raises ValueError: Missing maximum clip duration. No default fallback is permitted.

    2. Equal Splits Formula:
       - N = max(1, math.ceil(D / Lmax))
       - If D <= Lmax, N = 1 (one clip covering the entire source video).
       - The actual clip duration for every generated clip is:
           actual_clip_duration = D / N
         This guarantees that actual_clip_duration <= Lmax.
       - The complete source timeline is partitioned into exactly N contiguous, equal-duration intervals:
           start_i = i * (D / N)
           end_i = (i + 1) * (D / N)   [with end_(N-1) = D exactly]
           duration_i = end_i - start_i
       - Guarantees:
           start_0 == 0.0
           end_(N-1) == D
           end_i == start_(i+1) (zero gaps, zero overlaps)
           sum(duration_i) == D (100% full coverage, zero discarded footage)
           Every clip has identical duration D / N (no shortened remainder clip).

    Returns:
        List of candidate segment dicts with start, end, duration, score=1.0, title, etc.
    """
    if video_duration is None:
        raise ValueError("Video duration is required, got None")
    try:
        vid_dur = float(video_duration)
    except (ValueError, TypeError) as exc:
        raise ValueError(f"Video duration must be a numeric value, got {video_duration}") from exc

    if not math.isfinite(vid_dur) or vid_dur <= 0:
        raise ValueError(f"Video duration must be strictly positive and finite, got {video_duration}")

    # Resolve effective duration limit (Lmax)
    eff_target = target_duration if target_duration is not None else max_clip_duration

    if eff_target is not None:
        try:
            target_dur = float(eff_target)
        except (ValueError, TypeError) as exc:
            raise ValueError(f"Target duration must be a numeric value, got {eff_target}") from exc

        if not math.isfinite(target_dur) or target_dur <= 0:
            raise ValueError(f"Target/maximum clip duration must be strictly positive and finite, got {eff_target}")

        # Equal Splits mode:
        # N = ceil(D / Lmax)
        # If D <= Lmax, N = 1
        # Any supplied num_clips is strictly ignored in Equal Splits mode
        n = max(1, math.ceil(vid_dur / target_dur))
    elif num_clips is not None:
        # Manual clip count division mode (preserved for backwards compatibility with non-Equal-Splits callers)
        try:
            parsed_num = int(num_clips)
            if parsed_num <= 0:
                raise ValueError(f"num_clips must be a positive integer, got {num_clips}")
            n = parsed_num
        except (ValueError, TypeError) as exc:
            raise ValueError(f"num_clips must be a positive integer, got {num_clips}") from exc
    else:
        # Zero fallback rule: Missing maximum duration must NEVER silently produce 3 clips
        raise ValueError(
            "Maximum clip duration (target_duration) is mandatory for Equal Splits. "
            "A missing duration must never silently produce clips or fall back to a default count."
        )

    # Generate exactly N equal intervals covering [0, vid_dur]
    intervals = []
    for i in range(n):
        # Calculate boundaries from original duration and index to avoid cumulative rounding errors
        start = 0.0 if i == 0 else i * (vid_dur / n)
        end = vid_dur if i == n - 1 else (i + 1) * (vid_dur / n)
        dur = end - start
        intervals.append((start, end, dur))

    clips = []
    total = len(intervals)
    for i, (start, end, dur) in enumerate(intervals):
        if dur <= 0:
            continue
        clips.append({
            "start": start,
            "end": end,
            "duration": dur,
            "text": "",
            "score": 1.0,
            "title": f"Part {i + 1} of {total}",
            "description": f"Part {i + 1} of {total}",
            "hashtags": "#Shorts #ClipForge",
            "pinned_comment": f"Check out Part {i + 1} of {total}!",
        })

    return clips


def generate_equal_splits_by_duration(video_duration: float, max_clip_duration: float) -> list[dict]:
    """
    Dedicated Equal Splits interface: strictly requires maximum clip duration (Lmax)
    and computes N = ceil(D / Lmax).
    """
    if max_clip_duration is None:
        raise ValueError("max_clip_duration is mandatory for Equal Splits.")
    return generate_equal_splits(video_duration=video_duration, target_duration=max_clip_duration)


def generate_equal_divisions_by_count(video_duration: float, num_clips: int) -> list[dict]:
    """
    Dedicated manual division interface: divides video duration evenly into num_clips equal segments.
    """
    if num_clips is None:
        raise ValueError("num_clips is mandatory for manual clip count division.")
    return generate_equal_splits(video_duration=video_duration, num_clips=num_clips, target_duration=None)


# ═══════════════════════════════════════════════════════════════════════════
# VERSION 4: HOOK VELOCITY & ZERO-LAG ONSET SNAPPING
# ═══════════════════════════════════════════════════════════════════════════

VIRAL_HOOK_KEYWORDS = [
    "wait", "look", "secret", "never", "nobody", "what if", "stop",
    "bro", "listen", "this is insane", "watch this", "can you believe",
    "truth is", "i found", "everyone is wrong", "the crazy thing",
    "do not", "warning", "you need to know", "first time", "how to"
]


def calculate_hook_velocity(
    segment_text: str,
    duration: float,
    first_3s_text: str = None
) -> dict:
    """
    Version 4 Engine: Evaluates the opening 0–3 seconds of a candidate clip.
    Measures hook WPM velocity, hook keyword density, and initial retention pull.
    """
    words = segment_text.strip().split()
    total_words = len(words)
    eff_dur = max(0.5, duration)

    if first_3s_text:
        first_words = first_3s_text.strip().split()
        hook_wpm = round((len(first_words) / min(3.0, eff_dur)) * 60.0, 1)
    else:
        opening_clause = re.split(r'[,.!?]', segment_text)[0].strip().split()
        clause_len = len(opening_clause) if len(opening_clause) >= 3 else total_words
        clause_dur = max(0.5, eff_dur * (clause_len / max(1, total_words)))
        hook_wpm = round((clause_len / clause_dur) * 60.0, 1)

    opening_text = " ".join(words[:12]).lower()
    has_hook_trigger = any(kw in opening_text for kw in VIRAL_HOOK_KEYWORDS)

    # Score from 1.0 to 10.0
    score = 5.0
    if 130 <= hook_wpm <= 220:
        score += 2.5
    elif hook_wpm > 220:
        score += 1.5
    elif hook_wpm < 85:
        score -= 2.0

    if has_hook_trigger:
        score += 2.5

    return {
        "hook_wpm": hook_wpm,
        "has_hook_trigger": has_hook_trigger,
        "hook_velocity_score": round(min(10.0, max(1.0, score)), 1),
    }


def snap_to_zero_lag_speech_onset(
    start_time: float,
    segments: list[dict],
    max_pre_roll_pad: float = 0.08
) -> float:
    """
    Version 4 Engine: Snaps the candidate start timestamp to the exact speech onset
    to eliminate leading dead air (>0.15s) while preserving a natural breath buffer.
    """
    if not segments:
        return start_time

    for seg in segments:
        seg_start = float(seg.get("start", 0.0))
        seg_end = float(seg.get("end", 0.0))

        if seg_start <= start_time <= seg_end:
            words = seg.get("words", [])
            for w in words:
                w_start = float(w.get("start", 0.0))
                if w_start >= start_time - 0.1:
                    lead_gap = w_start - start_time
                    if lead_gap > 0.15:
                        return round(max(0.0, w_start - max_pre_roll_pad), 2)
                    return round(start_time, 2)
            return round(start_time, 2)

        if start_time < seg_start <= start_time + 2.5:
            words = seg.get("words", [])
            if words:
                w_start = float(words[0].get("start", seg_start))
                return round(max(0.0, w_start - max_pre_roll_pad), 2)
            return round(max(0.0, seg_start - max_pre_roll_pad), 2)

    return round(start_time, 2)

