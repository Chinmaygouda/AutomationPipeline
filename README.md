# ⚡ ClipForge — Autonomous AI Video Repurposing & Multi-Destination Platform

[![FastAPI](https://img.shields.io/badge/FastAPI-0.111.0-009688.svg?style=flat&logo=FastAPI&logoColor=white)](https://fastapi.tiangolo.com)
[![Next.js](https://img.shields.io/badge/Next.js-16.2.7-black.svg?style=flat&logo=next.js&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19.2.4-blue.svg?style=flat&logo=react&logoColor=white)](https://react.dev/)
[![Celery](https://img.shields.io/badge/Celery-5.4.0-37814A.svg?style=flat&logo=celery&logoColor=white)](https://docs.celeryq.dev/)
[![Redis](https://img.shields.io/badge/Redis-5.0.6-DC382D.svg?style=flat&logo=redis&logoColor=white)](https://redis.io/)
[![FFmpeg](https://img.shields.io/badge/FFmpeg-libx264-007808.svg?style=flat&logo=ffmpeg&logoColor=white)](https://ffmpeg.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15-4169E1.svg?style=flat&logo=postgresql&logoColor=white)](https://www.postgresql.org/)

ClipForge is an enterprise-grade, self-hosted autonomous video repurposing and publishing platform. It ingests long-form content from YouTube streams, local storage, podcasts, and gameplay footage, uses AI moment scoring and computer vision to frame engaging 9:16 vertical shorts (1080×1920), attaches channel-specific outro branding, and automates multi-destination scheduling and publishing directly to **YouTube Shorts** and **Instagram Reels**.

The core application code is located in [`clipforge/`](clipforge/README.md).

---

## 🌟 The Core Creative Studios & Automation Engines

1. **⚡ Normal Clipping Studio (`/`)**: High-retention viral moment discovery via Whisper + Cloud LLMs (AI Highlights or Equal Split), custom clip counts, and duration presets (15s to 60s).
2. **🎮 Dual-Region Gaming Studio (`/gaming`)**: Dual draggable ROI framing (Gameplay 9:16 locked, Facecam free crop), automated facecam detection, squircle facecam overlays, ambient blurred gameplay backdrop, live 60fps composite preview, and saved channel profiles.
3. **🎙️ Podcast & Interview Studio (`/podcasts`)**: Dual intake sources (`[🔗 YouTube URL]` and `[📁 System Storage]`), multi-speaker participant tracking, and 2 distinct modes:
   - **Standard (Continuous Camera Follower):** Smooth, continuous 9:16 panning and reframing tracking active speakers without abrupt shot cuts.
   - **AI Smart Director (Dynamic Cuts):** Autonomous cinematic cutting between Speaker A close-up, Speaker B close-up, and Side-by-Side (A + B) split with blurred ambient background.
4. **🎞️ Upload Studio (`/studio`)**: Resumable RFC 7233 multi-video batch upload, drag-and-drop queue management, FFprobe validation, automatic 9:16 vertical shorts reframing with blurred background for widescreen footage, and strict mid-flight destination channel locking (`🔒 Channels Locked (Processing Active)`).
5. **📡 Live Stream Monitoring & Clipping (`/live-streaming`)**: Real-time stream health telemetry, live caption overlay preview, and automated highlight extraction for active YouTube Live / RTMP streams.
6. **🚀 Multi-Platform Publishing Studio (`/publish`)**:
   - **YouTube Shorts**: Multi-channel OAuth 2.0, automated outros, cadence cooldown tracking, direct short watch links, and re-publish workflow.
   - **Instagram Reels**: Meta Graph API v21.0, cryptographic media staging bridge (RFC 7233 range queries, signed identity tokens), AI caption/hashtag generation, and container polling.

---

## 🎯 Technical Highlights & Quality Invariants

* **Dual Platform Publishing:** Native integration with YouTube Shorts and Instagram Reels (Meta Graph API v21.0).
* **Safe Publishing Invariants:** Strict `privacy="private"` default publishing and `-sn` zero-caption mandate across all FFmpeg video processing.
* **Concurrency Gate:** Strict 5-video active concurrency limit with automated FIFO queueing.
* **Resilient Worker Lifecycle:** Celery Beat stale-job sweeper recovering orphaned tasks with zero pipeline stalls.

---

## 🚀 Quick Start Setup Guide

### Using Docker Compose (Recommended)
```bash
cd clipforge
cp .env.example .env
# Edit .env with your Google OAuth, Meta API, and AI API keys
docker compose up -d --build
```

Then start the frontend:
```bash
cd clipforge/frontend
npm install
npm run dev
```
Open **`http://localhost:3000`** in your browser.

For complete documentation, architecture diagrams, and manual setup guides, see [clipforge/README.md](clipforge/README.md).
