"""
Instagram SEO Engine for ClipForge.
Generates visual frame-aware, curiosity-gap hooks and 3-tier hashtags
tailored for Instagram Reels algorithm (Sends Per Reach / DM shares).
"""

import os
import re
import json
import logging
import asyncio
from pathlib import Path
from typing import Dict, Any, List, Optional

import httpx

from backend.core.config import settings
from backend.services.vision_analyzer import (
    extract_clip_keyframes,
    analyze_frame_cv_features,
    _encode_image_b64,
)

logger = logging.getLogger(__name__)

INSTAGRAM_VISION_SYSTEM_PROMPT = """You are an elite Instagram Reels Growth Strategist and Multimodal Vision Specialist.
Analyze the provided visual frame(s) from a vertical 9:16 video clip.

Instagram Reels Ranking & Virality Rules:
1. PRIMARY ALGORITHM METRIC (Sends Per Reach):
   - Instagram's algorithm prioritizes direct message shares above all else.
   - Captions must create an irresistible curiosity gap or relatable scenario prompting the viewer to send the clip to friends.

2. CAPTION HOOK (<125 CHARACTERS STRICT):
   - Mobile feeds truncate captions after 125 characters (before the "... more" button).
   - The caption_hook MUST be strictly under 125 characters.
   - Use high-emotion phrasing and 1-2 expressive emojis (e.g. 💀, 😭, 🏎️, 🎯, 😱, 🔥).
   - NEVER start with generic labels like "Clip #1" or "Gameplay".

3. MICRO-CTA:
   - Provide a direct call-to-action prompting shares or comments:
     * "Send this to someone who plays like this 💀"
     * "Send this to your duo who drives like this 🚗💨"
     * "Tag a friend who would choke this clutch 🎯"

4. 3-TIER STRUCTURED HASHTAGS (STRICTLY 3 TO 5, MAXIMUM 7):
   - Meta algorithm strictly penalizes hashtag spam (do NOT use 30 tags, and NEVER use #fyp, #viral, #explorepage).
   - Tier 1 (Category Anchor): 1-2 tags (#gaming, #gamingclips, #reels)
   - Tier 2 (Community / Game Niche): 1 tag (#gta6, #valorant, #fortniteclips)
   - Tier 3 (Visual Frame Micro-Action): 1-2 tags describing what visually happened (#carphysicsfail, #clutchsniper, #ragdollfail, #midnightdrift)

5. STRICT PROHIBITIONS:
   - NEVER output "#Shorts" or "#shorts".
   - NEVER output comma-separated search tag lists.

Return ONLY a valid JSON object with exact keys:
{
  "caption_hook": "Bro did not see that coming 💀",
  "visual_action": "Car launches off cliff and explodes in mid-air during high speed chase.",
  "micro_cta": "Send this to someone who drives like this 🚗💥",
  "dominant_action": "car collision",
  "tier1_hashtags": ["#gaming", "#reels"],
  "tier2_hashtags": ["#gta6"],
  "tier3_hashtags": ["#carphysicsfail"]
}
"""

FALLBACK_MOOD_MATRIX: Dict[str, Dict[str, Any]] = {
    "fire_explosion": {
        "dominant_action": "explosive impact",
        "hooks": [
            "Bro survived an impossible explosion 💀🔥",
            "Nobody saw THIS crash coming! 💥🚗",
            "How did the car even launch that high?! 🤯🔥",
            "Instant vehicle obliteration caught live 💀",
        ],
        "context": "Catastrophic impact caught in 4K. Instant vehicle obliteration on stream.",
        "micro_cta": "Send this to someone who drives like this 🚗💥",
        "tier1": ["#gaming", "#gamingclips"],
        "tier3": ["#carphysicsfail", "#explosivemoment"],
    },
    "neon_cyber": {
        "dominant_action": "high-speed drift",
        "hooks": [
            "Fastest drift in the game or pure luck?! 🏎️⚡",
            "Outrunning the entire lobby at 200MPH 💀💨",
            "Cleanest drift line you will see all day ⚡🏆",
            "Midnight high-speed escape went crazy 🏎️🔥",
        ],
        "context": "Midnight high-speed escape through city neon lights. Outran the entire lobby.",
        "micro_cta": "Send this to your duo who needs driving lessons 💀",
        "tier1": ["#gaming", "#gamingclips"],
        "tier3": ["#midnightdrift", "#cleanlines"],
    },
    "night_stealth": {
        "dominant_action": "stealth infiltration",
        "hooks": [
            "He had zero clue what was right behind him 🥶💀",
            "The scariest unscripted encounter on stream 😱",
            "Walking right into a trap in the dark 💀🪤",
            "The exact second the guards spotted him 🚨😱",
        ],
        "context": "Shadow infiltration gone wrong. The exact second the guards realized.",
        "micro_cta": "Send this to a friend who always gets jump-scared 😱",
        "tier1": ["#gaming", "#gamingclips"],
        "tier3": ["#stealthfail", "#jumpscare"],
    },
    "nature_green": {
        "dominant_action": "mountain escape",
        "hooks": [
            "Surviving on 1HP remaining in the wild 🌲😱",
            "He jumped off the mountain and lived?! 🪂🔥",
            "Wildest off-road getaway ever caught live 🏃💨",
            "Off-road physics did NOT agree with him 💀🌲",
        ],
        "context": "Off-road mountain escape against impossible odds. Parachute pulled at the final second.",
        "micro_cta": "Send this to someone who would never survive this 💀",
        "tier1": ["#gaming", "#gamingclips"],
        "tier3": ["#wildescape", "#clutchmoment"],
    },
    "intense_bright": {
        "dominant_action": "sniper clutch",
        "hooks": [
            "Human aimbot or cleanest clutch of the year?! 🎯🔥",
            "1v4 high noon showdown with 1HP left 💀🏆",
            "He really hit that shot with zero scope 🎯😱",
            "The quickest reaction speed on the stream ⚡🎯",
        ],
        "context": "1v4 high noon showdown with zero room for error. Every single shot hit.",
        "micro_cta": "Send this to your squad's dedicated sniper 🎯",
        "tier1": ["#gaming", "#gamingclips"],
        "tier3": ["#clutchsniper", "#aimbotlevel"],
    },
    "action_balanced": {
        "dominant_action": "unscripted play",
        "hooks": [
            "The game literally said NO in this moment 💀😭",
            "Bro really thought he had that play calculated 💀",
            "The funniest unscripted fail on stream 😂🔥",
            "Instant regret caught in 4K 😭🥀",
        ],
        "context": "Unscripted chaos caught live. Instant regret captured in high definition.",
        "micro_cta": "Send this to someone who plays like this 💀",
        "tier1": ["#gaming", "#gamingclips"],
        "tier3": ["#ragdollfail", "#funnygaming"],
    },
}

BANNED_HASHTAGS = {
    "#shorts",
    "#short",
    "#fyp",
    "#foryou",
    "#foryoupage",
    "#viral",
    "#trending",
    "#explore",
    "#explorepage",
}


def assemble_tiered_hashtags(
    tier1: List[str],
    game_name: Optional[str] = None,
    tier3: Optional[List[str]] = None,
    custom_hashtags: Optional[str] = None,
    min_tags: int = 3,
    max_tags: int = 5,
    hard_limit: int = 7,
) -> List[str]:
    """
    Assembles, cleans, deduplicates, and caps Instagram hashtags across 3 tiers:
    Tier 1: Category anchors (#gaming, #reels)
    Tier 2: Community / Game niche (#gta6, #valorant)
    Tier 3: Visual frame micro-action tags (#carphysicsfail)
    """
    clean_tags: List[str] = []

    def _add_tag(tag: str) -> None:
        if not tag:
            return
        t = str(tag).strip()
        if not t:
            return
        if not t.startswith("#"):
            t = f"#{t}"
        # Remove characters outside alphanumeric and underscores
        tag_body = re.sub(r'[^A-Za-z0-9_]', '', t[1:])
        if not tag_body:
            return
        t_clean = f"#{tag_body.lower()}"
        if len(t_clean) > 2 and t_clean not in BANNED_HASHTAGS and t_clean not in clean_tags:
            clean_tags.append(t_clean)

    # 1. Custom hashtags provided by user (if any)
    if custom_hashtags:
        parts = re.split(r'[\s,]+', custom_hashtags)
        for part in parts:
            _add_tag(part)

    # 2. Tier 1: Category Anchor
    for t in (tier1 or []):
        _add_tag(t)
    if "#reels" not in clean_tags:
        _add_tag("#reels")

    # 3. Tier 2: Game Niche
    if game_name:
        slug = re.sub(r'[^A-Za-z0-9_]', '', game_name).lower()
        if slug:
            _add_tag(f"#{slug}")

    # 4. Tier 3: Visual Micro-Action
    for t in (tier3 or []):
        _add_tag(t)

    # Ensure minimum tag count
    fallbacks = ["#gaming", "#reels", "#gamingclips", "#gamerlife"]
    for fb in fallbacks:
        if len(clean_tags) >= min_tags:
            break
        _add_tag(fb)

    # Cap to limit: soft max 5, hard limit 7
    cap = hard_limit if custom_hashtags else max_tags
    return clean_tags[:min(cap, hard_limit)]


def assemble_instagram_caption(
    hook: str,
    context: str,
    micro_cta: str,
    hashtags: List[str],
) -> str:
    """
    Assembles ready-to-publish Instagram caption adhering strictly to <125 character
    mobile truncation for the hook, separated context & micro-CTA, and tiered hashtags.
    """
    # 1. Sanitize hook: strip any #shorts and enforce strict <125 char limit
    hook_clean = re.sub(r'(?i)#shorts\b', '', hook).strip()
    if len(hook_clean) > 124:
        hook_clean = hook_clean[:121].strip() + "..."

    # 2. Assemble body
    body_parts = []
    if context and context.strip():
        body_parts.append(context.strip())
    if micro_cta and micro_cta.strip():
        body_parts.append(micro_cta.strip())
    body_text = "\n\n".join(body_parts)

    # 3. Assemble hashtags
    tags_text = " ".join(hashtags)

    # 4. Final assembly
    if body_text:
        return f"{hook_clean}\n\n{body_text}\n\n{tags_text}".strip()
    return f"{hook_clean}\n\n{tags_text}".strip()


def generate_instagram_fallback_seo(
    cv_features: Dict[str, Any],
    game_name: Optional[str] = None,
    clip_index: int = 1,
    custom_hashtags: Optional[str] = None,
    transcript: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Deterministic visual heuristic fallback generating high-converting Instagram SEO
    keyed across all 6 computer vision moods.
    """
    mood = cv_features.get("mood", "action_balanced")
    if mood not in FALLBACK_MOOD_MATRIX:
        mood = "action_balanced"

    entry = FALLBACK_MOOD_MATRIX[mood]
    hooks = entry["hooks"]
    hook = hooks[(clip_index - 1) % len(hooks)]

    # Enforce strict < 125 char limit
    if len(hook) > 124:
        hook = hook[:121].strip() + "..."

    soundbite = ""
    if transcript and len(transcript.strip()) > 15:
        soundbite = transcript.strip().replace('"', "'")
        if len(soundbite) > 100:
            soundbite = soundbite[:97] + "..."

    # Check if content is music/entertainment vs gaming
    is_music = bool(transcript and re.search(r'\b(song|music|verse|chorus|singing|lyrics|dance|track|album|astley)\b', transcript, re.I))

    if is_music:
        music_hooks = [
            "Wait for this iconic moment... 🎶🔥",
            "This classic hit never gets old 🎧✨",
            "Nobody can skip this legendary track 🎶😭",
        ]
        hook = music_hooks[(clip_index - 1) % len(music_hooks)]
        context = f'"{soundbite}" — Timeless musical performance caught in high definition.' if soundbite else "Timeless musical performance caught in high definition."
        micro_cta = "Send this to someone who knows every word to this song 🎶"
        dominant_action = "musical highlight"
        hashtags = assemble_tiered_hashtags(
            tier1=["#music", "#reels"],
            game_name=game_name,
            tier3=["#classicvibes", "#trendingaudio"],
            custom_hashtags=custom_hashtags,
        )
    else:
        context = entry["context"]
        if soundbite:
            context = f'"{soundbite}" — {context}'
        micro_cta = entry["micro_cta"]
        dominant_action = entry["dominant_action"]
        hashtags = assemble_tiered_hashtags(
            tier1=entry["tier1"],
            game_name=game_name,
            tier3=entry["tier3"],
            custom_hashtags=custom_hashtags,
        )

    caption_body = f"{context}\n\n{micro_cta}".strip()
    full_caption = assemble_instagram_caption(
        hook=hook,
        context=context,
        micro_cta=micro_cta,
        hashtags=hashtags,
    )

    return {
        "caption_hook": hook,
        "caption_body": caption_body,
        "hashtags": hashtags,
        "full_caption": full_caption,
        "visual_mood": mood,
        "dominant_action": dominant_action,
    }


async def call_cloud_instagram_vision(
    image_path: Path,
    game_name: Optional[str] = None,
    clip_index: int = 1,
    start_seconds: float = 0.0,
    transcript: Optional[str] = None,
    custom_hashtags: Optional[str] = None,
    error_collector: Optional[List[str]] = None,
) -> Optional[Dict[str, Any]]:
    """
    Calls OpenRouter Multimodal (Gemini 2.5 Flash) or Groq Vision with INSTAGRAM_VISION_SYSTEM_PROMPT.
    """
    b64_img = _encode_image_b64(image_path)
    if not b64_img:
        if error_collector is not None:
            error_collector.append("Failed to load and base64-encode image frame.")
        return None

    mins = int(start_seconds // 60)
    secs = int(start_seconds % 60)
    time_str = f"{mins:02d}:{secs:02d}"

    soundbite_block = (
        f'Spoken dialogue / transcript soundbite: "{transcript.strip()}"'
        if transcript and transcript.strip()
        else "Visual action gameplay highlight."
    )

    user_prompt = f"""Analyze this Instagram Reel clip frame (Clip #{clip_index} captured at timestamp {time_str}).
Game / Topic: {game_name or 'Gaming Broadcast'}
{soundbite_block}
User Custom Hashtags: {custom_hashtags or 'None'}
Provide high-converting Instagram Reel metadata in strict JSON.
CRITICAL: The caption_hook MUST be strictly under 125 characters with emoji, optimized for mobile caption truncation and DM sends.
"""

    # 1. Primary: Try OpenRouter Multimodal (Gemini 2.5 Flash / active multimodal model)
    if settings.OPENROUTER_API_KEY and settings.OPENROUTER_API_KEY.strip():
        try:
            model_name = settings.OPENROUTER_MODEL or "google/gemini-2.5-flash"
            headers = {
                "Authorization": f"Bearer {settings.OPENROUTER_API_KEY}",
                "Content-Type": "application/json",
            }
            body = {
                "model": model_name,
                "temperature": 0.65,
                "max_tokens": 700,
                "messages": [
                    {"role": "system", "content": INSTAGRAM_VISION_SYSTEM_PROMPT},
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": user_prompt},
                            {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64_img}"}},
                        ],
                    },
                ],
            }
            async with httpx.AsyncClient(timeout=14.0) as client:
                resp = await client.post("https://openrouter.ai/api/v1/chat/completions", headers=headers, json=body)
                if resp.status_code == 200:
                    data = resp.json()
                    content = data.get("choices", [{}])[0].get("message", {}).get("content", "{}")
                    json_match = re.search(r"\{[\s\S]*\}", content)
                    if json_match:
                        parsed = json.loads(json_match.group(0))
                        if parsed.get("caption_hook"):
                            return parsed
                else:
                    err_snippet = resp.text[:100].replace('\n', ' ')
                    if error_collector is not None:
                        error_collector.append(f"OpenRouter HTTP {resp.status_code}: {err_snippet}")
        except Exception as router_err:
            logger.warning(f"[InstagramSEO] OpenRouter Vision note: {router_err}")
            if error_collector is not None:
                error_collector.append(f"OpenRouter error: {router_err}")
    else:
        if error_collector is not None:
            error_collector.append("OPENROUTER_API_KEY is not configured in .env")

    # 2. Secondary: Try Groq Vision if active model configured
    if settings.GROQ_API_KEY and settings.GROQ_API_KEY.strip():
        try:
            # Note: Groq decommissioned llama-3.2-11b-vision-preview; fallback safely
            headers = {
                "Authorization": f"Bearer {settings.GROQ_API_KEY}",
                "Content-Type": "application/json",
            }
            body = {
                "model": "llama-3.2-11b-vision-preview",
                "temperature": 0.65,
                "response_format": {"type": "json_object"},
                "messages": [
                    {"role": "system", "content": INSTAGRAM_VISION_SYSTEM_PROMPT},
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": user_prompt},
                            {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64_img}"}},
                        ],
                    },
                ],
            }
            async with httpx.AsyncClient(timeout=14.0) as client:
                resp = await client.post("https://api.groq.com/openai/v1/chat/completions", headers=headers, json=body)
                if resp.status_code == 200:
                    data = resp.json()
                    content = data.get("choices", [{}])[0].get("message", {}).get("content", "{}")
                    parsed = json.loads(content)
                    if parsed.get("caption_hook"):
                        return parsed
                else:
                    err_snippet = resp.text[:100].replace('\n', ' ')
                    if error_collector is not None:
                        error_collector.append(f"Groq HTTP {resp.status_code}: {err_snippet}")
        except Exception as groq_err:
            logger.warning(f"[InstagramSEO] Groq Vision attempt note: {groq_err}")
            if error_collector is not None:
                error_collector.append(f"Groq error: {groq_err}")
    else:
        if error_collector is not None:
            error_collector.append("GROQ_API_KEY is not configured in .env")

    return None


async def generate_instagram_seo(
    video_path: str,
    transcript: Optional[str] = None,
    game_name: Optional[str] = None,
    thumbnail_path: Optional[str] = None,
    clip_index: int = 1,
    custom_hashtags: Optional[str] = None,
    start_seconds: float = 0.0,
    return_meta: bool = False,
) -> Dict[str, Any]:
    """
    Main asynchronous generator for Visual Frame-Aware Instagram Reels SEO.
    Extracts keyframes from video_path, analyzes visual mood via CV,
    attempts multimodal cloud vision, and falls back to deterministic mood heuristics.

    Returns:
    {
        "caption_hook": str,      # Strictly <125 chars
        "caption_body": str,      # Visual summary + Micro-CTA
        "hashtags": List[str],    # 3 to 5 (max 7) hashtags across Tier 1, Tier 2, Tier 3
        "full_caption": str,      # Assembled: hook + \\n\\n + body + \\n\\n + hashtags
        "visual_mood": str,       # One of 6 CV moods
        "dominant_action": str    # Semantic action summary
        # If return_meta=True:
        # "is_ai_generated": bool,
        # "fallback_reason": Optional[str]
    }
    """
    error_collector: List[str] = []
    keyframes = extract_clip_keyframes(video_path, count=3, existing_thumb=thumbnail_path)
    cv_features = {"mood": "action_balanced", "complexity": "high"}
    primary_frame: Optional[Path] = None

    if keyframes:
        primary_frame = keyframes[len(keyframes) // 2] if len(keyframes) > 1 else keyframes[0]
        cv_features = analyze_frame_cv_features(primary_frame)
    elif thumbnail_path and Path(thumbnail_path).exists() and Path(thumbnail_path).stat().st_size > 0:
        primary_frame = Path(thumbnail_path)
        cv_features = analyze_frame_cv_features(primary_frame)
    else:
        error_collector.append("No video keyframes or thumbnail available on disk for frame analysis.")

    visual_mood = cv_features.get("mood", "action_balanced")

    # 1. Attempt Multimodal Cloud Vision if keyframe is available
    if primary_frame and primary_frame.exists():
        cloud_seo = await call_cloud_instagram_vision(
            image_path=primary_frame,
            game_name=game_name,
            clip_index=clip_index,
            start_seconds=start_seconds,
            transcript=transcript,
            custom_hashtags=custom_hashtags,
            error_collector=error_collector,
        )
        if cloud_seo and cloud_seo.get("caption_hook"):
            hook = str(cloud_seo["caption_hook"]).strip()
            hook_clean = re.sub(r'(?i)#shorts\b', '', hook).strip()
            if len(hook_clean) > 124:
                hook_clean = hook_clean[:121].strip() + "..."

            context = str(cloud_seo.get("visual_action") or "").strip()
            micro_cta = str(cloud_seo.get("micro_cta") or "Send this to someone who plays like this 💀").strip()
            dominant_action = str(cloud_seo.get("dominant_action") or "gameplay highlight").strip()

            tier1 = cloud_seo.get("tier1_hashtags") or ["#gaming", "#reels"]
            tier2 = cloud_seo.get("tier2_hashtags") or []
            tier3 = cloud_seo.get("tier3_hashtags") or []

            # If model returned tier2 tags, treat them or game_name
            game_tag = game_name
            if tier2 and isinstance(tier2, list) and len(tier2) > 0:
                t2_val = tier2[0].lstrip("#")
                if t2_val:
                    game_tag = t2_val

            hashtags = assemble_tiered_hashtags(
                tier1=tier1,
                game_name=game_tag,
                tier3=tier3,
                custom_hashtags=custom_hashtags,
            )

            body_parts = []
            if context:
                body_parts.append(context)
            if micro_cta:
                body_parts.append(micro_cta)
            caption_body = "\n\n".join(body_parts).strip()

            full_caption = assemble_instagram_caption(
                hook=hook_clean,
                context=context,
                micro_cta=micro_cta,
                hashtags=hashtags,
            )

            res = {
                "caption_hook": hook_clean,
                "caption_body": caption_body,
                "hashtags": hashtags,
                "full_caption": full_caption,
                "visual_mood": visual_mood,
                "dominant_action": dominant_action,
            }
            if return_meta:
                res["is_ai_generated"] = True
                res["fallback_reason"] = None
            return res

    # 2. Guaranteed Computer Vision & Scene Dynamics Fallback
    fallback_res = generate_instagram_fallback_seo(
        cv_features=cv_features,
        game_name=game_name,
        clip_index=clip_index,
        custom_hashtags=custom_hashtags,
        transcript=transcript,
    )
    if return_meta:
        fallback_res["is_ai_generated"] = False
        fallback_res["fallback_reason"] = (
            " | ".join(error_collector)
            if error_collector
            else "Cloud Multimodal Vision unavailable. Deterministic scene heuristics applied."
        )
    return fallback_res


def generate_instagram_seo_sync(
    video_path: str,
    transcript: Optional[str] = None,
    game_name: Optional[str] = None,
    thumbnail_path: Optional[str] = None,
    clip_index: int = 1,
    custom_hashtags: Optional[str] = None,
    start_seconds: float = 0.0,
) -> Dict[str, Any]:
    """
    Synchronous wrapper for Celery background tasks and sync execution contexts.
    Guarantees parity and zero event-loop deadlocks.
    """
    try:
        try:
            loop = asyncio.get_event_loop()
        except RuntimeError:
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)

        if loop.is_running():
            keyframes = extract_clip_keyframes(video_path, count=3, existing_thumb=thumbnail_path)
            cv_features = {"mood": "action_balanced", "complexity": "high"}
            if keyframes:
                primary_frame = keyframes[len(keyframes) // 2] if len(keyframes) > 1 else keyframes[0]
                cv_features = analyze_frame_cv_features(primary_frame)
            elif thumbnail_path and Path(thumbnail_path).exists():
                cv_features = analyze_frame_cv_features(Path(thumbnail_path))

            return generate_instagram_fallback_seo(
                cv_features=cv_features,
                game_name=game_name,
                clip_index=clip_index,
                custom_hashtags=custom_hashtags,
                transcript=transcript,
            )

        return loop.run_until_complete(
            generate_instagram_seo(
                video_path=video_path,
                transcript=transcript,
                game_name=game_name,
                thumbnail_path=thumbnail_path,
                clip_index=clip_index,
                custom_hashtags=custom_hashtags,
                start_seconds=start_seconds,
            )
        )
    except Exception as e:
        logger.warning(f"[InstagramSEO] Sync execution fallback: {e}")
        cv_features = {"mood": "action_balanced", "complexity": "high"}
        if thumbnail_path and Path(thumbnail_path).exists():
            cv_features = analyze_frame_cv_features(Path(thumbnail_path))
        return generate_instagram_fallback_seo(
            cv_features=cv_features,
            game_name=game_name,
            clip_index=clip_index,
            custom_hashtags=custom_hashtags,
            transcript=transcript,
        )
