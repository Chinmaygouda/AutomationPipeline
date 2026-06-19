# Phase 2: Visual Style Picker UI & Clip Regeneration

## 🎯 Goal
Enable users to select the new premium styles in a modern, visually engaging modal selector, and implement a single-click "Regenerate" button on the Clip Detail page to quickly change subtitle styles without re-transcribing.

---

## 🛠️ Implementation Tasks

### 1. Modern Frontend Style Selector (Modal UI)
- Open [page.tsx](file:///d:/automation%20video%20clips/clipforge/frontend/app/page.tsx) and locate the modal's Caption Style select section.
- Replace the text-based style buttons with stylized **visual selection cards**:
  - Render cards with gradients, descriptions, and custom styling.
  - Options mapping:
    - `modern_pop` $\rightarrow$ Title: "✨ Modern Pop", Desc: "Lumina Synth purple glow & scale pop"
    - `hormozi` $\rightarrow$ Title: "💥 Bold Hormozi", Desc: "Large uppercase bold yellow text"
    - `tiktok` $\rightarrow$ Title: "📝 TikTok Box", Desc: "White text with dark rounded background box"
    - `none` $\rightarrow$ Title: "🚫 No Captions", Desc: "Render vertical crop only"
  - Apply smooth HSL transitions, hover effects, and a prominent active border.

### 2. On-Demand Clip Caption Regeneration (Backend API)
- Create a new API route in `backend/api/routes/clips.py` or `backend/api/routes/videos.py`:
  - `POST /api/clips/{clip_id}/restyle`
  - Accepts a JSON payload: `{"caption_style": str}`
  - Fetches the existing clip database record.
  - Resolves original raw clip path, reads original transcription segments from the database, and calls `generate_ass` with the new style.
  - Runs FFmpeg reframing/caption-burning pass to overwrite the output clip video `final.mp4`.
  - Re-generates the thumbnail.
  - Updates database records.

### 3. Frontend Restyle UI on Clip Detail Page
- Locate the Clip Detail overlay/modal or edit options in the frontend.
- Add a dropdown or card-based restyling menu.
- Add a "Regenerate Style" button which triggers the `restyle` API and displays a loading state.
- Automatically refresh the clip preview player once the regeneration task completes.

---

## 🚀 Deployment Status
- **Post-Phase Action**: **🚀 DEPLOY TARGET 1** — **✅ COMPLETE & READY FOR DEPLOY**.
- Perform a hot-patch deployment of backend services (`clip_cutter.py`, api routes) and build the Next.js frontend to release the brand-new caption style picker and editing interface.
- **Verification status**: Tested and validated `/api/clips/{clip_id}/restyle` API endpoint (overwrites final video and thumbnail, returns HTTP 200). Updated front-end components to use gradient picker cards and auto-reload on restyling complete.
