"""
Clip Caption Integration — Generates and applies captions during clip processing.

This service integrates dynamic caption generation into the video processing pipeline.
"""
import asyncio
from pathlib import Path
from typing import Optional, List
from backend.services.caption_generator import generate_caption


async def generate_and_apply_caption(
    clip_id: str,
    title: str,
    description: Optional[str] = None,
    transcript: Optional[str] = None,
    tags: Optional[List[str]] = None,
    category: Optional[str] = None,
    caption_style: str = "top",
    caption_font_size: int = 24,
) -> dict:
    """
    Generate a caption for a clip and return caption metadata.
    
    This function is called during clip processing to:
    1. Generate a fresh caption using LLM
    2. Return caption metadata for rendering
    
    Args:
        clip_id: Unique clip identifier
        title: Clip title
        description: Clip description
        transcript: Clip transcript
        tags: List of clip tags
        category: Clip category
        caption_style: Position ("top" or "bottom")
        caption_font_size: Font size in pixels
    
    Returns:
        Dict with caption metadata:
        {
            "caption": "Generated caption text",
            "style": "top|bottom",
            "font_size": 24,
            "duration": None (entire video)
        }
    """
    try:
        # Generate fresh caption using LLM
        caption_text = await generate_caption(
            title=title,
            description=description,
            transcript=transcript,
            tags=tags,
            category=category,
        )
        
        print(f"[ClipCaptionIntegration] Generated caption for {clip_id}: {caption_text}")
        
        return {
            "caption": caption_text,
            "style": caption_style,
            "font_size": caption_font_size,
            "duration": None,  # Show for entire video
        }
    
    except Exception as e:
        print(f"[ClipCaptionIntegration] Failed to generate caption for {clip_id}: {e}")
        return {
            "caption": None,
            "style": caption_style,
            "font_size": caption_font_size,
            "duration": None,
        }


async def apply_caption_to_clip(
    input_video_path: Path,
    output_video_path: Path,
    caption_data: dict,
    mode: str = "blur",
    template_path: Path = None,
    srt_path: Path = None,
) -> Path:
    """
    Apply caption to a video clip using FFmpeg.
    
    This is a wrapper that calls the reframe_to_vertical function
    with caption parameters.
    
    Args:
        input_video_path: Path to input video
        output_video_path: Path to output video
        caption_data: Caption metadata from generate_and_apply_caption()
        mode: Reframing mode (crop, fit, blur, template)
        template_path: Optional template image for background
        srt_path: Optional SRT subtitle file
    
    Returns:
        Path to output video
    """
    from backend.services.clip_cutter import reframe_to_vertical
    
    if caption_data.get("caption"):
        print(f"[ClipCaptionIntegration] Applying caption: {caption_data['caption']}")
        
        output_path = await reframe_to_vertical(
            input_path=input_video_path,
            output_path=output_video_path,
            mode=mode,
            template_path=template_path,
            srt_path=srt_path,
            caption=caption_data.get("caption"),
            caption_style=caption_data.get("style", "top"),
            caption_font_size=caption_data.get("font_size", 24),
            caption_duration=caption_data.get("duration"),
        )
        return output_path
    else:
        # No caption, just reframe without it
        print(f"[ClipCaptionIntegration] No caption provided. Reframing without caption.")
        output_path = await reframe_to_vertical(
            input_path=input_video_path,
            output_path=output_video_path,
            mode=mode,
            template_path=template_path,
            srt_path=srt_path,
        )
        return output_path
