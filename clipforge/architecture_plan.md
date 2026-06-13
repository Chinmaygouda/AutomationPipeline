# 🎬 AI Video Automation Platform — Full Architecture Plan

## Executive Summary
A single-user, production-grade platform that monitors YouTube channels, auto-clips long-form videos into viral shorts using AI, and publishes them back to YouTube Shorts — fully automated.

---

## 🧱 Tech Stack (Industry-Ready, Maximum Free Tier)

| Layer | Technology | Why |
|---|---|---|
| **Frontend** | Next.js 14 (App Router) + TypeScript | SSR, modern, deployable to Netlify |
| **Styling** | Tailwind CSS + shadcn/ui | Premium component library |
| **Backend API** | Python FastAPI | Async, fast, perfect for AI/ML |
| **Task Queue** | Celery + Redis | Background job processing |
| **AI Transcription** | OpenAI Whisper (local) | 100% free, offline, highly accurate |
| **Scene Detection** | PySceneDetect + OpenCV | Free, detects shot changes |
| **Video Processing** | FFmpeg + yt-dlp | Industry standard, free |
| **Face Detection** | OpenCV Haar Cascades | Free, real-time face tracking |
| **Database** | SQLite (via SQLAlchemy) | Zero config, perfect for single user |
| **Publishing** | YouTube Data API v3 | Free (10K units/day quota) |
| **Deployment** | Docker Compose | One-command full stack launch |
| **Frontend Deploy** | Netlify | Free tier, instant deploys |

---

## 🏗️ System Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    Next.js Frontend (Netlify)                │
│  Dashboard │ Clips Library │ Automation │ Publish │ Settings │
└─────────────────────────┬───────────────────────────────────┘
                          │ REST API
┌─────────────────────────▼───────────────────────────────────┐
│                   FastAPI Backend                            │
│  /api/videos  │  /api/clips  │  /api/jobs  │  /api/publish  │
└────────┬──────────────────────────────────┬─────────────────┘
         │                                  │
┌────────▼────────┐                ┌────────▼─────────────────┐
│   Celery Worker  │                │    SQLite Database        │
│  (AI Pipeline)   │                │  videos, clips, jobs,     │
│                  │                │  channels, settings       │
│ 1. yt-dlp        │                └──────────────────────────┘
│ 2. Whisper       │
│ 3. Scene Detect  │
│ 4. Clip Scorer   │
│ 5. FFmpeg Cut    │
│ 6. Caption Burn  │
│ 7. YouTube API   │
└──────────────────┘
```

---

## 📁 Project Structure

```
platform/
├── frontend/                    # Next.js 14
│   ├── app/
│   │   ├── (auth)/
│   │   │   └── login/
│   │   ├── dashboard/           # Main dashboard
│   │   ├── clips/               # Generated clips library
│   │   │   └── [id]/            # Individual clip editor
│   │   ├── automation/          # Channel automation rules
│   │   ├── publish/             # Publishing queue & schedule
│   │   └── settings/            # API keys, preferences
│   ├── components/
│   │   ├── ui/                  # shadcn components
│   │   ├── VideoUploader.tsx
│   │   ├── ClipCard.tsx
│   │   ├── JobStatus.tsx
│   │   ├── ChannelCard.tsx
│   │   └── PublishCalendar.tsx
│   ├── lib/
│   │   ├── api.ts               # Backend API client
│   │   └── utils.ts
│   └── ...
│
├── backend/                     # FastAPI
│   ├── api/
│   │   ├── routes/
│   │   │   ├── videos.py        # Upload/YouTube URL input
│   │   │   ├── clips.py         # Clip management
│   │   │   ├── jobs.py          # Job status polling
│   │   │   ├── channels.py      # Channel automation
│   │   │   └── publish.py       # YouTube publishing
│   │   └── deps.py
│   ├── services/
│   │   ├── downloader.py        # yt-dlp YouTube download
│   │   ├── transcriber.py       # Whisper transcription
│   │   ├── scene_detector.py    # PySceneDetect
│   │   ├── clip_scorer.py       # AI viral moment scoring
│   │   ├── clip_cutter.py       # FFmpeg clip extraction
│   │   ├── caption_burner.py    # Subtitle styling + burn-in
│   │   ├── face_tracker.py      # OpenCV 9:16 reframing
│   │   ├── publisher.py         # YouTube Data API
│   │   └── channel_monitor.py   # Auto-monitor channels
│   ├── tasks/
│   │   ├── process_video.py     # Main Celery task pipeline
│   │   └── monitor_channels.py  # Scheduled channel check
│   ├── models/
│   │   ├── database.py
│   │   ├── video.py
│   │   ├── clip.py
│   │   ├── job.py
│   │   └── channel.py
│   ├── main.py
│   ├── config.py
│   └── requirements.txt
│
├── docker-compose.yml           # Full stack orchestration
├── .env.example
└── README.md
```

---

## 🤖 AI Clipping Pipeline (Step-by-Step)

```
Input: YouTube URL or local MP4
         │
         ▼
[1] DOWNLOAD (yt-dlp)
    → Download best quality MP4
    → Extract audio separately
         │
         ▼
[2] TRANSCRIBE (Whisper base/small model)
    → Full transcript with word-level timestamps
    → Speaker diarization (optional)
         │
         ▼
[3] SCENE DETECTION (PySceneDetect)
    → Detect shot boundaries
    → Identify scene change timestamps
         │
         ▼
[4] VIRAL SCORING ALGORITHM
    → Score each 30-60s segment on:
       • Energy (audio loudness peaks)
       • Keyword density (question marks, exclamations)
       • Sentence completeness (full thought units)
       • Scene change frequency (visual dynamism)
       • Topic transition detection
    → Rank top N segments
         │
         ▼
[5] CLIP EXTRACTION (FFmpeg)
    → Cut top segments to exact timestamps
    → Re-encode for optimal quality
         │
         ▼
[6] 9:16 REFRAMING (OpenCV + FFmpeg)
    → Detect face positions
    → Auto-pan/zoom to keep face centered
    → Output vertical format
         │
         ▼
[7] CAPTION GENERATION (Whisper timestamps)
    → Style captions (bold, colored keywords)
    → Burn subtitles into video
         │
         ▼
[8] OUTPUT: Ready-to-publish MP4 clips
```

---

## 📡 YouTube API Integration

### Required Setup (One-time):
1. Google Cloud Console → Create Project
2. Enable YouTube Data API v3
3. Create OAuth 2.0 credentials
4. Download `client_secrets.json`

### Operations:
| Action | API Method | Daily Quota Cost |
|---|---|---|
| Upload video | `videos.insert` | ~1600 units |
| Set thumbnail | `thumbnails.set` | 50 units |
| Update metadata | `videos.update` | 50 units |
| List channel videos | `search.list` | 100 units |

**Free quota: 10,000 units/day → ~6 uploads/day free**

---

## ⚙️ Channel Automation Flow

```
User adds YouTube Channel URL
         │
         ▼
[Celery Beat Scheduler] — checks every 30 mins
         │
         ▼
Fetch latest videos via YouTube API
         │
         ▼
Compare with already-processed video IDs (SQLite)
         │
         ▼
New video found? → Trigger full AI pipeline automatically
         │
         ▼
Clips generated → Auto-queue for publishing
         │
         ▼
Publish to YouTube Shorts at scheduled time
```

---

## 🚀 Deployment Strategy

### Option A: Local Machine (Recommended to Start)
- Docker Compose runs everything
- Frontend served locally or pushed to Netlify
- Backend on `localhost:8000`

### Option B: VPS (Production)
- DigitalOcean / Hetzner (~$5/month)
- Docker Compose on VPS
- Nginx reverse proxy
- Frontend on Netlify pointing to VPS API

### Option C: Free Cloud (Limited)
- Frontend: Netlify (free)
- Backend: Render.com free tier (spins down after inactivity)
- Redis: Upstash free tier

---

## 📋 Build Order (Phases)

### Phase 1: Core Pipeline (Week 1)
- [x] Project scaffolding (Next.js + FastAPI)
- [x] YouTube URL download (yt-dlp)
- [x] Whisper transcription
- [x] Basic clip scoring + FFmpeg cutting
- [x] Clips library dashboard

### Phase 2: AI & Publishing Core (Week 2)
- [x] Scene detection integration
- [x] Job status real-time updates (WebSocket `/api/jobs/ws/{job_id}`)
- [x] YouTube OAuth setup & credentials guide
- [x] Direct publishing to YouTube Shorts (publish-now API)
- [x] OAuth callback handler (`GET /api/publish/oauth-callback`)

### Phase 3: Advanced Media & Scheduling (Week 3)
- [x] 9:16 face reframing (EMA dynamic tracking + static fallback)
- [x] Caption burn-in with styling (ASS subtitles with gradient + animation)
- [x] Publishing queue + scheduling UI
- [x] Thumbnail generation
- [x] Template overlay mode (custom background canvas)

### Phase 4: Automation (Week 4)
- [x] Channel URL monitoring (APScheduler every 30 min)
- [x] Celery Beat scheduler (task queue with auto-retry)
- [x] Auto-pipeline trigger on new channel video
- [x] Notification system (Discord/Slack webhook + SMTP email)

### Phase 5: Polish & Deploy (Week 5)
- [ ] Docker Compose finalization
- [ ] Netlify frontend deploy
- [ ] Error handling + retry logic
- [ ] README + setup guide

---

## 🔑 Environment Variables Needed

```env
# YouTube API
YOUTUBE_CLIENT_ID=
YOUTUBE_CLIENT_SECRET=
YOUTUBE_REFRESH_TOKEN=

# OpenAI (optional - for GPT-assisted scoring)
OPENAI_API_KEY=

# App Config
SECRET_KEY=your-secret-key
DATABASE_URL=sqlite:///./app.db
REDIS_URL=redis://localhost:6379
UPLOAD_DIR=./uploads
OUTPUT_DIR=./outputs
WHISPER_MODEL=base  # base/small/medium/large
MAX_CLIP_DURATION=60
MIN_CLIP_DURATION=15
```

---

## ⚡ Quick Start (After Build)
```bash
# Clone and setup
git clone <repo>
cp .env.example .env
# Fill in your API keys

# Start everything
docker-compose up -d

# Frontend
cd frontend && npm install && npm run dev
```
