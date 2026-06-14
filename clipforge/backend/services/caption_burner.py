"""
Caption Burner - Burns captions/subtitles into video files using FFmpeg
"""
import os
import subprocess
import tempfile
from pathlib import Path
from typing import Optional
import logging

logger = logging.getLogger(__name__)


FONT_CANDIDATES = [
    # Common Linux fonts
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSans.ttf",
    # Windows fallback path
    "C:/Windows/Fonts/arial.ttf",
    "C:/Windows/Fonts/Calibri.ttf",
]

class CaptionBurner:
    """Burns captions into video files using FFmpeg"""
    
    def __init__(self):
        self.ffmpeg_cmd = "ffmpeg"
        self.font_path = self._find_font_path()
        self.check_ffmpeg()
    
    def _find_font_path(self) -> str | None:
        """Return the first existing font path, or None to use fontconfig."""
        for font_path in FONT_CANDIDATES:
            if os.path.exists(font_path):
                return font_path
        return None

    def check_ffmpeg(self):
        """Check if FFmpeg is installed"""
        try:
            subprocess.run([self.ffmpeg_cmd, "-version"], 
                         capture_output=True, timeout=5)
        except (FileNotFoundError, subprocess.TimeoutExpired):
            logger.warning("FFmpeg not found in PATH")
    
    def burn_caption(
        self,
        input_video: str,
        output_video: str,
        caption_text: str,
        style: str = "modern_pop",
        position: str = "bottom"
    ) -> bool:
        """
        Burn caption text into video
        
        Args:
            input_video: Path to input MP4
            output_video: Path to output MP4
            caption_text: The caption text to burn
            style: Caption style (modern_pop, bold_impact, minimalist)
            position: Caption position (top, bottom, center)
        
        Returns:
            bool: True if successful
        """
        try:
            # Escape caption text for FFmpeg drawtext filter
            escaped_caption = self._escape_text(caption_text)
            
            # Define filter based on style
            filter_str = self._get_filter_str(
                escaped_caption, style, position
            )
            
            # Build FFmpeg command
            cmd = [
                self.ffmpeg_cmd,
                "-i", input_video,
                "-vf", filter_str,
                "-c:a", "aac",
                "-c:v", "libx264",
                "-preset", "fast",
                "-y",  # Overwrite output file
                output_video
            ]
            
            logger.info(f"Burning caption: {caption_text[:50]}...")
            result = subprocess.run(
                cmd,
                capture_output=True,
                timeout=300,
                text=True
            )
            
            if result.returncode == 0:
                logger.info(f"Caption burned successfully: {output_video}")
                return True
            else:
                logger.error(f"FFmpeg error: {result.stderr}")
                return False
                
        except Exception as e:
            logger.error(f"Error burning caption: {str(e)}")
            return False
    
    def _escape_text(self, text: str) -> str:
        """Escape special characters for FFmpeg drawtext filter"""
        # Replace problematic characters
        text = text.replace("'", "\\'")
        text = text.replace('"', '\\"')
        text = text.replace(":", "\\:")
        text = text.replace("\n", "\\n")
        return text
    
    def _get_filter_str(self, caption_text: str, style: str, position: str) -> str:
        """Generate FFmpeg filter string based on style and position"""
        
        if self.font_path:
            font_spec = f"fontfile='{self.font_path.replace('\\', '/')}'"
        else:
            font_spec = "font='Arial'"

        # Base drawtext filter
        base_filter = (
            f"drawtext=text='{caption_text}':{font_spec}"
        )
        
        # Style-specific formatting
        if style == "modern_pop":
            # Neon-like style with glow effect
            filter_str = (
                base_filter +
                ":fontsize=48:fontcolor=white:x=(w-text_w)/2:y=h-100:"
                ":boxborderw=3:boxcolor=black@0.5:borderw=2:bordercolor=cyan"
            )
        elif style == "bold_impact":
            # Bold yellow text with strong shadow
            filter_str = (
                base_filter +
                ":fontsize=56:fontcolor=yellow:x=(w-text_w)/2:y=h-120:"
                ":boxborderw=4:boxcolor=black@0.7:borderw=3:bordercolor=red"
            )
        elif style == "minimalist":
            # Clean white text, minimal styling
            filter_str = (
                base_filter +
                ":fontsize=40:fontcolor=white:x=(w-text_w)/2:y=h-80"
            )
        else:
            filter_str = base_filter + ":fontsize=48:fontcolor=white:x=(w-text_w)/2:y=h-100"
        
        # Add position adjustment
        if position == "top":
            filter_str = filter_str.replace("y=h-", "y=")
        elif position == "center":
            filter_str = filter_str.replace("y=h-100", "y=(h-text_h)/2")
        
        return filter_str


async def burn_caption_to_video(
    input_path: str,
    output_path: str,
    caption: str,
    style: str = "modern_pop",
    position: str = "bottom",
    enable_burning: bool = True
) -> str:
    """
    Async wrapper to burn caption into video
    
    Args:
        input_path: Input video file path
        output_path: Output video file path
        caption: Caption text
        style: Caption style
        enable_burning: Whether to burn caption (if False, just copy video)
    
    Returns:
        str: Path to output video
    """
    
    if not enable_burning:
        # If burning disabled, just return input path
        return input_path
    
    if not os.path.exists(input_path):
        logger.error(f"Input video not found: {input_path}")
        return input_path
    
    try:
        burner = CaptionBurner()
        success = burner.burn_caption(
            input_path,
            output_path,
            caption,
            style=style,
            position=position
        )
        
        if success and os.path.exists(output_path):
            return output_path
        else:
            logger.warning(f"Caption burning failed, returning original video")
            return input_path
            
    except Exception as e:
        logger.error(f"Exception in burn_caption_to_video: {str(e)}")
        return input_path
