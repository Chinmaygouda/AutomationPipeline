# ⚡ ClipForge — Autonomous AI Video Repurposing & Multi-Destination Platform

[![FastAPI](https://img.shields.io/badge/FastAPI-0.111.0-009688.svg?style=flat&logo=FastAPI&logoColor=white)](https://fastapi.tiangolo.com)
[![Next.js](https://img.shields.io/badge/Next.js-16.2.7-black.svg?style=flat&logo=next.js&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19.2.4-blue.svg?style=flat&logo=react&logoColor=white)](https://react.dev/)
[![Celery](https://img.shields.io/badge/Celery-5.4.0-37814A.svg?style=flat&logo=celery&logoColor=white)](https://docs.celeryq.dev/)
[![Redis](https://img.shields.io/badge/Redis-5.0.6-DC382D.svg?style=flat&logo=redis&logoColor=white)](https://redis.io/)
[![FFmpeg](https://img.shields.io/badge/FFmpeg-libx264-007808.svg?style=flat&logo=ffmpeg&logoColor=white)](https://ffmpeg.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15-4169E1.svg?style=flat&logo=postgresql&logoColor=white)](https://www.postgresql.org/)

ClipForge is an enterprise-grade, self-hosted autonomous video repurposing and publishing platform. It ingests long-form content from YouTube streams, local storage, podcasts, and gameplay footage, uses AI moment scoring and computer vision to frame engaging 9:16 vertical shorts (1080×1920), attaches channel-specific outro branding, and automates multi-destination scheduling and publishing directly to YouTube Shorts.

The core application code is located in [`clipforge/`](clipforge/README.md).

---

## 🌟 The 4 Core Creative Studios

1. **⚡ Normal Clipping Studio (`/`)**: High-retention viral moment discovery via Whisper + Cloud LLMs (AI Highlights or Equal Split), custom clip counts, and duration presets (15s to 60s).
2. **🎮 Dual-Region Gaming Studio (`/gaming`)**: In-page studio with dual draggable/resizable ROI framing (Gameplay 9:16 locked, Facecam free crop), live 60fps 9:16 composite canvas preview with real-time PiP placement, direct click-to-play, and seamless video sync.
3. **🎙️ Podcast & Interview Studio (`/podcasts`)**: Dual intake sources (`[🔗 YouTube URL]` and `[📁 System Storage]`), multi-speaker participant tracking, and 2 distinct modes:
   - **Standard (Continuous Camera Follower):** Smooth, continuous 9:16 panning and reframing tracking active speakers without abrupt shot cuts.
   - **AI Smart Director (Dynamic Cuts):** Autonomous cinematic cutting between Speaker A close-up, Speaker B close-up, and Side-by-Side (A + B) split with blurred ambient background.
4. **🎞️ Upload Studio (`/studio`)**: Resumable RFC 7233 multi-video batch upload, drag-and-drop queue management, FFprobe validation, automatic 9:16 vertical shorts reframing with blurred background for widescreen footage, and strict mid-flight destination channel locking (`🔒 Channels Locked (Processing Active)`).

---

## 🎯 Multi-Destination Routing & Channel Outros (`/youtube-channels`)

* **Multi-Channel Management:** Connect and authenticate multiple YouTube destination channels via OAuth 2.0.
* **Custom Channel Outros:** Configure distinct outros per channel (video or image, 1–15 seconds duration, automatic 1080×1920 scaling, audio crossfading).
* **Simultaneous Batch Routing:** Route clips to multiple channels in a single pass. ClipForge renders destination-specific variants concatenated with each channel's configured outro.
* **Core Safety Invariants:** Strict `privacy="private"` default publishing and `-sn` zero-caption mandate across all FFmpeg video processing.

---

## 🚀 Quick Start Setup Guide

### Using Docker Compose (Recommended)
```bash
cd clipforge
cp .env.example .env
# Edit .env with your Google OAuth and AI API keys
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

