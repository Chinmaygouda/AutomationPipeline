"""
Clip Scorer — AI-powered viral moment detection using Ollama (local, free)
Uses Qwen2.5:7b as orchestrator brain to score transcript segments.
"""
import json
import re
import httpx
from pathlib import Path
from dataclasses import dataclass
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


def score_segment_heuristic(segment_text: str, duration: float) -> float:
    """Fast heuristic scoring before AI scoring."""
    score = 0.0
    text = segment_text.lower()

    # Engagement signals
    engagement_keywords = [
        "secret", "never", "always", "biggest", "worst", "best",
        "truth", "mistake", "actually", "literally", "insane",
        "crazy", "shocked", "amazing", "incredible", "unbelievable",
        "hate", "love", "fail", "win", "broke", "changed",
        "revealed", "exposed", "honest", "real", "raw"
    ]
    for kw in engagement_keywords:
        if kw in text:
            score += 2.0

    # Punctuation signals
    score += segment_text.count("!") * 1.5
    score += segment_text.count("?") * 1.2

    # Sentence completeness (not cut mid-thought)
    if segment_text.strip().endswith((".", "!", "?")):
        score += 3.0

    # Duration sweet spot (25-55s is ideal for shorts)
    if 25 <= duration <= 55:
        score += 5.0
    elif 15 <= duration <= 60:
        score += 2.0

    # Word density (engaging content)
    words = len(segment_text.split())
    if words > 40:
        score += 2.0

    return round(score, 2)


def build_candidate_windows(
    segments: list[dict],
    video_path: Path = None,
    min_dur: int = 15,
    max_dur: int = 60,
    scenes: list = None
) -> list[dict]:
    """Slide a window over transcript segments and visual scene changes to build hybrid candidates."""
    if scenes is None:
        from backend.services.scene_detector import detect_scenes
        scenes = detect_scenes(video_path) if (video_path and video_path.exists()) else []

    candidates = []
    n = len(segments)

    # 1. Dialogue-based candidates (with visual scoring boost)
    for i in range(n):
        window_text = ""
        window_start = segments[i]["start"]
        window_end = segments[i]["end"]

        for j in range(i, n):
            window_text += " " + segments[j]["text"]
            window_end = segments[j]["end"]
            duration = window_end - window_start

            if duration >= min_dur:
                # Calculate base dialogue heuristic
                heuristic_score = score_segment_heuristic(window_text.strip(), duration)
                
                # Incorporate visual activity (scene cuts)
                num_cuts = sum(1 for s_start, s_end in scenes if window_start <= s_start <= window_end)
                heuristic_score += num_cuts * 1.5
                
                candidates.append({
                    "start": window_start,
                    "end": window_end,
                    "duration": duration,
                    "text": window_text.strip(),
                    "heuristic_score": heuristic_score,
                })

            if duration >= max_dur:
                break

    # 2. Visual-only candidates (for silent/music parts or videos without speech)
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
                    candidates.append({
                        "start": w_start,
                        "end": w_end,
                        "duration": duration,
                        "text": f"[Visual Highlight: High activity sequence with {num_cuts} cuts]",
                        "heuristic_score": h_score,
                    })
                if duration > max_dur:
                    break

    # Sort by heuristic score and filter out highly overlapping candidates (max 30% overlap)
    candidates.sort(key=lambda x: x["heuristic_score"], reverse=True)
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
            if len(filtered) >= 20:
                break
    return filtered


async def ai_score_candidates(candidates: list[dict], top_n: int = 5) -> list[ClipCandidate]:
    """Use dynamic LLM routing to intelligently score and select the best viral clips."""
    if not candidates:
        return []

    # Build prompt
    segments_text = "\n".join([
        f"[Segment {i+1}] ({c['start']:.1f}s - {c['end']:.1f}s, {c['duration']:.1f}s)\n{c['text'][:300]}"
        for i, c in enumerate(candidates[:10])  # Send top 10 to AI
    ])

    prompt = f"""You are an elite short-form video strategist and SEO copywriter. Analyze these video transcript segments and pick the {top_n} most viral-worthy clips for YouTube Shorts/TikTok.

CRITICAL RULES FOR METADATA GENERATION:
1. IGNORE SPONSORSHIPS: Strictly avoid sponsorships, brand intros, outros, or call-to-actions from the original video. Only select the core, high-value, highly engaging dialogue or action.
2. SEARCH-DRIVEN SEO TITLES: Titles must be under 60 characters, starting with a strong emotional or curiosity hook, incorporating a primary search keyword naturally, and ending with 1 relevant emoji.
3. CONTEXTUAL KEYWORD DESCRIPTIONS: Write a 3-4 sentence description that naturally integrates 2-3 searchable high-volume keywords from the transcript segment. Do not stuff keywords. Include a clear engagement call-to-action (CTA) inviting viewer feedback.
4. HASHTAG STRATEGY: Generate exactly 4-5 niche-specific, content-aware hashtags based on the actual names of topics, people, entities, or concepts discussed in the segment. DO NOT use generic #viral, #fyp, #trending, or #explore.
5. ENGAGING PINNED COMMENT: Generate a reply-sparking question under 80 characters targeted at the clip's audience to drive the comment section.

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

Select exactly {top_n} segments. Score from 1-10. Focus on emotional hooks, surprising facts, actionable advice, conflict, and humor."""

    # Route and generate via dynamic broker
    raw_text = await route_and_generate(prompt)

    try:
        # Parse JSON from response (handling reasoning models like DeepSeek-R1)
        clean_text = re.sub(r'<think>.*?</think>', '', raw_text, flags=re.DOTALL).strip()
        # Strip markdown block indicators if any
        clean_text = re.sub(r'^```json\s*', '', clean_text, flags=re.IGNORECASE)
        clean_text = re.sub(r'^```\s*', '', clean_text)
        clean_text = re.sub(r'\s*```$', '', clean_text).strip()
        
        json_match = re.search(r'\[.*\]', clean_text, re.DOTALL)
        if json_match:
            rankings = json.loads(json_match.group())
            clips = []
            for rank in rankings:
                idx = rank.get("segment_index", 1) - 1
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
                            score=rank.get("viral_score", 5.0),
                            title=rank.get("title", "Untitled Clip"),
                            reason=rank.get("reason", ""),
                            description=rank.get("description", ""),
                            hashtags=rank.get("hashtags", "#Shorts #viral"),
                            pinned_comment=rank.get("pinned_comment", "")
                        ))
                        # Limit to top_n non-overlapping clips
                        if len(clips) >= top_n:
                            break
            # Only return if we got usable clips; otherwise fall through to heuristic fallback
            if clips:
                return clips
    except Exception as e:
        print(f"[AI Scorer] Failed to parse LLM response: {e}. Raw response: {raw_text}")

    # Heuristic fallback — always returns clips even if AI parsing fails or produces empty results.
    sorted_candidates = sorted(candidates, key=lambda x: x.get("heuristic_score", 0), reverse=True)
    fallback_clips: list[ClipCandidate] = []
    for cand in sorted_candidates:
        # Convert to ClipCandidate with placeholder scoring info
        clip = ClipCandidate(
            start=cand["start"],
            end=cand["end"],
            duration=cand["duration"],
            text=cand["text"],
            score=cand.get("heuristic_score", 0),
            title="Untitled Clip",
            reason="Fallback heuristic selection",
            description="",
            hashtags="#Shorts",
            pinned_comment=""
        )
        # Ensure low overlap with already selected clips (max 30%)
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
    scenes: list = None
) -> list[ClipCandidate]:
    """Full pipeline: window → heuristic → AI rank."""
    candidates = build_candidate_windows(
        segments,
        video_path=video_path,
        min_dur=settings.MIN_CLIP_DURATION,
        max_dur=settings.MAX_CLIP_DURATION,
        scenes=scenes
    )
    if not candidates:
        return []
    return await ai_score_candidates(candidates, top_n=min(top_n, settings.CLIPS_PER_VIDEO))
