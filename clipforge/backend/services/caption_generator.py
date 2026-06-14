"""
Caption Generator — Dynamically generates engaging clip captions using LLM.

Generates short, dramatic, eye-catching captions based on:
- Clip title
- Description
- Transcript
- Tags
- Category

Uses LLM routing (OpenRouter → Groq → Ollama fallback).
"""
import asyncio
import re
from typing import Optional, List
from backend.core.config import settings


async def generate_caption(
    title: str,
    description: Optional[str] = None,
    transcript: Optional[str] = None,
    tags: Optional[List[str]] = None,
    category: Optional[str] = None,
) -> str:
    """
    Generate a short, engaging caption for a clip using LLM.
    
    Args:
        title: Clip title
        description: Clip description (optional)
        transcript: Clip transcript (optional, first 500 chars used)
        tags: Clip tags (optional)
        category: Clip category (optional)
    
    Returns:
        Generated caption text (short, engaging, few words)
    """
    # Prepare context for LLM
    context_parts = [f"Title: {title}"]
    
    if description:
        context_parts.append(f"Description: {description[:200]}")
    
    if transcript:
        # Use only first 300 chars of transcript
        context_parts.append(f"Transcript snippet: {transcript[:300]}")
    
    if tags:
        context_parts.append(f"Tags: {', '.join(tags[:5])}")  # Top 5 tags
    
    if category:
        context_parts.append(f"Category: {category}")
    
    context = "\n".join(context_parts)
    
    # Build prompt for caption generation
    prompt = f"""Generate a SHORT, ENGAGING, dramatic caption for a YouTube Short/Reel video.

REQUIREMENTS:
- Maximum 10 words (very concise)
- Dramatic, eye-catching, clickbait style (like "They dared to Bully the DEVIL'S DAUGHTER ?!!")
- Use emojis sparingly (optional, max 1)
- Reflect the clip's content/topic
- Make viewers want to watch
- Use ALL CAPS for emphasis where appropriate

CLIP CONTEXT:
{context}

Generate ONLY the caption text, no explanations. Just the caption itself."""

    # Try LLM providers in cascade
    try:
        # Priority 1: OpenRouter (deepseek-r1:free)
        caption = await _call_openrouter(prompt)
        if caption:
            return caption.strip()
    except Exception as e:
        print(f"[CaptionGen] OpenRouter failed: {e}")
    
    try:
        # Priority 2: Groq API
        caption = await _call_groq(prompt)
        if caption:
            return caption.strip()
    except Exception as e:
        print(f"[CaptionGen] Groq failed: {e}")
    
    try:
        # Priority 3: Local Ollama
        caption = await _call_ollama(prompt)
        if caption:
            return caption.strip()
    except Exception as e:
        print(f"[CaptionGen] Ollama failed: {e}")
    
    # Fallback: Generate simple caption based on title
    print("[CaptionGen] All LLM providers failed. Using fallback caption.")
    return _generate_fallback_caption(title, tags)


async def _call_openrouter(prompt: str) -> Optional[str]:
    """Call OpenRouter API for caption generation."""
    import aiohttp
    
    if not settings.OPENROUTER_API_KEY:
        return None
    
    payload = {
        "model": "deepseek/deepseek-r1:free",
        "messages": [{"role": "user", "content": prompt}],
        "max_tokens": 50,
        "temperature": 0.8,
    }
    
    headers = {
        "Authorization": f"Bearer {settings.OPENROUTER_API_KEY}",
        "Content-Type": "application/json",
    }
    
    try:
        async with aiohttp.ClientSession() as session:
            async with session.post(
                "https://openrouter.ai/api/v1/chat/completions",
                json=payload,
                headers=headers,
                timeout=aiohttp.ClientTimeout(total=10),
            ) as response:
                if response.status == 200:
                    data = await response.json()
                    return data.get("choices", [{}])[0].get("message", {}).get("content")
    except Exception as e:
        print(f"[CaptionGen-OpenRouter] Error: {e}")
    
    return None


async def _call_groq(prompt: str) -> Optional[str]:
    """Call Groq API for caption generation."""
    import aiohttp
    
    if not settings.GROQ_API_KEY:
        return None
    
    payload = {
        "model": "mixtral-8x7b-32768",  # Fast Groq model
        "messages": [{"role": "user", "content": prompt}],
        "max_tokens": 50,
        "temperature": 0.8,
    }
    
    headers = {
        "Authorization": f"Bearer {settings.GROQ_API_KEY}",
        "Content-Type": "application/json",
    }
    
    try:
        async with aiohttp.ClientSession() as session:
            async with session.post(
                "https://api.groq.com/openai/v1/chat/completions",
                json=payload,
                headers=headers,
                timeout=aiohttp.ClientTimeout(total=10),
            ) as response:
                if response.status == 200:
                    data = await response.json()
                    return data.get("choices", [{}])[0].get("message", {}).get("content")
    except Exception as e:
        print(f"[CaptionGen-Groq] Error: {e}")
    
    return None


async def _call_ollama(prompt: str) -> Optional[str]:
    """Call local Ollama instance for caption generation."""
    import aiohttp
    
    ollama_url = getattr(settings, "OLLAMA_BASE_URL", "http://localhost:11434")
    
    payload = {
        "model": "qwen2.5:7b",  # Or your preferred model
        "prompt": prompt,
        "stream": False,
        "temperature": 0.8,
    }
    
    try:
        async with aiohttp.ClientSession() as session:
            async with session.post(
                f"{ollama_url}/api/generate",
                json=payload,
                timeout=aiohttp.ClientTimeout(total=15),
            ) as response:
                if response.status == 200:
                    data = await response.json()
                    return data.get("response", "").strip()
    except Exception as e:
        print(f"[CaptionGen-Ollama] Error: {e}")
    
    return None


def _generate_fallback_caption(title: str, tags: Optional[List[str]] = None) -> str:
    """
    Generate a simple fallback caption based on title and tags.
    
    Fallback when all LLM providers fail.
    """
    # Extract key words from title
    words = title.split()[:3]  # First 3 words
    
    # Common dramatic words to add
    drama_words = ["REVEALED", "EXPOSED", "SHOCKING", "UNBELIEVABLE", "INSANE"]
    
    # If we have tags, try to incorporate them
    if tags:
        tag_word = tags[0].upper()
        return f"{tag_word}: {' '.join(words)}... {drama_words[0]} ?!!"
    
    return f"{' '.join(words)}... {drama_words[0]} ?!!"


# Test caption generator
if __name__ == "__main__":
    import asyncio
    
    async def test():
        caption = await generate_caption(
            title="Woman confronts bullies who picked on her",
            tags=["bully", "revenge", "girl"],
            transcript="She walked up to them with confidence. They didn't expect what came next.",
            category="drama"
        )
        print(f"Generated caption: {caption}")
    
    asyncio.run(test())
