# Phase 1: Smart Chunking & Premium Karaoke Subtitle Styles

## 🎯 Goal
Upgrade the caption engine inside [clip_cutter.py](file:///d:/automation%20video%20clips/clipforge/backend/services/clip_cutter.py) to parse word-level timestamps, partition them into short readable phrases (smart chunking), and render them using three premium subtitle presets (`hormozi`, `tiktok`, `modern_pop`) with word-by-word active highlighting.

---

## 🛠️ Implementation Tasks

### 1. Smart Word-Level Transcript Chunking
- Implement `chunk_words(words: list[dict], max_words=3, max_duration=1.5, max_gap=0.3) -> list[list[dict]]`:
  - Input: list of word dictionaries `[{"word": str, "start": float, "end": float}, ...]`
  - Output: list of chunked word lists
  - Split boundary rules:
    - Current word count $\ge 3$
    - Current chunk duration $> 1.5$ seconds
    - Silence gap between previous word end and next word start $> 0.3$ seconds
    - Previous word ends with punctuation (`.`, `?`, `!`, `,`)

### 2. Word-Level Timestamp Interpolation (Groq Fallback)
- Implement safety fallback in case `words` list is empty or missing:
  - If a segment has no `"words"` list, calculate length $N$ of words.
  - Divide segment duration $(end - start)$ by $N$ to estimate start/end times for each word.
  - Construct a virtual `"words"` list for the segment.

### 3. Word-Level Timed Dialogue Events in ASS Generator
- Modify `generate_ass(segments, output_path, video_w, video_h, style_mode)`:
  - Extract all word dicts in the clip's time range.
  - Fall back to linear interpolation if word-level data is missing.
  - Run the `chunk_words` algorithm to group them.
  - For each chunk:
    - Determine start of chunk = `chunk[0]["start"]` and end of chunk = `chunk[-1]["end"]`.
    - Generate sequential Dialogue lines for each word in the chunk.
    - If there are $M$ words in the chunk, output $M$ dialogue lines:
      - Line $j$ spans from `chunk[j]["start"]` to `chunk[j+1]["start"]` (or `chunk[-1]["end"]` for the last word).
      - In line $j$, color the $j$-th word in the style's `active_color` (using `{\1c&HBBGGRR&}`) and other words in `inactive_color` (reset using `{\r}`).

### 4. Style Preset Metrics & Configurations
- **Hormozi style** (`hormozi`):
  - Font: Bold Sans (e.g. `Arial` or `DejaVu Sans`), all letters UPPERCASE.
  - Size: Very large (FontSize=75).
  - Colors: Active word yellow (`&H00FFFF&`), inactive words white (`&HFFFFFF&`).
  - Outline: Extra thick black outline (`Outline=6`, `OutlineColour=&H00000000`), no shadow.
  - Placement: Centered bottom (`Alignment=2`, `MarginV=180` to stay clear of TikTok overlays).
- **TikTok Box style** (`tiktok`):
  - Font: Clean Sans (e.g. `Arial` or `DejaVu Sans`).
  - Size: Medium (FontSize=52).
  - Box Backdrop: Semi-transparent black background box (`BorderStyle=3`, `Outline=4`, `OutlineColour=&H80000000`).
  - Colors: Active word cyan/yellow (`&H00FFFF&`), inactive words white (`&HFFFFFF&`).
  - Placement: Centered bottom (`Alignment=2`, `MarginV=150`).
- **Modern Pop style** (`modern_pop`):
  - Font: Clean Sans, bold.
  - Size: Medium-large (FontSize=60).
  - Colors: Active word yellow (`&H00FFFF&`), inactive words white/light-gray.
  - Shadow/Glow: Violet/indigo shadow glow (`Shadow=2`, `BackColour=&H00FFC0C0`), medium black outline (`Outline=3`).
  - Animation: Smooth scale pulse + fade-in on chunk entry `{\fad(80,80)\t(0,100,\fscx106\fscy106)\t(100,200,\fscx100\fscy100)}`.
  - Placement: Centered bottom (`Alignment=2`, `MarginV=160`).

---

## 🚀 Deployment Status
- **Post-Phase Action**: Do not deploy immediately. Proceed to **Phase 2** (Visual Style Picker UI) first so users can select and use these styles from the frontend.
