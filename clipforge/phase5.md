# Phase 5: Split-Screen Templates & Brand Overlays

## 🎯 Goal
Implement dual-video split-screen templates (e.g. podcast/anime clip on top, gaming/satisfying video on bottom) and custom logo watermarks to further personalize and enhance video quality.

---

## 🛠️ Implementation Tasks

### 1. Logo Watermark Overlay Support
- Add a configuration field `BRAND_LOGO_PATH` in `config.py` pointing to a local PNG.
- Update `reframe_to_vertical` in [clip_cutter.py](file:///d:/automation%20video%20clips/clipforge/backend/services/clip_cutter.py):
  - If a watermark is configured, add a secondary input option `-i logo.png` and append a filter block to overlay the logo in the top-right or bottom-right corner of the video.

### 2. Dual-Video Split-Screen Filter
- Implement support for secondary video tracks (like satisfying gameplay clips stored in a templates folder).
- Update the FFmpeg filter graph to:
  - Crop and scale the main video to the top half of the 1080x1920 canvas (`1080x960`).
  - Crop and scale the satisfying background video to the bottom half (`1080x960`).
  - Use `vstack` or `overlay` in FFmpeg filter complex to stack them vertically.
  - Mix only the audio of the main video, ignoring the audio of the background gameplay.

---

## 🚀 Deployment Status
- **Post-Phase Action**: **🚀 DEPLOY TARGET 3**.
- Complete full regression testing on the video compilation engine and deploy Phase 4 (Emojis) and Phase 5 (Layouts/Watermarks) to release the complete, feature-rich multi-media content generation system.
