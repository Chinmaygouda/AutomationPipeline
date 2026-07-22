# Phase 2: Decoupled Transparent Caption Overlay & Commercial-Grade Subtitle Engine

## 🎯 Goal
Build a high-performance, decoupled transparent subtitle rendering & compositing engine (`Skia`/`Cairo`/`Pillow` RGBA overlay rendering + FFmpeg hardware acceleration) that replaces static ASS subtitle burn-in. This enables word-by-word active karaoke animations, multi-color font fills, drop shadows, custom `.ttf`/`.otf` font uploads, and sub-3-second instant restyling without re-encoding the background video track.

---

## 🛠️ Implementation Tasks

### 1. Smart Word Tokenizer & Phrase Chunking Engine
- **Target Files:** `backend/services/caption_tokenizer.py` (NEW), `backend/services/caption_burner.py`
- Group Whisper word-level timestamps into ultra-readable visual line chunks (1 to 3 words max):
  ```python
  def chunk_transcript_words(
      words: list[dict],
      max_words: int = 3,
      max_duration: float = 1.4,
      max_pause: float = 0.25
  ) -> list[PhraseChunk]:
      """
      Groups raw word timestamps into short, high-impact phrase chunks.
      Splits on:
      1. Word count >= max_words (default 3)
      2. Temporal duration > max_duration seconds
      3. Silence pause between words > max_pause seconds
      4. Punctuation boundaries (. , ? !)
      """
  ```

### 2. High-Performance Decoupled Transparent Overlay Engine
- **Target Files:** `backend/services/overlay_engine.py` (NEW), `backend/services/caption_style_presets.py` (NEW), `backend/api/routes/fonts.py` (NEW)
- Build a dedicated vector graphics rendering pipeline using `Pillow`/`PyCairo`/`Skia`:
  - **Custom Font Engine:** Support uploading custom `.ttf` / `.otf` font files via API (`POST /api/fonts/upload`) with automated `fontconfig` registration.
  - **Karaoke Word Highlighting:** Renders inactive words in crisp white/gray (`#FFFFFF` with `#000000` 4px outline) and active words with instant color fill (`#FFE500` yellow / `#00F0FF` cyan), 4px stroke outline, and drop-shadow glow (`#000000` with 50% blur).
  - **Scale-Pop Easing Animations:** Applies spring physics scale pop ($1.2\times$ scale multiplier) to active words during their active timestamp interval $[t_{start}, t_{end}]$.
  - **Style Presets Library:**
    - `Hormozi Ultra`: ExtraBold Montserrat, uppercase, yellow active fill, thick black 6px stroke border, high-impact bottom-center alignment.
    - `Submagic Glow`: Modern rounded font, cyan active fill, purple backlight glow, pill background box with rounded corners.
    - `TikTok Pop`: Semi-transparent dark background pill (`rgba(0,0,0,0.75)`), white text, bright yellow active highlight, smooth slide-up entry.
    - `Opus Minimal`: Clean sans-serif, white text, subtle active word scale pop, minimal border.
  - Outputs a transparent WebM/VP9 video stream (`captions_overlay.webm`) or RGBA frame directory.

### 3. Sub-3-Second Hardware-Accelerated Composite Pass
- **Target Files:** `backend/services/clip_cutter.py`, `backend/api/routes/clips.py`
- Separate crop reframing from subtitle rendering into a two-pass architecture:
  - **Pass 1 (Reframing):** Produce clean vertical cropped video (`raw_vertical.mp4`). Executed only ONCE during initial clip creation.
  - **Pass 2 (Fast Compositing):** Composite `captions_overlay.webm` onto `raw_vertical.mp4` using FFmpeg fast stream copy overlay:
    ```bash
    ffmpeg -y -i raw_vertical.mp4 -i captions_overlay.webm \
      -filter_complex "[0:v][1:v]overlay=0:0:shortest=1[outv]" \
      -map "[outv]" -map 0:a? -c:v libx264 -preset ultrafast -crf 18 final.mp4
    ```

### 4. Direct Sub-3-Second Restyle API Endpoint
- **Target File:** `backend/api/routes/clips.py` (`POST /api/clips/{id}/restyle`)
- When a user changes caption style in the UI, the backend skips video decoding and MediaPipe face tracking entirely.
- It loads existing `raw_vertical.mp4`, regenerates the transparent overlay stream in memory, and performs Pass 2 fast composite.
- **Result:** Reduces restyle latency from 60+ seconds down to **<2.5 seconds**.

---

## 🧪 Verification & Performance Benchmarks

1. **Custom Font Upload Test:** Upload a custom TTF font file. Verify captions render using the uploaded typeface with zero layout misalignment.
2. **Restyle Speed Benchmark:** Test `POST /api/clips/{id}/restyle` across 30s, 45s, and 60s 1080p vertical clips. Confirm execution time is strictly $< 3.0$ seconds.
3. **Visual Quality Inspection:** Verify zero compression degradation on background video stream during multiple restylings.
