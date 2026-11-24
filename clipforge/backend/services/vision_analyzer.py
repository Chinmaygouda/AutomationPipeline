"""
Vision Frame Analysis AI Agent
==============================
Analyzes live stream clip keyframes using Multimodal Vision AI (Groq Vision,
OpenRouter, or Gemini Vision) with advanced Computer Vision heuristics fallback.
Generates unique, curiosity-gap titles, on-screen persistent hook headlines,
rich descriptions, and tiered search tags for YouTube Shorts, ensuring clips
never clone the live stream's broadcast title.
"""

import os
import re
import json
import base64
import logging
import tempfile
import subprocess
from pathlib import Path
from typing import Dict, Any, List, Optional, Tuple

import httpx
from PIL import Image, ImageStat
import numpy as np

from backend.core.config import settings

logger = logging.getLogger(__name__)

VISION_SYSTEM_PROMPT = """You are an elite YouTube Shorts Growth & Multimodal Content Strategist.
Analyze the provided visual frame(s) from a live stream clip.

Evaluate the visual action:
- What game, activity, or scene is shown? (e.g., GTA 6, battle royale, racing, horror, clutch moment, funny fail).
- What is the dramatic visual highlight or reaction? (e.g. explosive crash, streamer shock, close-call victory).

Generate HIGH-CONVERTING, VIRAL metadata:
1. TITLE:
   - Must be under 60 characters (max 70).
   - High curiosity gap or emotional hook describing the SPECIFIC visual action.
   - Must end with '#Shorts'.
   - NEVER use the generic stream title or "Live Stream Highlight".
   - Examples: "He Actually Survived THIS Crash?! 😱 #Shorts", "The Most Illegal Move in GTA 6! 💀 #Shorts".

2. HOOK_HEADLINE (On-Screen Banner):
   - 3 to 8 words with 1-2 expressive emojis.
   - Examples: "He wasn't expecting that 💀", "Bro went full rage mode 😭", "Realistic physics in this game 🥀".

3. DESCRIPTION:
   - 2-3 engaging sentences describing the visual moment.
   - Keywords matching the game and action.

4. TAGS:
   - 10-15 ranked tags for YouTube search.

5. HASHTAGS:
   - Minimum 5 viral hashtags (e.g., ["#Shorts", "#gaming", "#GTA6", "#viral", "#clutch", "#trending"]).

Return ONLY a strict JSON object:
{
  "title": "Unique Action Title #Shorts",
  "hook_headline": "Punchy hook headline with emoji 💀",
  "description": "Engaging description with action summary...",
  "tags": ["Shorts", "viral", "trending", "gaming", "stream moment", ...],
  "hashtags": ["#Shorts", "#gaming", "#viral", "#trending", "#highlights"]
}
"""


def extract_clip_keyframes(video_path: str, count: int = 3, existing_thumb: Optional[str] = None) -> List[Path]:
    """
    Extracts evenly spaced keyframes from a video clip.
    Returns list of paths to temporary JPEG images.
    """
    v_path = Path(video_path)
    if not v_path.exists() or v_path.stat().st_size == 0:
        if existing_thumb and Path(existing_thumb).exists():
            return [Path(existing_thumb)]
        return []

    # Probe duration
    dur = 60.0
    try:
        probe_cmd = [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            str(v_path)
        ]
        res = subprocess.run(probe_cmd, capture_output=True, text=True, timeout=10)
        if res.returncode == 0 and res.stdout.strip():
            dur = max(2.0, float(res.stdout.strip()))
    except Exception:
        dur = 60.0

    keyframes: List[Path] = []
    # If existing thumbnail is valid, use it as first keyframe
    if existing_thumb and Path(existing_thumb).exists() and Path(existing_thumb).stat().st_size > 0:
        keyframes.append(Path(existing_thumb))

    temp_dir = Path(tempfile.gettempdir()) / "clipforge_vision_frames"
    temp_dir.mkdir(parents=True, exist_ok=True)

    # Sample timestamps (e.g. at 25%, 50%, 75%)
    ratios = [0.25, 0.50, 0.75]
    for i, ratio in enumerate(ratios):
        if len(keyframes) >= count:
            break
        ts = max(0.5, min(dur - 0.5, dur * ratio))
        out_frame = temp_dir / f"kf_{v_path.stem}_{i}_{int(ts*10)}.jpg"
        if not out_frame.exists() or out_frame.stat().st_size == 0:
            extract_cmd = [
                "ffmpeg", "-y",
                "-ss", f"{ts:.2f}",
                "-i", str(v_path),
                "-vframes", "1",
                "-q:v", "3",
                str(out_frame)
            ]
            try:
                subprocess.run(extract_cmd, capture_output=True, timeout=15)
            except Exception as e:
                logger.warning(f"[VisionAnalyzer] Frame extraction error at {ts}s: {e}")

        if out_frame.exists() and out_frame.stat().st_size > 0:
            keyframes.append(out_frame)

    return keyframes


def analyze_frame_cv_features(image_path: Path) -> Dict[str, Any]:
    """
    Extracts computer vision statistics (brightness, contrast, dominant mood, complexity).
    """
    try:
        with Image.open(image_path) as img:
            rgb_img = img.convert("RGB")
            # Downsample for fast stat computation
            thumb = rgb_img.resize((160, 160))
            stat = ImageStat.Stat(thumb)
            mean_r, mean_g, mean_b = stat.mean[:3]
            var_r, var_g, var_b = stat.var[:3]
            brightness = (mean_r * 0.299 + mean_g * 0.587 + mean_b * 0.114)
            contrast = (var_r + var_g + var_b) ** 0.5

            # Determine dominant color mood
            mood = "action_balanced"
            if brightness < 65:
                mood = "night_stealth"
            elif brightness > 185:
                mood = "intense_bright"
            elif mean_r > mean_g * 1.3 and mean_r > mean_b * 1.3:
                mood = "fire_explosion"
            elif mean_b > mean_g * 1.2 and mean_b > mean_r * 1.2:
                mood = "neon_cyber"
            elif mean_g > mean_r * 1.2 and mean_g > mean_b * 1.2:
                mood = "nature_green"

            # Complexity estimate
            complexity = "high" if contrast > 80 else ("moderate" if contrast > 40 else "calm")

            return {
                "brightness": brightness,
                "contrast": contrast,
                "mood": mood,
                "complexity": complexity,
            }
    except Exception as e:
        logger.warning(f"[VisionAnalyzer] CV feature extraction error: {e}")
        return {
            "brightness": 128.0,
            "contrast": 50.0,
            "mood": "action_balanced",
            "complexity": "high",
        }


def _encode_image_b64(image_path: Path, max_dim: int = 720) -> Optional[str]:
    """Resizes and encodes image to JPEG base64."""
    try:
        with Image.open(image_path) as img:
            rgb_img = img.convert("RGB")
            rgb_img.thumbnail((max_dim, max_dim))
            tmp_io = tempfile.NamedTemporaryFile(suffix=".jpg", delete=False)
            tmp_path = Path(tmp_io.name)
            tmp_io.close()
            rgb_img.save(str(tmp_path), format="JPEG", quality=82)
            b64_data = base64.b64encode(tmp_path.read_bytes()).decode("utf-8")
            try:
                tmp_path.unlink()
            except Exception:
                pass
            return b64_data
    except Exception as e:
        logger.warning(f"[VisionAnalyzer] Base64 encoding error: {e}")
        return None


async def call_cloud_vision(
    image_path: Path,
    source_title: str = "",
    channel_name: str = "",
    category: str = "gaming",
    custom_hashtags: str = None,
    clip_index: int = 1,
    start_seconds: float = 0.0,
    transcript_text: str = "",
    previously_used_titles: Optional[List[str]] = None,
) -> Optional[Dict[str, Any]]:
    """
    Attempts to call cloud vision APIs (Groq Vision, OpenRouter Multimodal, or Gemini).
    """
    b64_img = _encode_image_b64(image_path)
    if not b64_img:
        return None

    mins = int(start_seconds // 60)
    secs = int(start_seconds % 60)
    time_str = f"{mins:02d}:{secs:02d}"

    avoid_block = ""
    if previously_used_titles:
        avoid_block = f"\nCRITICAL DIVERSITY MANDATE: You MUST NOT reuse or closely duplicate any of these existing titles already assigned to other clips in this session: {json.dumps(previously_used_titles[:8])}\n"

    soundbite_block = f'Spoken dialogue / transcript soundbite: "{transcript_text.strip()}"' if transcript_text and transcript_text.strip() else "Visual action gameplay highlight."

    user_prompt = f"""Analyze this livestream clip frame (Clip #{clip_index} captured at stream timestamp {time_str}).
Stream Source Title: {source_title or 'Gaming Broadcast'}
Streamer / Channel: {channel_name or 'Streamer'}
Category: {category}
{soundbite_block}
User Custom Hashtags: {custom_hashtags or 'None'}
{avoid_block}
Provide unique, high-CTR YouTube Short metadata in strict JSON.
CRITICAL: The title and on-screen hook MUST be distinct and directly capture what happens around the {time_str} mark, ending with #Shorts.
"""

    # 1. Try Groq Vision (Llama 3.2 Vision)
    if settings.GROQ_API_KEY and settings.GROQ_API_KEY.strip():
        try:
            headers = {
                "Authorization": f"Bearer {settings.GROQ_API_KEY}",
                "Content-Type": "application/json",
            }
            body = {
                "model": "llama-3.2-11b-vision-preview",
                "temperature": 0.65,
                "response_format": {"type": "json_object"},
                "messages": [
                    {"role": "system", "content": VISION_SYSTEM_PROMPT},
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
                    if parsed.get("title") and parsed.get("hook_headline"):
                        return parsed
        except Exception as groq_err:
            logger.warning(f"[VisionAnalyzer] Groq Vision attempt note: {groq_err}")

    # 2. Try OpenRouter Multimodal (Gemini 2.5 Flash)
    if settings.OPENROUTER_API_KEY and settings.OPENROUTER_API_KEY.strip():
        try:
            headers = {
                "Authorization": f"Bearer {settings.OPENROUTER_API_KEY}",
                "Content-Type": "application/json",
            }
            body = {
                "model": "google/gemini-2.5-flash",
                "temperature": 0.65,
                "max_tokens": 700,
                "messages": [
                    {"role": "system", "content": VISION_SYSTEM_PROMPT},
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
                        if parsed.get("title") and parsed.get("hook_headline"):
                            return parsed
        except Exception as router_err:
            logger.warning(f"[VisionAnalyzer] OpenRouter Vision note: {router_err}")

    return None


def generate_visual_heuristic_seo(
    cv_features: Dict[str, Any],
    source_title: str = "",
    channel_name: str = "",
    category: str = "gaming",
    custom_hashtags: str = None,
    clip_index: int = 1,
    start_seconds: float = 0.0,
    transcript_text: str = "",
    previously_used_titles: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """
    Guaranteed deterministic visual & scene heuristic engine.
    Ensures every clip receives a completely unique, curiosity-gap title,
    expressive hook headline, engaging description, and minimum 5 tags.
    """
    clean_title = re.sub(r'[*_"`|#]', '', source_title or '').strip()
    clean_title = re.sub(r'\b(202\d|live|stream|playing|streamer|broadcast)\b', '', clean_title, flags=re.IGNORECASE).strip()
    words = clean_title.split()
    game_entity = " ".join(words[:4]).strip() if words else (channel_name or "Gaming")
    if not game_entity:
        game_entity = channel_name or "Gaming"

    mood = cv_features.get("mood", "action_balanced")
    complexity = cv_features.get("complexity", "high")

    # Time anchor label
    mins = int(start_seconds // 60)
    secs = int(start_seconds % 60)
    time_anchor = f"{mins}m{secs}s" if mins > 0 else f"{secs}s"

    # Diverse curiosity-gap headline library partitioned by visual mood and clip sequence
    # 8-10 diverse, distinct templates per mood to guarantee zero repetition across multi-clip streams
    headline_matrix = {
        "fire_explosion": [
            (f"He Actually Survived THIS Crash?! 💥 #Shorts", "Bro survived an impossible crash 💀🔥"),
            (f"The Most Destructive Explosion Yet! 😱 #Shorts", "Explosion went completely nuclear 💥"),
            (f"Nobody Saw THIS Impact Coming! 💀 #Shorts", "Impact frame caught live 💀"),
            (f"Instant Chaos In {game_entity}! 🔥 #Shorts", "Bro caused absolute chaos 😭🔥"),
            (f"The Biggest Wreck On The Entire Stream! 💥 #Shorts", "Total vehicle obliteration caught live 🚗💥"),
            (f"He Triggered A Chain Reaction Crash! 🤯 #Shorts", "The whole highway exploded 😱🔥"),
            (f"This Collision Broke The Laws Of Physics! 🥀 #Shorts", "Car launched into orbit 💀"),
            (f"He Didn't Brake In Time! 🚨 #Shorts", "Worst timing possible 😭🚨"),
        ],
        "neon_cyber": [
            (f"The Most Illegal Drift In {game_entity}! 🏎️💨 #Shorts", "Fastest drift in the game ⚡"),
            (f"Instant Karma At 200MPH! ⚡ #Shorts", "Karma caught up at 200MPH 💀"),
            (f"He Pulled Off The Impossible Turn! 🏆 #Shorts", "Cleanest driving line ever 🔥"),
            (f"Midnight Speed Run Gone WRONG! 🚨 #Shorts", "Speed run failed in seconds 😭🚨"),
            (f"He Dodged The Entire Police Fleet! 🚨 #Shorts", "5-star pursuit evasion live 🏎️💨"),
            (f"Max Speed Supercar Jump Over City! 🏙️ #Shorts", "Clearing the skyline at top speed 🏆🔥"),
            (f"When The Turbo Hits At The Worst Time! 💀 #Shorts", "Lost traction instantly 😭💨"),
            (f"The Cleanest High-Speed Escape Yet! ⚡ #Shorts", "Outran the entire lobby ⚡"),
        ],
        "night_stealth": [
            (f"Midnight Infiltration Gone WRONG! 🚨 #Shorts", "The guards never saw him 💀"),
            (f"No One Saw THIS In The Dark! 😱 #Shorts", "Terrifying moment caught in the dark 🥶"),
            (f"The Scariest Encounter In {game_entity}! 💀 #Shorts", "He had no idea what was behind him 😱"),
            (f"He Walked Right Into A Trap! 🪤 #Shorts", "Worst mistake of the stream 😭"),
            (f"The Most Unsettling NPC Encounter Yet! 💀 #Shorts", "Creepiest unscripted event on stream 🥶"),
            (f"He Thought He Was Safe In The Shadows! 😱 #Shorts", "Cornered with nowhere to run 💀"),
            (f"Surviving The Night Shift In {game_entity}! 🌙 #Shorts", "Stealth mission turned pure survival 🪤"),
            (f"Nobody Expected THIS Lurking Inside! 🚨 #Shorts", "Jump scare caught 100% live 😱🚨"),
        ],
        "nature_green": [
            (f"He Escaped Into The Wild! 🌲 #Shorts", "Wildest getaway chase ever 🏃💨"),
            (f"The Most Hidden Secret In {game_entity}! 🗺️ #Shorts", "Secret area unlocked live 🏆"),
            (f"He Lost The Entire Search Party! 🚁 #Shorts", "5-star wanted level escape 💀"),
            (f"Survival Instincts Kicked In! 🛡️ #Shorts", "He survived on 1HP remaining 🥀"),
            (f"He Jumped Off Mount Chilliad! 🏔️ #Shorts", "Parachute opened at the last second 🪂🔥"),
            (f"Off-Road Physics Did NOT Agree With Him! 💀 #Shorts", "Tumbling down the mountain 😭🥀"),
            (f"Found An Uncharted Mystery Location! 🌲 #Shorts", "Never seen this before in {game_entity} 🗺️"),
            (f"The Ultimate Mountain Getaway! 🏃💨 #Shorts", "Outsmarting the AI on steep terrain 🏆"),
        ],
        "intense_bright": [
            (f"High Noon Shootout In {game_entity}! 🎯 #Shorts", "Cleanest sniper shot today 🎯"),
            (f"He Took On The Entire Lobby! 🏆 #Shorts", "1v4 clutch with 1HP left 💀"),
            (f"The Quickest Reflexes On Stream! ⚡ #Shorts", "Pro reaction speeds tested 🔥"),
            (f"He Never Misses A Shot! 🎯 #Shorts", "Aimbot level tracking live 😱"),
            (f"Cornered By 4 Enemies And WON! 🏆 #Shorts", "Most clutch play of the week 🔥"),
            (f"Fastest Reaction Time On YouTube Shorts! ⚡ #Shorts", "Human aimbot verified 🎯"),
            (f"He Singlehandedly Defended The Objective! 🛡️ #Shorts", "Held the line against impossible odds 💀"),
            (f"The Most Disrespectful Elimination Ever! 💀 #Shorts", "Bro did not have to do him like that 😭"),
        ],
        "action_balanced": [
            (f"He Tried THIS Move In {game_entity}?! 😱 #Shorts", "Bro really thought he had it 💀"),
            (f"The Funniest Fail Caught On Stream! 😂 #Shorts", "He instantly regretted doing that 😭"),
            (f"The Game Literally Said NO! 💀 #Shorts", "Physics broke in this moment 🥀"),
            (f"His Reaction Says It All! 😂 #Shorts", "Bro went full rage mode 💀🔥"),
            (f"The Cleanest Play You Will See Today! 🔥 #Shorts", "World record pace clutch 🏆"),
            (f"He Did NOT Expect That To Happen! 😱 #Shorts", "Unscripted moment went viral 💀"),
            (f"This Mistake Cost Him Everything! 💀 #Shorts", "Instant regret in 4K 😭"),
            (f"The Luckiest Clutched Play In History! 🍀 #Shorts", "Calculated or 100% luck?! 😱"),
        ],
    }

    # Distinct creator reaction hooks to rotate through across clips
    creator_hook_templates = [
        f"{channel_name} can't believe this happened 💀",
        f"{channel_name}'s reaction was priceless 😂🔥",
        f"Wait until you see {channel_name}'s face 😱",
        f"{channel_name} lost all control here 💀😭",
        f"{channel_name} didn't expect this at all! 🚨",
        f"The exact second {channel_name} realized... 💀",
        f"{channel_name} went full rage mode 💀🔥",
        f"Bro really thought {channel_name} was joking 😭",
    ]

    bucket = headline_matrix.get(mood, headline_matrix["action_balanced"])
    # Guaranteed rotation without math collision:
    # Consecutive clip_index values (1, 2, 3...) strictly select distinct templates (0, 1, 2...)
    safe_idx = max(0, int(clip_index) - 1)
    selection_idx = safe_idx % len(bucket)
    raw_title, raw_hook = bucket[selection_idx]

    # Prevent repetition across multi-clip batch
    used_lower = [t.lower().strip() for t in (previously_used_titles or []) if t]
    for offset in range(len(bucket)):
        cand_idx = (selection_idx + offset) % len(bucket)
        cand_title, cand_hook = bucket[cand_idx]
        title_c = cand_title.replace("#Shorts", "").strip()
        if len(title_c) > 60:
            title_c = title_c[:57].strip() + "..."
        cand_final = f"{title_c} #Shorts"
        if cand_final.lower().strip() not in used_lower:
            raw_title, raw_hook = cand_title, cand_hook
            break
    else:
        # All templates in mood exhausted - customize with time anchor
        title_clean = raw_title.replace("#Shorts", "").strip()
        raw_title = f"{title_clean[:48]} ({time_anchor}) #Shorts"

    # Incorporate streamer name if present, rotating through distinct creator reactions
    if channel_name and selection_idx % 2 == 1:
        creator_idx = safe_idx % len(creator_hook_templates)
        raw_hook = creator_hook_templates[creator_idx]

    # If transcript has recognizable punchy words, make the hook even more organic to the clip
    if transcript_text:
        t_lower = transcript_text.lower()
        if "no way" in t_lower or "impossible" in t_lower:
            raw_hook = "No way that just happened 🤯"
        elif "watch this" in t_lower or "look at" in t_lower:
            raw_hook = "You need to see this right now 👀"
        elif "dead" in t_lower or "died" in t_lower or "kill" in t_lower:
            raw_hook = "Bro got eliminated instantly 💀"
        elif "cops" in t_lower or "police" in t_lower or "arrest" in t_lower:
            raw_hook = "The police caught him red-handed 🚨"

    # Enforce title length (<70 chars) and #Shorts suffix
    title_clean = raw_title.replace("#Shorts", "").strip()
    if len(title_clean) > 60:
        title_clean = title_clean[:57].strip() + "..."
    final_title = f"{title_clean} #Shorts"

    # Golden Triangle Hashtags:
    # 1. #Shorts
    # 2. User custom hashtags (e.g. #GTA6)
    # 3. Game entity slug (e.g. #TurkishGTA6)
    # 4. Category and high-intent action/viral tags (#gaming, #viral, #trending, #clutch)
    user_tags = [h.strip() for h in (custom_hashtags or "").split() if h.startswith("#")]
    entity_slug = re.sub(r'[^A-Za-z0-9]', '', game_entity) if game_entity else ""
    
    ordered_hashtags = ["#Shorts"]
    for ut in user_tags:
        if ut.lower() not in [h.lower() for h in ordered_hashtags]:
            ordered_hashtags.append(ut)
    if entity_slug and f"#{entity_slug}".lower() not in [h.lower() for h in ordered_hashtags]:
        ordered_hashtags.append(f"#{entity_slug}")
    for cat_tag in ["#gaming", "#viral", "#trending", "#clutch", "#highlights"]:
        if cat_tag.lower() not in [h.lower() for h in ordered_hashtags]:
            ordered_hashtags.append(cat_tag)

    # Guarantee between 5 and 7 focused hashtags (avoids over-tagging penalty)
    if len(ordered_hashtags) < 5:
        ordered_hashtags.extend(["#funny", "#reactions"][:5 - len(ordered_hashtags)])
    merged_hashtags = ordered_hashtags[:7]
    hashtags_str = " ".join(merged_hashtags)

    # First-150-characters SEO Description Architecture (optimized for search crawler above the fold)
    primary_hook_line = f"Best {game_entity} {mood.replace('_', ' ')} highlight: {raw_hook}"
    desc_summary = (transcript_text[:140] + "...") if transcript_text else f"High-energy gameplay moment captured live from {channel_name or game_entity} at the {time_anchor} mark."
    desc_lines = [
        primary_hook_line,
        "",
        desc_summary,
        "",
        f"Streamer: {channel_name} | Like & subscribe for daily live stream shorts!" if channel_name else "Like and subscribe for more daily live stream highlights!",
        "",
        f"Tags: {hashtags_str}",
    ]
    final_description = "\n".join([line for line in desc_lines if line is not None]).strip()

    # Search Tags list (Tiered and character-budget capped to 350 chars to prevent keyword dilution)
    base_tags = ["Shorts", "YouTubeShorts", "viral", "trending", "gaming", "highlights"]
    if game_entity:
        base_tags.extend([game_entity, f"{game_entity} gameplay", f"{game_entity} clips"])
    if channel_name:
        base_tags.extend([channel_name, f"{channel_name} live"])
    base_tags.extend(["crazy moments", "live stream clips", "best reactions", "funny fail"])
    
    unique_tags = list(dict.fromkeys(base_tags))
    final_tags: List[str] = []
    curr_chars = 0
    for t in unique_tags:
        if curr_chars + len(t) + 1 <= 350 and len(final_tags) < 15:
            final_tags.append(t)
            curr_chars += len(t) + 1

    return {
        "title": final_title,
        "hook_headline": raw_hook[:80],
        "description": final_description,
        "tags": final_tags,
        "hashtags": merged_hashtags[:7],
    }


async def analyze_clip_vision(
    video_path: str,
    thumbnail_path: Optional[str] = None,
    source_title: str = "",
    channel_name: str = "",
    category: str = "gaming",
    custom_hashtags: str = None,
    clip_index: int = 1,
    start_seconds: float = 0.0,
    transcript_text: str = "",
    previously_used_titles: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """
    Main asynchronous entrypoint for Vision Frame Analysis AI Agent.
    Extracts keyframes, attempts Multimodal Vision AI, and falls back to
    Computer Vision scene heuristics with guaranteed non-duplication.
    """
    keyframes = extract_clip_keyframes(video_path, count=3, existing_thumb=thumbnail_path)
    cv_features = {"mood": "action_balanced", "complexity": "high"}
    primary_frame = None

    if keyframes:
        primary_frame = keyframes[len(keyframes) // 2] if len(keyframes) > 1 else keyframes[0]
        cv_features = analyze_frame_cv_features(primary_frame)

    # 1. Attempt Multimodal Cloud Vision if frame is available
    if primary_frame and primary_frame.exists():
        cloud_seo = await call_cloud_vision(
            image_path=primary_frame,
            source_title=source_title,
            channel_name=channel_name,
            category=category,
            custom_hashtags=custom_hashtags,
            clip_index=clip_index,
            start_seconds=start_seconds,
            transcript_text=transcript_text,
            previously_used_titles=previously_used_titles,
        )
        if cloud_seo and cloud_seo.get("title") and cloud_seo.get("hook_headline"):
            t = str(cloud_seo["title"]).strip()
            if not t.lower().endswith("#shorts"):
                t = f"{t} #Shorts"
            # Sanitize tags and hashtags
            raw_tags = list(cloud_seo.get("tags") or ["Shorts", "gaming", "viral"])
            raw_hashtags = list(cloud_seo.get("hashtags") or ["#Shorts", "#gaming", "#viral", "#trending", "#clutch"])
            if len(raw_hashtags) < 5:
                raw_hashtags.extend(["#trending", "#highlights", "#streamer"][:5 - len(raw_hashtags)])
            
            # Format description with minimum 5 hashtags
            ht_str = " ".join(raw_hashtags[:7])
            desc = str(cloud_seo.get("description") or f"Viral moment captured live from {source_title}")
            if "Tags:" not in desc and "#" not in desc:
                desc = f"{desc}\n\nTags: {ht_str}"

            return {
                "title": t[:70],
                "hook_headline": str(cloud_seo["hook_headline"])[:80],
                "description": desc,
                "tags": raw_tags[:15],
                "hashtags": raw_hashtags[:7],
            }

    # 2. Guaranteed Computer Vision & Scene Dynamics Fallback
    return generate_visual_heuristic_seo(
        cv_features=cv_features,
        source_title=source_title,
        channel_name=channel_name,
        category=category,
        custom_hashtags=custom_hashtags,
        clip_index=clip_index,
        start_seconds=start_seconds,
        transcript_text=transcript_text,
        previously_used_titles=previously_used_titles,
    )


def analyze_clip_vision_sync(
    video_path: str,
    thumbnail_path: Optional[str] = None,
    source_title: str = "",
    channel_name: str = "",
    category: str = "gaming",
    custom_hashtags: str = None,
    clip_index: int = 1,
    start_seconds: float = 0.0,
    transcript_text: str = "",
    previously_used_titles: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """
    Synchronous wrapper for Celery worker tasks.
    Safe across sync contexts and event loops.
    """
    import asyncio
    try:
        loop = asyncio.get_event_loop()
        if loop.is_running():
            cv_features = {"mood": "action_balanced", "complexity": "high"}
            if thumbnail_path and Path(thumbnail_path).exists():
                cv_features = analyze_frame_cv_features(Path(thumbnail_path))
            return generate_visual_heuristic_seo(
                cv_features=cv_features,
                source_title=source_title,
                channel_name=channel_name,
                category=category,
                custom_hashtags=custom_hashtags,
                clip_index=clip_index,
                start_seconds=start_seconds,
                transcript_text=transcript_text,
                previously_used_titles=previously_used_titles,
            )
        return loop.run_until_complete(
            analyze_clip_vision(
                video_path=video_path,
                thumbnail_path=thumbnail_path,
                source_title=source_title,
                channel_name=channel_name,
                category=category,
                custom_hashtags=custom_hashtags,
                clip_index=clip_index,
                start_seconds=start_seconds,
                transcript_text=transcript_text,
                previously_used_titles=previously_used_titles,
            )
        )
    except Exception as e:
        logger.warning(f"[VisionAnalyzer] Sync execution fallback: {e}")
        cv_features = {"mood": "action_balanced", "complexity": "high"}
        if thumbnail_path and Path(thumbnail_path).exists():
            cv_features = analyze_frame_cv_features(Path(thumbnail_path))
        return generate_visual_heuristic_seo(
            cv_features=cv_features,
            source_title=source_title,
            channel_name=channel_name,
            category=category,
            custom_hashtags=custom_hashtags,
            clip_index=clip_index,
            start_seconds=start_seconds,
            transcript_text=transcript_text,
            previously_used_titles=previously_used_titles,
        )
