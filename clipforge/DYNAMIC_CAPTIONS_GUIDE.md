# Dynamic Caption System - Integration Guide

## Overview

The system now generates **unique, engaging captions** for each clip dynamically using LLM (fresh generation every time, not hardcoded).

## Files Created/Modified

### New Files:
1. **backend/services/caption_generator.py** - Core LLM caption generation
2. **backend/services/clip_caption_integration.py** - Pipeline integration
3. **backend/services/captions_manager.py** - Manager interface (refactored)

### Modified Files:
1. **backend/services/clip_cutter.py** - Added caption rendering support
2. **backend/models/models.py** - Added caption fields to Clip model
3. **backend/requirements.txt** - Added aiohttp

---

## How It Works

### 1. **Caption Generation (LLM-based)**

```python
from backend.services.caption_generator import generate_caption

caption = await generate_caption(
    title="Woman Confronts Bullies",
    description="A brave girl stands up to her bullies",
    transcript="She walked up and looked them in the eye...",
    tags=["bully", "revenge", "girl"],
    category="drama"
)
# Output: "They dared to TEST Her Courage... SHOCKING What Happened?!!" 
# (fresh, unique caption each time)
```

### 2. **Caption Generation Flow**

```
Clip Metadata (title, tags, transcript, category)
            ↓
[OpenRouter] Try deepseek-r1:free
            ↓ (fail)
[Groq] Try mixtral-8x7b
            ↓ (fail)
[Ollama] Try qwen2.5:7b
            ↓ (fail)
[Fallback] Generate from title + tags
            ↓
Short, engaging caption (max 10 words)
```

### 3. **Caption Application During Reframing**

```python
from backend.services.clip_cutter import reframe_to_vertical

await reframe_to_vertical(
    input_path=Path("clip.mp4"),
    output_path=Path("clip_vertical.mp4"),
    mode="blur",
    caption="They dared to Bully the DEVIL'S DAUGHTER ?!!",  # NEW!
    caption_style="top",       # or "bottom"
    caption_font_size=24,
    caption_duration=None      # None = entire video
)
```

### 4. **Integration in Processing Pipeline**

```python
from backend.services.clip_caption_integration import (
    generate_and_apply_caption,
    apply_caption_to_clip
)

# Step 1: Generate caption
caption_data = await generate_and_apply_caption(
    clip_id="clip-123",
    title="Woman Confronts Bullies",
    tags=["bully", "revenge"],
    transcript="She walked up...",
    category="drama"
)

# Step 2: Apply to video during reframing
output_video = await apply_caption_to_clip(
    input_video_path=Path("input.mp4"),
    output_video_path=Path("output.mp4"),
    caption_data=caption_data,
    mode="blur"
)
```

---

## Integration Points

### In process_video.py (Celery Task)

Add to the clip generation workflow:

```python
@celery_app.task(bind=True, name="generate_clip")
def generate_clip_task(self, video_id: str, start: float, end: float, ...):
    """Generate a clip with dynamic caption."""
    from backend.services.clip_caption_integration import (
        generate_and_apply_caption,
        apply_caption_to_clip
    )
    
    # ... existing clip cutting logic ...
    
    # Generate caption
    clip_data = db.query(Clip).filter(Clip.id == clip_id).first()
    caption_data = await generate_and_apply_caption(
        clip_id=clip_id,
        title=clip_data.title,
        description=clip_data.description,
        transcript=clip_data.transcript_segment,
        tags=json.loads(clip_data.tags or "[]"),
        category=clip_data.category
    )
    
    # Store caption in database
    clip_data.caption = caption_data.get("caption")
    clip_data.caption_style = caption_data.get("style")
    clip_data.caption_font_size = caption_data.get("font_size")
    db.commit()
    
    # Apply caption during reframing
    await apply_caption_to_clip(
        input_video_path=cut_video_path,
        output_video_path=final_video_path,
        caption_data=caption_data,
        mode="blur"
    )
```

### In API Endpoints

Add endpoint to generate/preview captions:

```python
@router.post("/api/clips/{clip_id}/generate-caption")
async def generate_clip_caption(clip_id: str, db: Session = Depends(get_db)):
    """Generate a fresh caption for a clip."""
    from backend.services.caption_generator import generate_caption
    
    clip = db.query(Clip).filter(Clip.id == clip_id).first()
    
    caption = await generate_caption(
        title=clip.title,
        description=clip.description,
        transcript=clip.transcript_segment,
        tags=json.loads(clip.tags or "[]"),
        category=clip.category
    )
    
    clip.caption = caption
    db.commit()
    
    return {"clip_id": clip_id, "caption": caption}
```

---

## Configuration Required

### Environment Variables

Ensure your `.env` has API keys:

```env
OPENROUTER_API_KEY=your_key_here
GROQ_API_KEY=your_key_here
OLLAMA_BASE_URL=http://localhost:11434  # Optional for local fallback
```

### Requirements

Run to install new dependency:

```bash
pip install aiohttp==3.9.1
```

---

## Caption Characteristics

Generated captions have these properties:

- **Length**: Max 10 words (short & punchy)
- **Style**: Dramatic, clickbait, engaging
- **Format**: Uses ALL CAPS for emphasis
- **Emojis**: Optional (max 1)
- **Freshness**: Generated new each time (never cached)
- **Relevance**: Based on title, tags, transcript, category

### Example Captions Generated:

For **"Woman Confronts Bullies"** with tags `["bully", "revenge"]`:
- "They Dared to TEST Her... SHOCKING What Happened?!!"
- "She STOOD UP to Them... Watch This?!!"
- "The BRAVEST Girl Ever... You Won't Believe?!!"

For **"Gangster Documentary"** with tags `["crime", "gangster"]`:
- "Inside the CRIMINAL Empire... EXPOSED?!!"
- "The RUTHLESS Gansters... Full Story?!!"

---

## Testing

Test caption generation standalone:

```python
import asyncio
from backend.services.caption_generator import generate_caption

async def test():
    caption = await generate_caption(
        title="Woman Confronts Bullies Who Picked on Her",
        tags=["bully", "revenge", "girl"],
        transcript="She walked up to them with confidence...",
        category="drama"
    )
    print(f"Generated: {caption}")

asyncio.run(test())
```

---

## Features

✅ **Dynamic Generation** - Fresh caption per clip  
✅ **LLM Cascade** - Fallback across multiple providers  
✅ **Database Storage** - Captions stored in Clip model  
✅ **FFmpeg Integration** - Burned into video via drawtext  
✅ **Customizable** - Position, font size, duration  
✅ **Robust Fallback** - Works even if all LLMs fail  

---

## Next Steps

1. **Integrate into process_video.py** - Add caption generation to clip workflow
2. **Add API endpoint** - Allow caption regeneration on demand
3. **Add UI preview** - Show caption before final rendering
4. **Track metrics** - Monitor which captions get highest engagement
