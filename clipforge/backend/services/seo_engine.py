"""
YouTube Shorts Algorithmic SEO Engine
====================================
Generates high-CTR curiosity-gap hook titles, search-frontloaded descriptions,
and tiered viral tags optimized for YouTube Shorts algorithm indexing and search visibility.
Uses Groq / OpenRouter cloud AI when configured, with robust deterministic heuristic fallback.
"""

import re
import json
import logging
from typing import Dict, Any, List, Optional
import httpx

from backend.core.config import settings

logger = logging.getLogger(__name__)

SYSTEM_PROMPT = """You are an elite YouTube Shorts Growth & SEO Algorithm Strategist.
Your goal is to generate MAXIMUM-CLICKTHROUGH, SEARCH-OPTIMIZED metadata for a YouTube Short based on the transcript and video context.

YouTube Shorts SEO & Algorithm Rules:
1. TITLE:
   - Strict length: Under 60 characters (absolute maximum 70 characters).
   - Must have an irresistible curiosity gap, unexpected twist, or high emotional punch.
   - Frontload the primary search keyword (e.g., game title, entity, or specific topic).
   - Must end with '#Shorts'.
   - Examples: "He Actually Did THIS in GTA 6?! 😱 #Shorts", "The Most Illegal Move in GTA 6! 💀 #Shorts", "You Won't Believe What He Said! 🤯 #Shorts".
   - NEVER use generic titles like "Live Stream Highlight" or "Clip #1".

2. DESCRIPTION:
   - Line 1-2 (first 120-150 characters): High-intent search hook summarizing the key moment (visible before the fold).
   - 2-3 sentences providing context with rich search keywords.
   - Clean source attribution.
   - 3-5 targeted viral hashtags at the very bottom (e.g., #Shorts #GTA6 #gaming #trending #viral).

3. TAGS:
   - Provide 10-15 high-volume search tags as an array of strings.
   - Tier 1: Platform reach ("Shorts", "YouTubeShorts", "viral", "trending").
   - Tier 2: Specific niche & entity tags (game title, streamer name, genre).
   - Tier 3: Long-tail search queries ("insane gaming moment", "best stream highlights", "crazy live reaction").

4. HOOK_HEADLINE (Persistent On-Screen Video Header / Banner):
   - Strict length: 3 to 10 words (max 80 characters).
   - A high-engagement viral hook heading displayed persistently on the video throughout the clip (Reels/Shorts viral format).
   - Must capture the emotional punch, curiosity gap, or streamer reaction (e.g., Speed, Kai Cenat, CarryMinati).
   - Must include 1-2 expressive emojis (e.g. 😭, 🤯🔥, 😳💔, 🥀, 💀, 😱).
   - Reference examples from viral GTA 6 Reels:
     * "Realistic game 🥀"
     * "Chicken fight in GTA 6 😭"
     * "The moment Kai Cenat realized Lucia was CHEATING on Jason the entire time 😳💔"
     * "Speed can't believe GTA Added Speed's Family Shop in the Game 🤯🔥"
     * "Speed vs Police in GTA 6 is UNHINGED 💀🚓"

Return ONLY a valid JSON object with exact keys:
{
  "title": "High CTR Hook Title #Shorts",
  "hook_headline": "Speed can't believe GTA Added Speed's Family Shop in the Game 🤯🔥",
  "description": "Engaging description text with keywords and hashtags...",
  "tags": ["Shorts", "viral", "trending", "gaming", "stream moments", ...],
  "hashtags": ["#Shorts", "#GTA6", "#gaming", "#viral", "#highlights"]
}
"""


def _sanitize_title(title: str, max_chars: int = 70) -> str:
    """Sanitize title: strip markdown asterisks, enforce character limit, ensure #Shorts."""
    t = re.sub(r'[*_"`]', '', str(title or '')).strip()
    # Normalize whitespaces
    t = ' '.join(t.split())
    if not t:
        t = "Unbelievable Live Stream Moment 😱 #Shorts"

    # Ensure #Shorts is present
    if "#shorts" not in t.lower():
        t = f"{t} #Shorts"

    if len(t) > max_chars:
        # Trim while preserving #Shorts
        t_base = t.replace("#Shorts", "").replace("#shorts", "").strip()
        excess = len(t_base) + len(" #Shorts") - max_chars
        if excess > 0:
            t_base = t_base[:-excess].strip()
        t = f"{t_base} #Shorts"

    return t[:max_chars]


def _sanitize_hook_headline(headline: str, max_chars: int = 80) -> str:
    """Sanitize persistent on-screen hook headline: strip quotes/markdown, clean #Shorts, enforce length."""
    h = re.sub(r'[*_"`]', '', str(headline or '')).strip()
    h = re.sub(r'#shorts', '', h, flags=re.IGNORECASE).strip()
    h = ' '.join(h.split())
    if not h:
        return "Must Watch Moment 😱"
    return h[:max_chars].strip()


def _build_fallback_seo(
    transcript_text: str,
    source_title: str = "",
    channel_name: str = "",
    category: str = "gaming",
    custom_hashtags: str = None,
) -> Dict[str, Any]:
    """
    Deterministic algorithmic fallback when cloud AI providers are offline or unconfigured.
    Extracts key phrases and constructs high-converting Shorts metadata and on-screen hook headline.
    """
    words = re.findall(r'[A-Za-z0-9]+', transcript_text or '')
    clean_title = re.sub(r'[*_"`|#]', '', source_title or '').strip()
    if clean_title:
        base_entity = clean_title.split("-")[0].split(":")[0].strip()[:30]
    else:
        base_entity = channel_name[:25] if channel_name else "Crazy Live Stream"

    # Identify hook words
    hook_words = ["INSANE", "UNBELIEVABLE", "WAIT FOR IT", "HE DID NOT", "NO WAY", "BIGGEST MISTAKE"]
    chosen_hook = hook_words[len(words) % len(hook_words)]

    candidate_title = f"{chosen_hook}! {base_entity} 😱 #Shorts"
    final_title = _sanitize_title(candidate_title, max_chars=70)

    # Dynamic streamer / action hook headlines matching viral GTA 6 Reels formats
    hook_templates = [
        f"{base_entity} in GTA 6 😭",
        f"The moment {base_entity} realized... 💀",
        f"{chosen_hook} moment in GTA 6 🤯🔥",
        f"{base_entity} can't believe THIS happened 😱",
        f"Realistic game 🥀",
        f"{base_entity} vs Police is UNHINGED 💀🚓",
    ]
    fallback_hook = hook_templates[len(words) % len(hook_templates)]
    final_hook = _sanitize_hook_headline(fallback_hook, max_chars=80)

    # Custom hashtags - prioritize user tags after #Shorts
    user_tags = [h.strip() for h in (custom_hashtags or "").split() if h.startswith("#")]
    default_tags = ["#Shorts"]
    if category.lower() in ("gaming", "20"):
        default_tags.extend(["#gaming", "#viral", "#trending", "#highlights"])
    elif category.lower() in ("podcast", "people"):
        default_tags.extend(["#podcast", "#mindset", "#viral", "#trending"])
    else:
        default_tags.extend(["#viral", "#trending"])

    merged_hashtags = ["#Shorts"] + [t for t in user_tags if t.lower() != "#shorts"] + [t for t in default_tags if t.lower() != "#shorts"]
    merged_hashtags = list(dict.fromkeys(merged_hashtags))[:5]
    hashtags_str = " ".join(merged_hashtags)

    summary_text = (transcript_text[:200] + "...") if len(transcript_text) > 200 else transcript_text
    description_lines = [
        f"Watch this {chosen_hook.lower()} highlight from {base_entity}! Don't forget to like and subscribe for more.",
        "",
        summary_text if summary_text else f"Best moment captured live from {clean_title}.",
        "",
        f"Channel: {channel_name}" if channel_name else "",
        f"Tags: {hashtags_str}",
    ]
    description = "\n".join([line for line in description_lines if line is not None]).strip()

    tags = ["Shorts", "YouTubeShorts", "viral", "trending"]
    if base_entity:
        tags.extend([base_entity, f"{base_entity} gameplay", f"{base_entity} moments"])
    if channel_name:
        tags.append(channel_name)
    tags.extend(["gaming highlights", "crazy moments", "live stream clips", "best reactions"])

    return {
        "title": final_title,
        "hook_headline": final_hook,
        "description": description,
        "tags": list(dict.fromkeys(tags))[:15],
        "hashtags": merged_hashtags,
    }


async def generate_shorts_seo(
    transcript_text: str,
    source_title: str = "",
    channel_name: str = "",
    category: str = "gaming",
    custom_hashtags: str = None,
) -> Dict[str, Any]:
    """
    Generate optimized YouTube Shorts Title, Description, and Tags.
    Tries Groq -> OpenRouter -> Heuristic Fallback.
    """
    user_prompt = f"""Generate YouTube Shorts SEO metadata for this clip:
Source Video Title: {source_title or 'Live Stream Broadcast'}
Channel/Creator: {channel_name or 'Streamer'}
Category: {category}
Custom Hashtags requested: {custom_hashtags or 'None'}

Clip Transcript Soundbite:
\"\"\"{transcript_text.strip() if transcript_text else 'Exciting gaming livestream action highlight.'}\"\"\"

Provide high-CTR curiosity-gap hook title (<70 chars with #Shorts), keyword-rich description, and 10-15 ranked tags in strict JSON.
"""

    # 1. Try Groq if configured
    if settings.GROQ_API_KEY and settings.GROQ_API_KEY.strip():
        try:
            headers = {
                "Authorization": f"Bearer {settings.GROQ_API_KEY}",
                "Content-Type": "application/json",
            }
            body = {
                "model": "llama-3.3-70b-versatile",
                "temperature": 0.4,
                "response_format": {"type": "json_object"},
                "messages": [
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": user_prompt},
                ],
            }
            async with httpx.AsyncClient(timeout=15.0) as client:
                resp = await client.post("https://api.groq.com/openai/v1/chat/completions", headers=headers, json=body)
                if resp.status_code == 200:
                    data = resp.json()
                    content = data.get("choices", [{}])[0].get("message", {}).get("content", "{}")
                    parsed = json.loads(content)
                    if parsed.get("title"):
                        hook_val = parsed.get("hook_headline") or parsed.get("title")
                        return {
                            "title": _sanitize_title(parsed["title"]),
                            "hook_headline": _sanitize_hook_headline(hook_val),
                            "description": str(parsed.get("description", "")).strip(),
                            "tags": list(parsed.get("tags", []))[:15],
                            "hashtags": list(parsed.get("hashtags", ["#Shorts"])),
                        }
        except Exception as groq_err:
            logger.warning(f"[SEO Engine] Groq generation note: {groq_err}. Trying OpenRouter...")

    # 2. Try OpenRouter if configured
    if settings.OPENROUTER_API_KEY and settings.OPENROUTER_API_KEY.strip():
        try:
            from backend.services.llm_router import route_and_generate
            full_prompt = f"{SYSTEM_PROMPT}\n\n{user_prompt}\nReturn JSON strictly matching the requested format."
            content = await route_and_generate(full_prompt)
            # Find json block
            json_match = re.search(r"\{[\s\S]*\}", content)
            if json_match:
                parsed = json.loads(json_match.group(0))
                if parsed.get("title"):
                    hook_val = parsed.get("hook_headline") or parsed.get("title")
                    return {
                        "title": _sanitize_title(parsed["title"]),
                        "hook_headline": _sanitize_hook_headline(hook_val),
                        "description": str(parsed.get("description", "")).strip(),
                        "tags": list(parsed.get("tags", []))[:15],
                        "hashtags": list(parsed.get("hashtags", ["#Shorts"])),
                    }
        except Exception as router_err:
            logger.warning(f"[SEO Engine] OpenRouter generation note: {router_err}. Using deterministic fallback...")

    # 3. Deterministic Heuristic Fallback
    return _build_fallback_seo(
        transcript_text=transcript_text,
        source_title=source_title,
        channel_name=channel_name,
        category=category,
        custom_hashtags=custom_hashtags,
    )


def generate_shorts_seo_sync(
    transcript_text: str,
    source_title: str = "",
    channel_name: str = "",
    category: str = "gaming",
    custom_hashtags: str = None,
) -> Dict[str, Any]:
    """Synchronous wrapper for Celery worker tasks."""
    import asyncio
    try:
        loop = asyncio.get_event_loop()
        if loop.is_running():
            # In a running loop (unlikely inside Celery sync worker)
            return _build_fallback_seo(transcript_text, source_title, channel_name, category, custom_hashtags)
        return loop.run_until_complete(
            generate_shorts_seo(transcript_text, source_title, channel_name, category, custom_hashtags)
        )
    except Exception:
        return _build_fallback_seo(transcript_text, source_title, channel_name, category, custom_hashtags)


def generate_hook_headline_sync(
    transcript_text: str,
    source_title: str = "",
    channel_name: str = "",
    category: str = "gaming",
) -> str:
    """Convenience helper to generate an on-screen viral hook heading synchronously."""
    seo = generate_shorts_seo_sync(
        transcript_text=transcript_text,
        source_title=source_title,
        channel_name=channel_name,
        category=category,
    )
    return seo.get("hook_headline") or f"{source_title[:30]} 😱"

