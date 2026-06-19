# Completed Features (ClipForge Current State)

This file tracks all features that are already implemented, tested, and fully functional in the ClipForge system.

---

## 1. Video Ingestion & Pre-Processing
- **YouTube Ingestion (`yt-dlp`)**: Supports downloading best-quality video tracks (up to 1080p VP9/H.264) and audio tracks from YouTube URLs.
- **Audio Presence Verification**: Uses `ffprobe` to check for an audio stream before starting any job. silent videos fail fast to save resources.
- **High-Quality Cut**: Fast lossless initial video cutting (`cut_clip` at CRF 17).

## 2. Transcription & AI Scoring
- **Hybrid Transcription**: Supports accelerated cloud transcription using the Groq Whisper API, with automatic fallback to local CPU Whisper (base/small models) in case of rate limits or account issues.
- **Viral Scorer**: Integrates OpenRouter API (DeepSeek/Qwen models) with strict JSON schema prompts to automatically identify the most engaging 30-60s clip segments.
- **Diarization/Timing**: Parses word-level timestamps from transcription segments.

## 3. Video Reframing (9:16)
- **Computer Vision Tracking**: Integrates MediaPipe Face Detection + Kalman Filter smoothing (with raw Exponential Moving Average fallback) to dynamically pan-and-scan widescreen videos to 9:16.
- **Aspect Ratio Restoration Templates**: Supports overlaying original widescreen content on a vertical canvas with custom backdrop images or blurred video backgrounds.
- **Single-Pass Compilation**: Processes cropping, reframing, and subtitle burning in a single FFmpeg pass to minimize compression artifacts.

## 4. Subtitles, Overlays & Typography (v2)
- **Static Hook Title Overlay**: Renders custom white bold titles with a thick 8-direction dark outline on a transparent PNG and overlays them at the top of the vertical frame.
- **Smart Chunking**: Automatically groups words into short visual lines (max 3 words, max 1.5s, split on natural pauses $>0.3$s or punctuation ends like `.`, `?`, `!`, `,`).
- **Word-Level Active Highlighting (Karaoke style)**: Generates sequential timed Dialogue events in the ASS files, highlighting active words in yellow/cyan and keeping inactive words white/gray.
- **Word-Level Timing Interpolation**: Estimates word timings by linear interpolation when API endpoints do not return word lists.
- **Premium Style Presets**: 
  - `hormozi`: Large bold uppercase text, yellow active highlight, thick black outline (`Outline=6`), centered bottom alignment (`\an2`).
  - `tiktok`: Medium clean font, semi-transparent black background box (`BorderStyle=3`, `Outline=4`, `OutlineColour=&H80000000`), cyan active highlight.
  - `modern_pop` (improved default): Medium-large clean font, soft purple shadow/glow, yellow active highlight, smooth scale pulse and fade-in on chunk entry.

- **Visual Style Picker**: A card-based, gradient-styled interactive selector in the submission modal enabling choice of Modern Pop, Hormozi, TikTok, or No Captions.
- **On-Demand Restyling**: Sidebar controls in the clips page allowing users to preview and regenerate caption styles dynamically via a dedicated REST endpoint `POST /api/clips/{id}/restyle`, which overwrites the video with the newly rendered subtitles and updates the thumbnail.

## 5. Automation, Scheduling & Publishing
- **Channel Monitor**: Automatically monitors YouTube channels using a background scheduler, triggering the AI clipping pipeline when new videos are uploaded.
- **Publishing Calendar UI**: Frontend dashboard calendar that schedules uploads.
- **YouTube Shorts Publisher**: Implements full YouTube Data API v3 integration with InstalledAppFlow OAuth credentials management to publish Shorts directly with custom snippets and thumbnails.
- **Job Status Polling**: Real-time progress updates on tasks via WebSocket (`/api/jobs/ws/{job_id}`).
