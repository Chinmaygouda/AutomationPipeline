# Upcoming Features Backlog (ClipForge Roadmap)

This file tracks all features that need to be added to ClipForge, organized by functional area and mapped to their respective execution phase files.

---

## 📅 Roadmap Overview & Deployment Strategy

To ensure stability, we split the backlog into **5 distinct phases**. Each phase has its own dedicated `.md` file in the workspace root containing detailed implementation steps and tasks.

| Phase | Dedicated File | Key Features Included | Deployment Milestone |
| :--- | :--- | :--- | :--- |
| **Phase 1** | [phase1.md](file:///d:/automation%20video%20clips/clipforge/phase1.md) | Smart Transcript Chunking, Word-Level Timestamps Interpolation, 3 Premium ASS Karaoke Styles | **Deploy immediately after Phase 2** (Major visual upgrade package) |
| **Phase 2** | [phase2.md](file:///d:/automation%20video%20clips/clipforge/phase2.md) | Frontend Visual Style Picker UI (Modal Selector & Regeneration Button) | **🚀 DEPLOY TARGET 1** (Releases new subtitle experience) |
| **Phase 3** | [phase3.md](file:///d:/automation%20video%20clips/clipforge/phase3.md) | Automated Copyright Claim Verification (Private-First Upload & Status Polling API) | **🚀 DEPLOY TARGET 2** (Channel safety/legal compliance release) |
| **Phase 4** | [phase4.md](file:///d:/automation%20video%20clips/clipforge/phase4.md) | Keyword-Based Emoji Injection Engine | **Deploy after Phase 5** (Aesthetics expansion) |
| **Phase 5** | [phase5.md](file:///d:/automation%20video%20clips/clipforge/phase5.md) | Split-Screen Templates & Visual Branding Overlays | **🚀 DEPLOY TARGET 3** (Multi-layout video creator release) |

---

## 📋 Feature Backlog List

### 💬 Subtitles & Typography Upgrades
- [x] **Smart Chunking Algorithm** (Phase 1)
  - Split transcripts into readable lines (max 3 words, max 1.5s, natural pause gaps, punctuation splits).
- [x] **Word-Level Highlight Rendering (Karaoke style)** (Phase 1)
  - Output timed Dialogue lines per word in ASS format. Make active words pop in color/casing while keeping other words grayed/white.
- [x] **Premium Typography Styles**:
  - `hormozi`: Large, uppercase, yellow highlight, thick outline (Phase 1).
  - `tiktok`: Medium, rounded font, semi-transparent background box, cyan highlight (Phase 1).
  - `modern_pop`: Medium-large, indigo glow, fade-in and scale pop animation (Phase 1).
- [x] **Word-Level Timestamp Interpolation** (Phase 1)
  - Fallback math to estimate word timings when cloud endpoints do not provide them.

### 🎨 Frontend UI / Style Customization
- [ ] **Visual Style Cards** (Phase 2)
  - Redesign the caption selector in the upload/URL submission modal with modern visual selection cards.
- [ ] **On-Demand Clip Regeneration** (Phase 2)
  - Add a style selector and "Regenerate Video" action in the Clip Detail view to quickly test different presets on an existing clip without re-running transcription.

### 🛡️ Copyright Mitigation & Automation
- [ ] **Private-First Upload Policy** (Phase 3)
  - Modify the YouTube publisher client to upload videos as private/unlisted.
- [ ] **Content ID Status Polling API** (Phase 3)
  - Poll the YouTube API `videos.list` endpoint to scan for licensing/claim notices after upload.
- [ ] **Automated Public Release / Alerting** (Phase 3)
  - Promote clean clips to public automatically. Flag claimed clips in the DB and notify the user via webhook/email.

### 😃 Emojis & Brand Customization
- [ ] **Keyword Emoji Injector** (Phase 4)
  - Map keywords in transcriptions to emojis and insert them directly into the subtitles.
- [ ] **Watermark / Branding Overlays** (Phase 5)
  - Add image watermarks or custom overlays onto the video output.
- [ ] **Split-Screen layouts** (Phase 5)
  - Render dual-video layouts (e.g. podcast on top, gameplay on bottom).
