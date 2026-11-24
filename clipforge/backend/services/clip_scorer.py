"""
Clip Scorer — AI-powered viral moment detection using Cloud LLMs.
Analyzes transcript segments to score and select viral-worthy clips.
"""
import json
import re
import httpx
from pathlib import Path
from dataclasses import dataclass
from typing import Optional, List, Dict, Any, Tuple
import numpy as np
from backend.core.config import settings
from backend.services.llm_router import route_and_generate


@dataclass
class ClipCandidate:
    start: float
    end: float
    duration: float
    text: str
    score: float
    title: str
    reason: str
    description: str = ""
    hashtags: str = ""
    pinned_comment: str = ""


def score_segment_adaptive(
    segment_text: str,
    duration: float,
    category: str = "general",
    energy_boost: float = 0.0,
    num_cuts: int = 0,
    pitch_surge: float = 0.0,
    hook_velocity_score: float = 5.0
) -> float:
    """
    Multimodal genre-adaptive moment scoring.
    Detects viral peaks based on content category:
    - Gaming: Audio volume surges (screams/laughter), visual motion (scene cuts), action keywords.
    - News / Educational: Information density (proper nouns, numbers, currency, dates), journalistic hooks.
    - Podcasts: Conversational turn-taking, questions, emotional / philosophical insights.
    - General: Core emotional hooks, sentence completeness, exclamations.
    - Version 4: Vocal prosody pitch inflection (F0) & opening hook velocity.
    """
    score = 0.0
    text_lower = segment_text.lower()
    cat = (category or "general").strip().lower()

    # 1. Base engagement & exclamation signals across all categories
    score += segment_text.count("!") * 1.5
    score += segment_text.count("?") * 1.2
    if segment_text.strip().endswith((".", "!", "?")):
        score += 3.0

    # Version 4 Prosody (F0) & Hook Velocity Boosts
    if pitch_surge >= 35.0:
        score += 3.0
    elif pitch_surge >= 18.0:
        score += 1.5

    if hook_velocity_score >= 7.5:
        score += 2.5
    elif hook_velocity_score <= 3.0:
        score -= 1.5

    # 2. Category-Specific Scoring Rules
    if any(k in cat for k in ["gaming", "game", "esports", "stream"]):
        # Gaming: Loudness spikes + visual action + gaming vocabulary
        score += energy_boost  # Up to +10.0 for loudness spikes >= 6 dB
        score += num_cuts * 2.0  # Visual scene cut activity

        gaming_action_keywords = [
            "kill", "win", "lose", "clutch", "dead", "die", "boss", "crash",
            "police", "no way", "what", "omg", "holy", "run", "bro", "bhai",
            "insane", "gg", "shot", "car", "heist", "speed", "mission", "target",
            "headshot", "sniped", "fight", "busted", "escaped", "watch this"
        ]
        for kw in gaming_action_keywords:
            if kw in text_lower:
                score += 2.0

        # Laugh / hype indicators
        if any(h in text_lower for h in ["haha", "lol", "lmao", "wtf", "woah", "yoo", "lets go"]):
            score += 2.5

        # Duration sweet spot for gaming shorts: 18-35s is peak viral retention
        if 18 <= duration <= 35:
            score += 6.0
        elif 35 < duration <= 42:
            score += 2.0
        elif duration > 42:
            # Progressive duration penalty for dragging gaming clips past sweet spot
            score -= min(10.0, (duration - 42.0) * 0.45)
        elif duration < 18:
            score -= min(3.0, (18.0 - duration) * 0.4)

    elif any(k in cat for k in ["news", "education", "politic", "science", "explainer", "finance", "business"]):
        # News / Educational: Lexical information density + narrative completeness without screaming
        words = segment_text.split()
        proper_nouns = [w for i, w in enumerate(words) if i > 0 and w and w[0].isupper() and w.isalpha()]
        score += min(4.0, len(proper_nouns) * 0.5)

        # Numbers, dates, statistics, percentages, currency
        has_numbers = bool(re.search(r'\b\d+([.,]\d+)?\b', segment_text))
        has_currency = any(c in segment_text for c in ["$", "€", "£", "₹", "percent", "%", "billion", "million"])
        if has_numbers:
            score += 2.0
        if has_currency:
            score += 2.0

        # Journalistic & analytical hooks
        journalistic_hooks = [
            "breaking", "announced", "revealed", "confirmed", "investigated",
            "reports", "according to", "official", "crisis", "decision", "update",
            "why", "reason", "explain", "impact", "discover", "future", "warning",
            "historic", "truth", "actually", "exposed", "statement", "evidence"
        ]
        for jh in journalistic_hooks:
            if jh in text_lower:
                score += 2.5

        # Visual cuts can help pacing in explainers
        score += min(3.0, num_cuts * 0.8)

        # Duration sweet spot for complete explanations (20s-40s)
        if 20 <= duration <= 38:
            score += 5.0
        elif 38 < duration <= 45:
            score += 2.0
        elif duration > 45:
            score -= min(8.0, (duration - 45.0) * 0.4)

    elif any(k in cat for k in ["podcast", "interview", "discussion", "talk"]):
        # Podcasts / Interviews: Turn-taking, questions, emotional / philosophical insights
        score += segment_text.count("?") * 2.0

        podcast_hooks = [
            "tell me", "why did you", "what happened", "how did", "exactly",
            "agree", "disagree", "perspective", "experience", "lesson", "regret",
            "advice", "success", "failure", "realize", "mindset", "transform",
            "story", "secret", "never told", "deepest", "hardest", "moment"
        ]
        for ph in podcast_hooks:
            if ph in text_lower:
                score += 2.5

        # Duration sweet spot for podcast thoughts (22s-42s)
        if 22 <= duration <= 40:
            score += 5.0
        elif 40 < duration <= 48:
            score += 2.0
        elif duration > 48:
            score -= min(8.0, (duration - 48.0) * 0.4)

        # Moderate energy boost for impassioned debate
        score += min(4.0, energy_boost * 0.5)

    else:
        # General viral engagement
        engagement_keywords = [
            "secret", "never", "always", "biggest", "worst", "best",
            "truth", "mistake", "actually", "literally", "insane",
            "crazy", "shocked", "amazing", "incredible", "unbelievable",
            "hate", "love", "fail", "win", "broke", "changed",
            "revealed", "exposed", "honest", "real", "raw"
        ]
        for kw in engagement_keywords:
            if kw in text_lower:
                score += 2.0

        score += energy_boost * 0.7
        score += min(4.0, num_cuts * 1.2)
        if 18 <= duration <= 35:
            score += 6.0
        elif 35 < duration <= 42:
            score += 2.0
        elif duration > 42:
            score -= min(10.0, (duration - 42.0) * 0.45)
        elif duration < 18:
            score -= min(3.0, (18.0 - duration) * 0.4)

    return round(score, 2)


def score_segment_heuristic(segment_text: str, duration: float) -> float:
    """Fast heuristic scoring before AI scoring (backwards-compatible alias)."""
    return score_segment_adaptive(segment_text, duration, category="general")


def build_candidate_windows(
    segments: list[dict],
    video_path: Path = None,
    min_dur: int = 15,
    max_dur: int = 60,
    max_filtered: int = 35,
    scenes: list = None,
    audio_path: Path = None,
    category: str = "general",
    energy_curve: Any = None,
    pauses: list = None,
    pitch_curve: Any = None
) -> list[dict]:
    """Slide a window over transcript segments, audio energy peaks, vocal prosody, and visual scene changes to build hybrid candidates."""
    if scenes is None:
        from backend.services.scene_detector import detect_scenes
        scenes = detect_scenes(video_path) if (video_path and video_path.exists()) else []

    # Acoustic energy, vocal prosody, and speech pause detection
    media_path = audio_path or video_path
    if pauses is None:
        pauses = []
    if energy_curve is None or not pauses or pitch_curve is None:
        if media_path and Path(media_path).exists():
            try:
                from backend.services.energy_detector import (
                    extract_audio_energy_curve,
                    detect_natural_speech_pauses,
                    extract_pitch_inflection_curve
                )
                if not pauses:
                    pauses = detect_natural_speech_pauses(Path(media_path))
                if energy_curve is None:
                    energy_curve = extract_audio_energy_curve(Path(media_path))
                if pitch_curve is None:
                    pitch_curve = extract_pitch_inflection_curve(Path(media_path))
            except Exception as e:
                import logging
                logging.getLogger("clipforge.clip_scorer").warning(f"[ClipScorer] Audio telemetry detection note: {e}")

    candidates = []
    n = len(segments)

    # Helper to compute energy boost in a time window
    def _compute_window_energy_boost(w_start: float, w_end: float) -> float:
        if energy_curve is None or len(energy_curve) == 0:
            return 0.0
        step_sec = 0.5
        s_idx = max(0, int(w_start / step_sec))
        e_idx = min(len(energy_curve), int(w_end / step_sec))
        if e_idx <= s_idx:
            return 0.0
        sub_curve = energy_curve[s_idx:e_idx]
        peak_val = float(np.max(sub_curve))
        median_val = float(np.median(energy_curve))
        diff = peak_val - median_val
        if diff >= 10.0:
            return 8.0
        elif diff >= 6.0:
            return 5.0
        elif diff >= 3.0:
            return 2.5
        return 0.0

    baseline_median = float(np.median(energy_curve)) if (energy_curve is not None and len(energy_curve) > 0) else 0.0

    def _compute_telemetry(w_start: float, w_end: float, text: str, num_cuts: int) -> dict:
        eff_dur = max(0.1, w_end - w_start)
        db_surge = 0.0
        peak_db = 0.0
        if energy_curve is not None and len(energy_curve) > 0:
            step_sec = 0.5
            s_idx = max(0, int(w_start / step_sec))
            e_idx = min(len(energy_curve), int(w_end / step_sec))
            if e_idx > s_idx:
                sub_c = energy_curve[s_idx:e_idx]
                peak_val = float(np.max(sub_c))
                db_surge = round(float(peak_val - baseline_median), 1)
                peak_db = round(float(peak_val), 1)

        word_count = len(text.split())
        wpm = round((word_count / eff_dur) * 60.0, 1)
        scene_cuts = int(num_cuts)
        cuts_per_minute = round((num_cuts / eff_dur) * 60.0, 1)

        # Version 4 Prosody & Hook Velocity Telemetry
        prosody = {}
        if pitch_curve is not None and len(pitch_curve) > 0:
            try:
                from backend.services.energy_detector import compute_vocal_prosody_telemetry
                prosody = compute_vocal_prosody_telemetry(pitch_curve, w_start, w_end)
            except Exception:
                pass

        from backend.services.segmentation import calculate_hook_velocity
        hook_metrics = calculate_hook_velocity(text, eff_dur)

        return {
            "db_surge": db_surge,
            "peak_db": peak_db,
            "wpm": wpm,
            "scene_cuts": scene_cuts,
            "cuts_per_minute": cuts_per_minute,
            "pitch_surge_hz": prosody.get("pitch_surge_hz", 0.0),
            "pitch_variation": prosody.get("pitch_variation", 0.0),
            "pitch_inflection_score": prosody.get("pitch_inflection_score", 5.0),
            "hook_wpm": hook_metrics.get("hook_wpm", wpm),
            "hook_velocity_score": hook_metrics.get("hook_velocity_score", 5.0),
            "has_hook_trigger": hook_metrics.get("has_hook_trigger", False),
        }

    # 1. Semantic Story-Arc Dialogue Candidates (with breath pause snapping & telemetry)
    from backend.services.segmentation import generate_semantic_story_arcs, snap_to_zero_lag_speech_onset
    story_arcs = generate_semantic_story_arcs(segments, min_dur=min_dur, max_dur=max_dur)

    for arc in story_arcs:
        window_start = arc["start"]
        window_end = arc["end"]
        window_text = arc["text"]

        effective_start = window_start
        effective_end = window_end
        if pauses:
            from backend.services.energy_detector import snap_to_nearest_pause
            effective_start = snap_to_nearest_pause(window_start, pauses, max_drift_sec=3.0, prefer_end=False)
            effective_end = snap_to_nearest_pause(window_end, pauses, max_drift_sec=3.0, prefer_end=True)
            if not (min_dur <= (effective_end - effective_start) <= max_dur):
                effective_start = window_start
                effective_end = window_end

        # Version 4: Zero-Lag Onset Snapping (eliminates leading dead air)
        effective_start = snap_to_zero_lag_speech_onset(effective_start, segments)
        eff_duration = effective_end - effective_start
        if not (min_dur <= eff_duration <= max_dur):
            effective_start = window_start
            effective_end = window_end
            eff_duration = effective_end - effective_start

        energy_boost = _compute_window_energy_boost(effective_start, effective_end)
        num_cuts = sum(1 for s_start, s_end in scenes if effective_start <= s_start <= effective_end) if scenes else 0
        telemetry = _compute_telemetry(effective_start, effective_end, window_text, num_cuts)

        heuristic_score = score_segment_adaptive(
            window_text.strip(),
            eff_duration,
            category=category,
            energy_boost=energy_boost,
            num_cuts=num_cuts,
            pitch_surge=telemetry.get("pitch_surge_hz", 0.0),
            hook_velocity_score=telemetry.get("hook_velocity_score", 5.0)
        )
        heuristic_score = round(heuristic_score + 2.5, 2)

        candidates.append({
            "start": effective_start,
            "end": effective_end,
            "duration": eff_duration,
            "text": window_text.strip(),
            "heuristic_score": heuristic_score,
            "db_surge": telemetry["db_surge"],
            "peak_db": telemetry["peak_db"],
            "wpm": telemetry["wpm"],
            "scene_cuts": telemetry["scene_cuts"],
            "cuts_per_minute": telemetry["cuts_per_minute"],
            "pitch_surge_hz": telemetry["pitch_surge_hz"],
            "pitch_variation": telemetry["pitch_variation"],
            "pitch_inflection_score": telemetry["pitch_inflection_score"],
            "hook_wpm": telemetry["hook_wpm"],
            "hook_velocity_score": telemetry["hook_velocity_score"],
            "has_hook_trigger": telemetry["has_hook_trigger"],
            "setup": arc.get("setup", ""),
            "payoff": arc.get("payoff", ""),
            "buildup": arc.get("buildup", ""),
            "narrative_structure": arc.get("narrative_structure", "Setup -> Payoff"),
            "story_arc": True,
        })

    # Supplementary fallback if semantic story arcs yielded no candidates but segments exist
    if not candidates and n > 0:
        for i in range(n):
            window_text = ""
            window_start = segments[i]["start"]
            window_end = segments[i]["end"]

            for j in range(i, n):
                window_text += " " + segments[j]["text"]
                window_end = segments[j]["end"]
                duration = window_end - window_start

                if min_dur <= duration <= max_dur:
                    effective_start = window_start
                    effective_end = window_end
                    if pauses:
                        from backend.services.energy_detector import snap_to_nearest_pause
                        effective_start = snap_to_nearest_pause(window_start, pauses, max_drift_sec=3.0, prefer_end=False)
                        effective_end = snap_to_nearest_pause(window_end, pauses, max_drift_sec=3.0, prefer_end=True)
                        if not (min_dur <= (effective_end - effective_start) <= max_dur):
                            effective_start = window_start
                            effective_end = window_end

                    eff_duration = effective_end - effective_start
                    energy_boost = _compute_window_energy_boost(effective_start, effective_end)
                    num_cuts = sum(1 for s_start, s_end in scenes if effective_start <= s_start <= effective_end) if scenes else 0

                    heuristic_score = score_segment_adaptive(
                        window_text.strip(),
                        eff_duration,
                        category=category,
                        energy_boost=energy_boost,
                        num_cuts=num_cuts
                    )
                    telemetry = _compute_telemetry(effective_start, effective_end, window_text, num_cuts)

                    candidates.append({
                        "start": effective_start,
                        "end": effective_end,
                        "duration": eff_duration,
                        "text": window_text.strip(),
                        "heuristic_score": heuristic_score,
                        "db_surge": telemetry["db_surge"],
                        "peak_db": telemetry["peak_db"],
                        "wpm": telemetry["wpm"],
                        "scene_cuts": telemetry["scene_cuts"],
                        "cuts_per_minute": telemetry["cuts_per_minute"],
                    })

                if duration >= max_dur:
                    break

    # 2. Audio Loudness Peak Anchored Candidates (screams, laughter, action peaks)
    if energy_curve is not None and len(energy_curve) > 10:
        try:
            from backend.services.energy_detector import find_prominent_energy_peaks, snap_to_nearest_pause
            peaks = find_prominent_energy_peaks(energy_curve, prominence_db=5.0, min_distance_steps=30, max_peaks=10)
            target_len = min(max_dur, max(min_dur, 35.0))
            for p_idx in peaks:
                peak_sec = p_idx * 0.5
                p_start = max(0.0, peak_sec - 10.0)
                p_end = p_start + target_len
                if pauses:
                    p_start = snap_to_nearest_pause(p_start, pauses, max_drift_sec=3.0, prefer_end=False)
                    p_end = snap_to_nearest_pause(p_end, pauses, max_drift_sec=3.0, prefer_end=True)

                dur = p_end - p_start
                if min_dur <= dur <= max_dur:
                    matching_texts = [
                        s["text"] for s in segments
                        if (s.get("start", 0) >= p_start - 2.0 and s.get("end", 0) <= p_end + 2.0)
                    ]
                    snippet = " ".join(matching_texts).strip() or f"[High Energy Audio Peak at {int(peak_sec)}s]"
                    num_cuts = sum(1 for s_start, s_end in scenes if p_start <= s_start <= p_end) if scenes else 0
                    p_score = score_segment_adaptive(snippet, dur, category=category, energy_boost=8.0, num_cuts=num_cuts)
                    telemetry = _compute_telemetry(p_start, p_end, snippet, num_cuts)
                    candidates.append({
                        "start": p_start,
                        "end": p_end,
                        "duration": dur,
                        "text": snippet,
                        "heuristic_score": p_score,
                        "db_surge": telemetry["db_surge"],
                        "peak_db": telemetry["peak_db"],
                        "wpm": telemetry["wpm"],
                        "scene_cuts": telemetry["scene_cuts"],
                        "cuts_per_minute": telemetry["cuts_per_minute"],
                    })
        except Exception as peak_err:
            import logging
            logging.getLogger("clipforge.clip_scorer").warning(f"[ClipScorer] Peak anchoring error: {peak_err}")

    # 3. Visual-only candidates (for silent/music parts or videos without speech)
    # Check for gaps between dialogue segments or if there's no speech at all
    gaps = []
    if n == 0:
        if scenes:
            video_end = scenes[-1][1]
            gaps.append((0.0, video_end))
    else:
        if segments[0]["start"] >= min_dur:
            gaps.append((0.0, segments[0]["start"]))
        for i in range(n - 1):
            gap_start = segments[i]["end"]
            gap_end = segments[i + 1]["start"]
            if gap_end - gap_start >= min_dur:
                gaps.append((gap_start, gap_end))
        if scenes:
            video_end = scenes[-1][1]
            if video_end - segments[-1]["end"] >= min_dur:
                gaps.append((segments[-1]["end"], video_end))

    # For each gap, build candidate windows from scenes
    for gap_start, gap_end in gaps:
        gap_scenes = [s for s in scenes if gap_start <= s[0] <= gap_end]
        m = len(gap_scenes)
        for i in range(m):
            w_start = gap_scenes[i][0]
            w_end = gap_scenes[i][1]
            for j in range(i, m):
                w_end = gap_scenes[j][1]
                duration = w_end - w_start
                if min_dur <= duration <= max_dur:
                    num_cuts = j - i + 1
                    h_score = 5.0 + (num_cuts * 2.0)
                    v_text = f"[Visual Highlight: High activity sequence with {num_cuts} cuts]"
                    telemetry = _compute_telemetry(w_start, w_end, v_text, num_cuts)
                    candidates.append({
                        "start": w_start,
                        "end": w_end,
                        "duration": duration,
                        "text": v_text,
                        "heuristic_score": h_score,
                        "db_surge": telemetry["db_surge"],
                        "peak_db": telemetry["peak_db"],
                        "wpm": telemetry["wpm"],
                        "scene_cuts": telemetry["scene_cuts"],
                        "cuts_per_minute": telemetry["cuts_per_minute"],
                    })
                if duration > max_dur:
                    break

    # Density-Aware Viral Scoring:
    # A 20s clip with 15 points has much higher engagement density (0.75 pts/sec)
    # than a 58s clip with 20 points (0.34 pts/sec).
    # Normalizing by sublinear duration ensures punchy clips with high event density
    # are prioritized over bloated supersets.
    for c in candidates:
        dur = max(1.0, float(c.get("duration", 30.0)))
        c["density_score"] = round((c["heuristic_score"] / (dur ** 0.6)) * (30.0 ** 0.6), 2)

    # Sort by viral density score to prioritize high-retention highlights
    candidates.sort(key=lambda x: x.get("density_score", x["heuristic_score"]), reverse=True)
    filtered = []
    for c in candidates:
        is_overlapping = False
        for existing in filtered:
            overlap_start = max(c["start"], existing["start"])
            overlap_end = min(c["end"], existing["end"])
            if overlap_start < overlap_end:
                overlap_duration = overlap_end - overlap_start
                min_duration = min(c["duration"], existing["duration"])
                if (overlap_duration / min_duration) > 0.3:
                    is_overlapping = True
                    break
        if not is_overlapping:
            filtered.append(c)
            if len(filtered) >= max_filtered:
                break
    return filtered


async def ai_score_candidates(
    candidates: list[dict],
    top_n: int = 5,
    min_dur: int = 15,
    max_dur: int = 60,
    auto_decide: bool = False,
) -> list[ClipCandidate]:
    """Use dynamic LLM routing to intelligently score and select the best viral clips.
    Zero heuristic fallback: AI scoring is strictly required. Failure must raise an error.
    
    When auto_decide=True, the AI selects ALL segments with viral_score >= 7.0 (genuine hooks),
    rather than a fixed top_n count. This powers the 🤖 Auto (Let AI Decide) clip count mode.
    """
    if not candidates:
        return []

    # Build prompt
    # Send at least 10 candidates to the model, but include more when the user asked for more clips
    slice_len = min(len(candidates), max(10, top_n))
    formatted_segments = []
    for i, c in enumerate(candidates[:slice_len]):
        db_surge = c.get("db_surge", 0.0)
        peak_db = c.get("peak_db", 0.0)
        wpm = c.get("wpm", 0.0)
        hook_wpm = c.get("hook_wpm", wpm)
        pitch_surge = c.get("pitch_surge_hz", 0.0)
        pitch_inflection = c.get("pitch_inflection_score", 5.0)
        scene_cuts = c.get("scene_cuts", 0)
        cuts_per_minute = c.get("cuts_per_minute", 0.0)
        telemetry_line = (
            f"Loudness: +{db_surge:.1f} dB surge (peak {peak_db:.1f} dB) | "
            f"Prosody: +{pitch_surge:.1f} Hz pitch surge (inflection {pitch_inflection}/10) | "
            f"Pacing: {wpm:.1f} WPM (Hook: {hook_wpm:.1f} WPM) | "
            f"Visual: {scene_cuts} cuts ({cuts_per_minute:.1f}/min)"
        )
        formatted_segments.append(
            f"[Segment {i+1}] ({c['start']:.1f}s - {c['end']:.1f}s, {c['duration']:.1f}s) | {telemetry_line}\n{c['text'][:300]}"
        )
    segments_text = "\n".join(formatted_segments)

    if auto_decide:
        selection_instruction = f"Select ALL segments with viral_score >= 7.0 (genuine viral hooks, comedy moments, high-energy peaks). Do not force a fixed count — quality over quantity. If only 2 segments are genuinely viral, return 2. If 8 are viral, return 8. Maximum {top_n} segments."
    else:
        selection_instruction = f"Select exactly {top_n} segments."

    prompt = f"""You are an elite short-form video strategist and SEO copywriter. Analyze these video transcript segments and pick the most viral-worthy clips for YouTube Shorts/TikTok.

CRITICAL RULES FOR METADATA GENERATION:
1. STRICT DURATION & RETENTION-OPTIMIZED PACING: Only select segments that are between {min_dur} and {max_dur} seconds long. Heavily favor concise, punchy segments (18–35s) that maintain continuous engagement and high completion rates. A 20–30s explosive moment will drastically outperform a 50–60s clip with trailing dead air on YouTube Shorts and TikTok algorithms. Penalize segments that drag on after the exciting hook or punchline has concluded.
2. IGNORE SPONSORSHIPS: Strictly avoid sponsorships, brand intros, outros, or call-to-actions from the original video. Only select the core, high-value, highly engaging dialogue or action.
3. SEARCH-DRIVEN SEO TITLES: Titles must be under 60 characters, starting with a strong emotional or curiosity hook, incorporating a primary search keyword naturally, and ending with 1 relevant emoji.
4. CONTEXTUAL KEYWORD DESCRIPTIONS: Write a 3-4 sentence description that naturally integrates 2-3 searchable high-volume keywords from the transcript segment. Do not stuff keywords. Include a clear engagement call-to-action (CTA) inviting viewer feedback.
5. HASHTAG STRATEGY: Generate exactly 4-5 niche-specific, content-aware hashtags based on the actual names of topics, people, entities, or concepts discussed in the segment. DO NOT use generic #viral, #fyp, #trending, or #explore.
6. ENGAGING PINNED COMMENT: Generate a reply-sparking question under 80 characters targeted at the clip's audience to drive the comment section.
7. MULTIMODAL TELEMETRY & PROSODY PACING: Evaluate acoustic delivery energy (emotional surges and peaks above baseline), vocal prosody pitch modulation (F0 spikes reflecting laughter, screaming, or excitement), opening hook velocity (WPM in seconds 0-3), and visual scene dynamics alongside dialogue semantics. Heavily reward segments with high emotional/acoustic peaks (+4 dB or greater), vocal pitch surges (+30 Hz or greater), high hook velocity (140-190 WPM), and active visual pacing. If an exciting peak occurred in the first 15 seconds, penalize candidates that keep trailing for another 30 seconds of flat conversation.

SEGMENTS:
{segments_text}

For each selected segment, respond with ONLY a JSON array (no markdown, no explanation, no markdown backticks):
[
  {{
    "segment_index": 1,
    "viral_score": 8.5,
    "title": "<hook title under 60 chars>",
    "reason": "Why this segment will perform well",
    "description": "<natural search-optimized description with keywords>",
    "hashtags": "#seoTag1 #seoTag2 #seoTag3 #seoTag4",
    "pinned_comment": "<provocative/question comment>"
  }}
]

{selection_instruction} Score from 1-10. Focus on emotional hooks, surprising facts, actionable advice, conflict, humor, delivery energy, and narrative payoff."""

    # Route and generate via dynamic broker
    try:
        raw_text = await route_and_generate(prompt)
    except Exception as e:
        print(f"[AI Scorer] Provider routing failed: {e}")
        raise RuntimeError(f"AI candidate scoring failed: {e}. Heuristic scoring fallback is strictly forbidden.")

    if not raw_text or not isinstance(raw_text, str) or not raw_text.strip():
        print(f"[AI Scorer] Received invalid/empty raw_text: {raw_text}")
        raise RuntimeError("AI scoring failed: Cloud AI provider returned empty or invalid response. Heuristic scoring fallback is strictly forbidden.")

    try:
        # Parse JSON from response (handling reasoning models like DeepSeek-R1 / Gemini)
        clean_text = re.sub(r'<think>(?:.*?</think>|.*$)', '', raw_text, flags=re.DOTALL).strip()
        # Strip markdown fences if any (```json ... ``` or ``` ... ```)
        clean_text = re.sub(r'^```[a-zA-Z]*\s*', '', clean_text, flags=re.MULTILINE)
        clean_text = re.sub(r'\s*```\s*$', '', clean_text, flags=re.MULTILINE).strip()

        # Robustly find the FIRST valid JSON array in the text using json.JSONDecoder
        rankings = None
        decoder = json.JSONDecoder()
        search_text = clean_text
        pos = 0
        while pos < len(search_text):
            bracket_pos = search_text.find('[', pos)
            if bracket_pos == -1:
                break
            try:
                obj, end_pos = decoder.raw_decode(search_text, bracket_pos)
                if isinstance(obj, list):
                    rankings = obj
                    break
            except json.JSONDecodeError:
                pass
            pos = bracket_pos + 1

        if not rankings:
            # Fallback: model might have output individual JSON objects {...} separated by newlines or commas
            obj_decoder = json.JSONDecoder()
            recovered_objs = []
            pos = 0
            while pos < len(search_text):
                brace_pos = search_text.find('{', pos)
                if brace_pos == -1:
                    break
                try:
                    obj, end_pos = obj_decoder.raw_decode(search_text, brace_pos)
                    if isinstance(obj, dict) and "segment_index" in obj:
                        recovered_objs.append(obj)
                        pos = end_pos
                        continue
                except json.JSONDecodeError:
                    pass
                pos = brace_pos + 1
            if recovered_objs:
                rankings = recovered_objs

        if not rankings:
            raise ValueError(f"No JSON array found in model output: {clean_text[:200]}")

        clips = []
        for rank in rankings:
            if not isinstance(rank, dict):
                continue
            idx_val = rank.get("segment_index")
            if idx_val is None:
                continue
            # Accept both int and float (some models return 1.0)
            try:
                idx = int(idx_val) - 1
            except (TypeError, ValueError):
                continue
            if 0 <= idx < len(candidates):
                c = candidates[idx]

                # Prevent selection of highly overlapping clips (max 30% overlap ratio)
                is_overlapping = False
                for existing in clips:
                    overlap_start = max(c["start"], existing.start)
                    overlap_end = min(c["end"], existing.end)
                    if overlap_start < overlap_end:
                        overlap_duration = overlap_end - overlap_start
                        min_duration = min(c["duration"], existing.duration)
                        if (overlap_duration / min_duration) > 0.3:
                            is_overlapping = True
                            break

                if not is_overlapping:
                    clips.append(ClipCandidate(
                        start=c["start"],
                        end=c["end"],
                        duration=c["duration"],
                        text=c["text"],
                        score=float(rank.get("viral_score", 5.0)),
                        title=rank.get("title", "Untitled Clip"),
                        reason=rank.get("reason", ""),
                        description=rank.get("description", ""),
                        hashtags=rank.get("hashtags", "#Shorts #viral"),
                        pinned_comment=rank.get("pinned_comment", "")
                    ))
                    if len(clips) >= top_n:
                        break

        if not clips:
            raise ValueError("No valid clip candidates could be formed from AI rankings.")

        return clips

    except Exception as e:
        print(f"[AI Scorer] Failed to parse LLM response: {e}")
        print(f"[AI Scorer] Raw LLM output was:\n{raw_text[:2000] if raw_text else 'None'}")
        raise RuntimeError(f"AI Scoring failed: {e}. Heuristic scoring fallback is strictly forbidden.")


def _heuristic_fallback(candidates: list[dict], top_n: int) -> list[ClipCandidate]:
    """Fallback logic using the multimodal adaptive scores and generating clean metadata."""
    sorted_candidates = sorted(candidates, key=lambda x: x.get("heuristic_score", 0), reverse=True)
    fallback_clips: list[ClipCandidate] = []
    for cand in sorted_candidates:
        raw_text = cand.get("text", "").strip()
        first_sentence = re.split(r'[.!?\n]', raw_text)[0].strip() if raw_text else ""
        if len(first_sentence) > 50:
            first_sentence = first_sentence[:47] + "..."
        if not first_sentence or first_sentence.startswith("["):
            title = f"Viral Moment ({int(cand['start'])}s - {int(cand['end'])}s) 🔥"
        else:
            title = f"{first_sentence} 🔥"

        clip = ClipCandidate(
            start=cand["start"],
            end=cand["end"],
            duration=cand["duration"],
            text=cand["text"],
            score=round(float(cand.get("heuristic_score", 7.5)), 1),
            title=title,
            reason="Multimodal adaptive energy & hook detection",
            description=f"Watch this viral segment from {int(cand['start'])}s to {int(cand['end'])}s! #Shorts",
            hashtags="#Shorts #ViralMoment #MustWatch",
            pinned_comment="What did you think of this moment? Drop your thoughts below! 👇"
        )
        overlap_ok = True
        for existing in fallback_clips:
            overlap_start = max(clip.start, existing.start)
            overlap_end = min(clip.end, existing.end)
            if overlap_start < overlap_end:
                overlap_duration = overlap_end - overlap_start
                min_duration = min(clip.duration, existing.duration)
                if (overlap_duration / min_duration) > 0.3:
                    overlap_ok = False
                    break
        if overlap_ok:
            fallback_clips.append(clip)
            if len(fallback_clips) >= top_n:
                break
    return fallback_clips


async def find_best_clips(
    segments: list[dict],
    video_path: Path = None,
    top_n: int = 5,
    scenes: list = None,
    max_clip_duration: int = None,
    audio_path: Path = None,
    category: str = "general",
    pitch_curve: Any = None
) -> list[ClipCandidate]:
    """Full pipeline: window → heuristic → AI rank."""
    # Determine video length from transcript segments or scene detector (best effort)
    video_length = 0.0
    if segments:
        try:
            video_length = float(segments[-1].get("end", 0.0))
        except Exception:
            video_length = 0.0
    else:
        from backend.services.scene_detector import detect_scenes
        scenes = detect_scenes(video_path) if (video_path and video_path.exists()) else []
        if scenes:
            video_length = float(scenes[-1][1])

    # Compute how many non-overlapping clips of minimum duration fit in the video
    min_dur = settings.MIN_CLIP_DURATION
    if video_length and video_length > 0:
        max_possible = max(1, int(video_length // min_dur))
    else:
        max_possible = settings.CLIPS_PER_VIDEO

    # Respect explicit request but cap by what can realistically fit in video
    effective_top_n = top_n
    if effective_top_n > max_possible:
        effective_top_n = max_possible

    # Expand candidate pool when user asks for more than default
    if effective_top_n > settings.CLIPS_PER_VIDEO:
        max_filtered = max(effective_top_n, 35)
    else:
        max_filtered = 35

    candidates = build_candidate_windows(
        segments,
        video_path=video_path,
        min_dur=min_dur,
        max_dur=max_clip_duration if (max_clip_duration and max_clip_duration > 0) else settings.MAX_CLIP_DURATION,
        max_filtered=max_filtered,
        scenes=scenes,
        audio_path=audio_path,
        category=category,
        pitch_curve=pitch_curve
    )
    if not candidates:
        return []
    return await ai_score_candidates(candidates, top_n=effective_top_n)
