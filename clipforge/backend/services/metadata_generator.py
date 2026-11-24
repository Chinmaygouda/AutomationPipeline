"""
Metadata Generator — generates YouTube Shorts metadata from clip transcript using LLM.

Generates:
- Title (< 60 chars)
- Description (200–300 words + 5 hashtags)
- Tags/Hashtags (15–20)
- Pinned comment (< 100 chars, CTA)
"""
import json
import re
from pathlib import Path
from typing import Optional




# ── LLM Metadata Generation ───────────────────────────────────────────────────

def _build_metadata_prompt(transcript: str, clip_title: str, clip_duration: float) -> str:
    """Build the LLM prompt for metadata generation."""
    return f"""You are a YouTube Shorts growth expert. Generate viral metadata for this short clip.

CLIP TITLE: {clip_title}
CLIP DURATION: {clip_duration:.0f} seconds
TRANSCRIPT:
{transcript[:2000]}

Generate metadata in this EXACT JSON format (no markdown, no code blocks, just raw JSON):
{{
  "title": "...",
  "variant_b_title": "...",
  "description": "...",
  "tags": ["tag1", "tag2", "..."],
  "pinned_comment": "..."
}}

RULES:
- title: (Variant A) Under 60 characters. Punchy, curiosity-driven, no clickbait. Include 1 relevant emoji.
- variant_b_title: (Variant B) Under 60 characters. Bold, high-energy hook. Must be distinct from Variant A. Include 1 relevant emoji.
- description: 200-300 words. Hook in first line. Tell the story. End with 5 hashtags on their own line. (e.g. #Shorts #viral #trending)
- tags: Exactly 15 tags. Mix of broad (shorts, viral) and specific (topic keywords). No # prefix.
- pinned_comment: Under 100 characters. Strong CTA (e.g. "Follow for more! 🔥 Comment your thoughts below 👇")

Respond with ONLY the raw JSON object. No explanations."""


def _parse_metadata_response(raw: str, clip_title: str = "") -> dict:
    """Parse and validate LLM response into metadata dict with Golden Triangle SEO."""
    # Strip markdown code fences if present
    raw = raw.strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```[a-z]*\n?", "", raw)
        raw = re.sub(r"\n?```$", "", raw)
    raw = raw.strip()

    data = json.loads(raw)

    title = str(data.get("title", "")).strip()[:58]
    if title and "#shorts" not in title.lower():
        if len(title) > 50:
            title = title[:49].strip()
        title = f"{title} #Shorts"

    variant_b_title = str(data.get("variant_b_title", "")).strip()[:58]
    if not variant_b_title:
        variant_b_title = title  # Fallback if model misses it
    elif "#shorts" not in variant_b_title.lower():
        if len(variant_b_title) > 50:
            variant_b_title = variant_b_title[:49].strip()
        variant_b_title = f"{variant_b_title} #Shorts"

    description = str(data.get("description", "")).strip()
    # Ensure Golden Triangle hashtags are present in description
    if "#Shorts" not in description and "#shorts" not in description:
        description = f"{description}\n\n#Shorts #gaming #viral #trending #highlights"

    tags = data.get("tags", [])
    if isinstance(tags, list):
        cleaned_tags = [str(t).strip().lstrip("#") for t in tags if str(t).strip()]
    else:
        cleaned_tags = ["Shorts", "gaming", "viral", "trending", "highlights"]

    # Budget cap: 350 characters total
    final_tags = []
    curr_chars = 0
    for t in cleaned_tags:
        if curr_chars + len(t) + 1 <= 350 and len(final_tags) < 15:
            final_tags.append(t)
            curr_chars += len(t) + 1
    if not final_tags:
        final_tags = ["Shorts", "gaming", "viral", "trending", "highlights"]

    pinned_comment = str(data.get("pinned_comment", "")).strip()[:100]

    return {
        "title": title or f"{clip_title[:50]} #Shorts",
        "variant_b_title": variant_b_title or title or f"{clip_title[:50]} #Shorts",
        "description": description,
        "tags": final_tags,
        "pinned_comment": pinned_comment or "🔔 Follow for more! Drop a comment below 👇",
    }


async def generate_metadata(
    transcript: str,
    clip_title: str,
    clip_duration: float,
    segments: Optional[list[dict]] = None,
    max_retries: int = 3,
    video_path: Optional[str] = None,
    thumbnail_path: Optional[str] = None,
    category: str = "gaming",
    custom_hashtags: Optional[str] = None,
    clip_index: int = 1,
    start_seconds: float = 0.0,
) -> dict:
    """
    Generate full YouTube Shorts metadata from transcript and/or visual frames using LLM.

    Returns:
        {
          "title": str,
          "variant_b_title": str,
          "description": str,
          "tags": list[str],
          "pinned_comment": str,
        }
    """
    # 0. If video/thumbnail exists and transcript is minimal/empty, use Vision Frame Analysis
    if (video_path and Path(video_path).exists()) or (thumbnail_path and Path(thumbnail_path).exists()):
        if not transcript or len(transcript.strip()) < 30:
            try:
                from backend.services.vision_analyzer import analyze_clip_vision
                vision_seo = await analyze_clip_vision(
                    video_path=video_path or thumbnail_path or "",
                    thumbnail_path=thumbnail_path,
                    source_title=clip_title,
                    channel_name="",
                    category=category,
                    custom_hashtags=custom_hashtags,
                    clip_index=clip_index,
                    start_seconds=start_seconds,
                    transcript_text=transcript,
                )
                if vision_seo and vision_seo.get("title"):
                    return {
                        "title": vision_seo["title"][:58],
                        "variant_b_title": (vision_seo.get("hook_headline", clip_title) + " #Shorts")[:58],
                        "description": vision_seo["description"],
                        "tags": vision_seo["tags"],
                        "pinned_comment": "🔔 Follow for more! Drop a comment below 👇",
                    }
            except Exception as v_err:
                print(f"[MetadataGen] Vision analysis attempt warning: {v_err}. Continuing...")

    from backend.services.llm_router import route_and_generate

    prompt = _build_metadata_prompt(transcript, clip_title, clip_duration)

    last_err = None
    for attempt in range(1, max_retries + 1):
        try:
            print(f"[MetadataGen] Attempt {attempt}/{max_retries} - generating metadata...")
            raw = await route_and_generate(prompt)
            metadata = _parse_metadata_response(raw, clip_title=clip_title)
            safe_title = metadata['title'].encode('ascii', 'ignore').decode('ascii')
            print(f"[MetadataGen] Generated: '{safe_title}'")
            return metadata
        except Exception as e:
            last_err = e
            print(f"[MetadataGen] Attempt {attempt} failed: {e}")

    # Fallback: return deterministic vision heuristic metadata if LLM fails
    print(f"[MetadataGen] All attempts failed ({last_err}). Using deterministic SEO fallback.")
    try:
        from backend.services.vision_analyzer import generate_visual_heuristic_seo
        fb = generate_visual_heuristic_seo(
            cv_features={"mood": "action_balanced", "complexity": "high"},
            source_title=clip_title,
            channel_name="",
            category=category,
            custom_hashtags=custom_hashtags,
            clip_index=clip_index,
            start_seconds=start_seconds,
            transcript_text=transcript,
        )
        return {
            "title": fb["title"][:58],
            "variant_b_title": (fb.get("hook_headline", clip_title) + " #Shorts")[:58],
            "description": fb["description"],
            "tags": fb["tags"],
            "pinned_comment": "🔔 Follow for more! Drop a comment below 👇",
        }
    except Exception:
        safe_idx = max(0, int(clip_index) - 1)
        fallback_titles = [
            f"{clip_title[:45]} #{clip_index} #Shorts",
            f"Insane {clip_title[:45]} Moment! 😱 #Shorts",
            f"You Won't Believe THIS In {clip_title[:35]}! 💀 #Shorts",
            f"The Craziest Play In {clip_title[:40]}! 🔥 #Shorts",
            f"{clip_title[:45]} Gone WRONG! 🚨 #Shorts",
        ]
        chosen_title = fallback_titles[safe_idx % len(fallback_titles)]
        return {
            "title": chosen_title,
            "variant_b_title": (clip_title + f" (Part {clip_index})")[:58],
            "description": f"{transcript[:200]}\n\n#Shorts #gaming #viral #trending #highlights",
            "tags": ["Shorts", "gaming", "viral", "trending", "highlights", "clips", "moments"],
            "pinned_comment": "🔔 Follow for more! Drop a comment below 👇",
        }
