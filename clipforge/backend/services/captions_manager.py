"""
Captions Manager — Orchestrates dynamic caption generation for clips.

Handles caption generation using LLM (fresh generation, no hardcoded captions).
"""
import asyncio
from typing import Optional, List
from backend.services.caption_generator import generate_caption


async def get_caption_for_clip(
    title: str,
    description: Optional[str] = None,
    transcript: Optional[str] = None,
    tags: Optional[List[str]] = None,
    category: Optional[str] = None,
) -> str:
    """
    Generate a caption for a clip using LLM.
    
    This is the main interface for caption generation.
    Captions are generated fresh each time (no caching).
    
    Args:
        title: Clip title
        description: Clip description
        transcript: Clip transcript
        tags: List of tags
        category: Clip category
    
    Returns:
        Generated caption text
    """
    print(f"[CaptionsManager] Generating caption for: {title}")
    caption = await generate_caption(
        title=title,
        description=description,
        transcript=transcript,
        tags=tags,
        category=category,
    )
    print(f"[CaptionsManager] Generated caption: {caption}")
    return caption


def list_all_captions() -> List[dict]:
    """
    List available caption templates (for UI reference).
    
    Since captions are dynamically generated, this returns examples.
    """
    examples = [
        {
            "id": "example_1",
            "text": "They dared to Bully the DEVIL'S DAUGHTER ?!!",
            "type": "revenge/drama"
        },
        {
            "id": "example_2",
            "text": "The TRUTH They Didn't Want You To Know...",
            "type": "revelation/conspiracy"
        },
        {
            "id": "example_3",
            "text": "SHOCKING: What Happened Next...",
            "type": "unexpected/shocking"
        },
        {
            "id": "example_4",
            "text": "The Untold Power of Gangster Wives...",
            "type": "dramatic/crime"
        },
        {
            "id": "example_5",
            "text": "JUSTICE Finally Served: Full Story...",
            "type": "justice/legal"
        },
    ]
    return examples

