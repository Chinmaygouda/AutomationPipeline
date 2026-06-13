import os
import sys
import sqlite3
import json
import uvicorn
import webbrowser
from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse
from pydantic import BaseModel
from pathlib import Path

# Initialize FastAPI app
app = FastAPI(title="ClipForge Metadata Review Dashboard")

DB_PATH = Path(__file__).parent / "clipforge.db"

class MetadataUpdate(BaseModel):
    title: str
    description: str
    tags: list[str]
    pinned_comment: str
    privacy: str
    made_for_kids: bool
    category: str

def get_db_connection():
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    return conn

@app.get("/api/clips")
def list_clips():
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        query = """
            SELECT c.*, v.title as source_title 
            FROM clips c
            LEFT JOIN videos v ON c.video_id = v.id
            ORDER BY c.created_at DESC
        """
        rows = cursor.execute(query).fetchall()
        clips = []
        for r in rows:
            clip = dict(r)
            # Parse tags JSON array
            try:
                clip["tags"] = json.loads(clip["tags"]) if clip["tags"] else []
            except Exception:
                clip["tags"] = [t.strip() for t in clip["tags"].split(",") if t.strip()] if clip["tags"] else []
            clips.append(clip)
        return clips
    finally:
        conn.close()

@app.patch("/api/clips/{clip_id}")
def update_clip_metadata(clip_id: str, data: MetadataUpdate):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        # Verify clip exists
        clip = cursor.execute("SELECT id FROM clips WHERE id = ?", (clip_id,)).fetchone()
        if not clip:
            raise HTTPException(status_code=404, detail="Clip not found")
        
        cursor.execute(
            """
            UPDATE clips
            SET title = ?, description = ?, tags = ?, pinned_comment = ?, privacy = ?, made_for_kids = ?, category = ?
            WHERE id = ?
            """,
            (
                data.title[:60],
                data.description,
                json.dumps(data.tags[:20]),
                data.pinned_comment[:100],
                data.privacy,
                1 if data.made_for_kids else 0,
                data.category,
                clip_id
            )
        )
        conn.commit()
        return {"status": "success", "message": "Metadata updated successfully"}
    finally:
        conn.close()

@app.post("/api/clips/{clip_id}/publish")
def publish_clip(clip_id: str):
    import httpx
    # Delegate to backend publish API
    try:
        r = httpx.post(f"http://localhost:8000/api/clips/{clip_id}/publish", timeout=60.0)
        if r.status_code == 200:
            return r.json()
        else:
            raise HTTPException(status_code=r.status_code, detail=r.text)
    except Exception as e:
        # DB fallback or show error
        raise HTTPException(status_code=500, detail=f"Failed to publish via backend API: {e}")

@app.get("/", response_class=HTMLResponse)
def index_page():
    html_content = """<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>ClipForge Studio — Metadata Review Portal</title>
    <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;600;700&display=swap" rel="stylesheet">
    <style>
        :root {
            --primary: #c0c1ff;
            --primary-glow: rgba(192, 193, 255, 0.4);
            --secondary: #d0bcff;
            --bg-base: #0d141d;
            --bg-surface: rgba(25, 32, 41, 0.7);
            --bg-surface-opaque: #192029;
            --text-color: #f1f3f5;
            --text-muted: #9ba3af;
            --glass-border: rgba(255, 255, 255, 0.08);
            --accent-green: #2ecc71;
            --accent-yellow: #f1c40f;
            --accent-red: #e74c3c;
        }

        * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
            font-family: 'Outfit', sans-serif;
            -webkit-font-smoothing: antialiased;
        }

        body {
            background-color: var(--bg-base);
            color: var(--text-color);
            overflow-x: hidden;
            min-height: 100vh;
            display: flex;
            flex-direction: column;
            position: relative;
        }

        /* 3D Floating Mesh Orbs Background */
        .background-portal {
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            z-index: -1;
            overflow: hidden;
            pointer-events: none;
        }

        .orb {
            position: absolute;
            border-radius: 50%;
            filter: blur(120px);
            opacity: 0.15;
            animation: floatOrb 20s infinite ease-in-out;
        }

        .orb-1 {
            width: 500px;
            height: 500px;
            background: radial-gradient(circle, var(--primary) 0%, transparent 70%);
            top: -10%;
            left: 10%;
        }

        .orb-2 {
            width: 600px;
            height: 600px;
            background: radial-gradient(circle, var(--secondary) 0%, transparent 70%);
            bottom: -20%;
            right: 10%;
            animation-delay: -5s;
        }

        .orb-3 {
            width: 400px;
            height: 400px;
            background: radial-gradient(circle, #ff007f 0%, transparent 75%);
            top: 40%;
            right: -10%;
            animation-delay: -10s;
        }

        @keyframes floatOrb {
            0%, 100% { transform: translate(0, 0) scale(1); }
            50% { transform: translate(40px, -60px) scale(1.1); }
        }

        header {
            padding: 24px 40px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-bottom: 1px solid var(--glass-border);
            background: rgba(13, 20, 29, 0.5);
            backdrop-filter: blur(10px);
            z-index: 10;
        }

        .logo-container {
            display: flex;
            align-items: center;
            gap: 12px;
        }

        .logo-icon {
            width: 32px;
            height: 32px;
            background: linear-gradient(135deg, var(--primary), var(--secondary));
            border-radius: 8px;
            display: flex;
            align-items: center;
            justify-content: center;
            font-weight: bold;
            color: #000;
        }

        .logo-text {
            font-size: 24px;
            font-weight: 700;
            background: linear-gradient(to right, #ffffff, var(--primary));
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
        }

        .container {
            max-width: 1600px;
            margin: 0 auto;
            padding: 40px;
            display: grid;
            grid-template-columns: 350px 1fr;
            gap: 40px;
            flex-grow: 1;
            z-index: 5;
        }

        .clips-sidebar {
            background: var(--bg-surface);
            border: 1px solid var(--glass-border);
            border-radius: 16px;
            backdrop-filter: blur(12px);
            padding: 24px;
            display: flex;
            flex-direction: column;
            gap: 16px;
            max-height: calc(100vh - 180px);
            overflow-y: auto;
        }

        .sidebar-title {
            font-size: 18px;
            font-weight: 600;
            color: var(--text-color);
            border-bottom: 1px solid var(--glass-border);
            padding-bottom: 12px;
        }

        .clip-list-item {
            padding: 14px;
            border-radius: 10px;
            border: 1px solid transparent;
            background: rgba(255, 255, 255, 0.02);
            cursor: pointer;
            transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        }

        .clip-list-item:hover {
            background: rgba(255, 255, 255, 0.05);
            border-color: rgba(255, 255, 255, 0.1);
            transform: translateY(-2px);
        }

        .clip-list-item.active {
            background: rgba(192, 193, 255, 0.1);
            border-color: var(--primary);
            box-shadow: 0 0 15px rgba(192, 193, 255, 0.15);
        }

        .clip-item-title {
            font-weight: 600;
            font-size: 14px;
            margin-bottom: 6px;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .clip-item-meta {
            display: flex;
            justify-content: space-between;
            font-size: 12px;
            color: var(--text-muted);
        }

        .badge {
            padding: 2px 6px;
            border-radius: 4px;
            font-weight: 600;
            font-size: 10px;
            text-transform: uppercase;
        }

        .badge-pending { background: rgba(241, 196, 15, 0.15); color: var(--accent-yellow); }
        .badge-ready { background: rgba(192, 193, 255, 0.2); color: var(--primary); }
        .badge-approved { background: rgba(46, 204, 113, 0.15); color: var(--accent-green); }
        .badge-published { background: rgba(46, 204, 113, 0.25); color: var(--accent-green); border: 1px solid var(--accent-green); }

        .editor-workspace {
            display: grid;
            grid-template-columns: 1fr 450px;
            gap: 40px;
        }

        .editor-card, .preview-card {
            background: var(--bg-surface);
            border: 1px solid var(--glass-border);
            border-radius: 20px;
            backdrop-filter: blur(12px);
            padding: 32px;
            display: flex;
            flex-direction: column;
            gap: 24px;
        }

        .editor-card-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-bottom: 1px solid var(--glass-border);
            padding-bottom: 16px;
        }

        .card-title {
            font-size: 22px;
            font-weight: 700;
        }

        .input-group {
            display: flex;
            flex-direction: column;
            gap: 8px;
        }

        label {
            font-size: 14px;
            font-weight: 600;
            color: var(--primary);
            text-transform: uppercase;
            letter-spacing: 0.5px;
        }

        input, textarea, select {
            background: rgba(0, 0, 0, 0.3);
            border: 1px solid var(--glass-border);
            border-radius: 8px;
            padding: 12px 16px;
            color: var(--text-color);
            font-size: 15px;
            transition: all 0.3s;
        }

        input:focus, textarea:focus, select:focus {
            outline: none;
            border-color: var(--primary);
            box-shadow: 0 0 10px var(--primary-glow);
        }

        textarea {
            resize: vertical;
            min-height: 120px;
        }

        .char-counter {
            font-size: 12px;
            color: var(--text-muted);
            align-self: flex-end;
        }

        .row-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 20px;
        }

        .action-row {
            display: flex;
            justify-content: flex-end;
            gap: 16px;
            margin-top: 12px;
            border-top: 1px solid var(--glass-border);
            padding-top: 24px;
        }

        .btn {
            padding: 14px 28px;
            border-radius: 8px;
            font-weight: 600;
            font-size: 15px;
            cursor: pointer;
            transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
            border: none;
        }

        .btn-secondary {
            background: rgba(255, 255, 255, 0.05);
            border: 1px solid var(--glass-border);
            color: var(--text-color);
        }

        .btn-secondary:hover {
            background: rgba(255, 255, 255, 0.1);
        }

        .btn-primary {
            background: linear-gradient(135deg, var(--primary), var(--secondary));
            color: #0d141d;
            box-shadow: 0 4px 15px rgba(192, 193, 255, 0.25);
        }

        .btn-primary:hover {
            transform: translateY(-2px);
            box-shadow: 0 6px 20px rgba(192, 193, 255, 0.4);
        }

        .btn-publish {
            background: linear-gradient(135deg, #ff4757, #ff6b81);
            color: white;
            box-shadow: 0 4px 15px rgba(255, 71, 87, 0.25);
        }

        .btn-publish:hover {
            transform: translateY(-2px);
            box-shadow: 0 6px 20px rgba(255, 71, 87, 0.4);
        }

        /* Preview card styling mimicking YouTube */
        .preview-card {
            background: rgba(10, 15, 22, 0.8);
        }

        .yt-preview-phone {
            width: 100%;
            aspect-ratio: 9/16;
            background: #000;
            border-radius: 24px;
            border: 8px solid #333;
            position: relative;
            overflow: hidden;
            display: flex;
            align-items: center;
            justify-content: center;
            box-shadow: 0 20px 45px rgba(0, 0, 0, 0.6);
        }

        .yt-video-overlay {
            position: absolute;
            bottom: 0;
            left: 0;
            width: 100%;
            padding: 20px;
            background: linear-gradient(to top, rgba(0,0,0,0.8), transparent);
            display: flex;
            flex-direction: column;
            gap: 12px;
            z-index: 3;
        }

        .yt-username {
            font-size: 14px;
            font-weight: 600;
            display: flex;
            align-items: center;
            gap: 8px;
        }

        .yt-avatar {
            width: 28px;
            height: 28px;
            border-radius: 50%;
            background: var(--primary);
        }

        .yt-title {
            font-size: 13px;
            line-height: 1.4;
            font-weight: 400;
            color: #fff;
        }

        .yt-pinned-comment-box {
            background: rgba(255, 255, 255, 0.1);
            border-radius: 8px;
            padding: 10px;
            font-size: 12px;
            display: flex;
            flex-direction: column;
            gap: 4px;
        }

        .yt-pinned-label {
            font-size: 10px;
            color: var(--secondary);
            font-weight: 700;
            text-transform: uppercase;
        }

        /* Analytics Grid */
        .analytics-dashboard {
            margin-top: 24px;
            background: rgba(255, 255, 255, 0.02);
            border: 1px solid var(--glass-border);
            border-radius: 12px;
            padding: 20px;
            display: flex;
            flex-direction: column;
            gap: 16px;
        }

        .analytics-title {
            font-size: 16px;
            font-weight: 600;
            color: var(--primary);
            border-bottom: 1px solid var(--glass-border);
            padding-bottom: 8px;
        }

        .analytics-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 16px;
        }

        .stat-card {
            background: rgba(0, 0, 0, 0.2);
            border: 1px solid var(--glass-border);
            border-radius: 8px;
            padding: 12px;
            display: flex;
            flex-direction: column;
            gap: 4px;
        }

        .stat-value {
            font-size: 18px;
            font-weight: 700;
            color: #fff;
        }

        .stat-label {
            font-size: 11px;
            color: var(--text-muted);
            text-transform: uppercase;
        }

        .view-score-badge {
            grid-column: span 2;
            background: rgba(192, 193, 255, 0.1);
            border: 1px solid var(--primary);
            border-radius: 8px;
            padding: 14px;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }

        .view-score-val {
            font-size: 24px;
            font-weight: 700;
            color: var(--primary);
        }

        .toast {
            position: fixed;
            bottom: 30px;
            right: 30px;
            padding: 16px 24px;
            background: var(--bg-surface-opaque);
            border: 1px solid var(--primary);
            border-radius: 8px;
            box-shadow: 0 10px 25px rgba(0,0,0,0.5);
            display: none;
            z-index: 100;
            animation: slideIn 0.3s ease;
        }

        @keyframes slideIn {
            from { transform: translateY(100px); opacity: 0; }
            to { transform: translateY(0); opacity: 1; }
        }

        .video-container {
            width: 100%;
            height: 100%;
            object-fit: cover;
            position: absolute;
            top: 0;
            left: 0;
            z-index: 1;
        }

        .placeholder-screen {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            height: 400px;
            color: var(--text-muted);
            grid-column: span 2;
            background: var(--bg-surface);
            border: 1px solid var(--glass-border);
            border-radius: 20px;
            gap: 16px;
        }

        .placeholder-icon {
            width: 64px;
            height: 64px;
            opacity: 0.5;
        }
    </style>
</head>
<body>

    <div class="background-portal">
        <div class="orb orb-1"></div>
        <div class="orb orb-2"></div>
        <div class="orb orb-3"></div>
    </div>

    <header>
        <div class="logo-container">
            <div class="logo-icon">CF</div>
            <div class="logo-text">ClipForge Studio</div>
        </div>
        <div>
            <span style="color: var(--text-muted); font-size: 14px;">YouTube Shorts Pipeline Review Portal</span>
        </div>
    </header>

    <div class="container" id="main-container">
        <!-- Sidebar -->
        <div class="clips-sidebar">
            <div class="sidebar-title">Generated Clips</div>
            <div id="clips-list" style="display: flex; flex-direction: column; gap: 12px;">
                <!-- Filled dynamically -->
            </div>
        </div>

        <!-- Editor workspace -->
        <div class="editor-workspace" id="editor-workspace" style="display: none;">
            <div class="editor-card">
                <div class="editor-card-header">
                    <h2 class="card-title" id="edit-header">Edit Short Metadata</h2>
                    <span id="clip-status-badge" class="badge"></span>
                </div>

                <div class="input-group">
                    <label for="clip-title">Title (60 chars max)</label>
                    <input type="text" id="clip-title" maxlength="60" oninput="updatePreviewTitle(this.value)">
                    <div class="char-counter"><span id="title-char-count">0</span>/60</div>
                </div>

                <div class="input-group">
                    <label for="clip-desc">Description (tags automatically added to end)</label>
                    <textarea id="clip-desc" oninput="updatePreviewDesc(this.value)"></textarea>
                </div>

                <div class="input-group">
                    <label for="clip-tags">Tags (comma-separated, max 20)</label>
                    <input type="text" id="clip-tags" placeholder="e.g. funny, tech, shorts" oninput="updatePreviewTags(this.value)">
                </div>

                <div class="input-group">
                    <label for="clip-pinned">Pinned Comment (100 chars max)</label>
                    <input type="text" id="clip-pinned" maxlength="100" placeholder="Optional pinned comment link or CTA" oninput="updatePreviewPinned(this.value)">
                    <div class="char-counter"><span id="pinned-char-count">0</span>/100</div>
                </div>

                <div class="row-grid">
                    <div class="input-group">
                        <label for="clip-privacy">Privacy</label>
                        <select id="clip-privacy">
                            <option value="public">Public</option>
                            <option value="unlisted">Unlisted</option>
                            <option value="private">Private</option>
                        </select>
                    </div>

                    <div class="input-group">
                        <label for="clip-category">Category</label>
                        <select id="clip-category">
                            <option value="22">People & Blogs</option>
                            <option value="24">Entertainment</option>
                            <option value="23">Comedy</option>
                            <option value="20">Gaming</option>
                            <option value="27">Education</option>
                            <option value="28">Science & Tech</option>
                        </select>
                    </div>
                </div>

                <div style="display: flex; align-items: center; gap: 10px; margin-top: 10px;">
                    <input type="checkbox" id="clip-kids" style="width: 20px; height: 20px; cursor: pointer;">
                    <label for="clip-kids" style="text-transform: none; font-size: 15px; color: var(--text-color); cursor: pointer;">Made for kids (COPPA compliant)</label>
                </div>

                <div class="action-row">
                    <button class="btn btn-secondary" onclick="saveMetadata()">Save Changes</button>
                    <button class="btn btn-primary btn-publish" onclick="publishClip()">Publish to YouTube</button>
                </div>
            </div>

            <!-- YouTube phone simulator -->
            <div class="preview-card">
                <h2 class="card-title" style="font-size: 18px; border-bottom: 1px solid var(--glass-border); padding-bottom: 12px;">YouTube Shorts Preview</h2>
                
                <div class="yt-phone-frame-wrapper" style="display: flex; justify-content: center;">
                    <div class="yt-phone-frame">
                        <div class="yt-preview-phone">
                            <video id="preview-video" class="video-container" loop muted controls></video>
                            <div class="yt-video-overlay">
                                <div class="yt-username">
                                    <div class="yt-avatar"></div>
                                    <span>@ClipForgeCreator</span>
                                </div>
                                <div class="yt-title" id="preview-title-display">Shorts Title Preview</div>
                                <div class="yt-pinned-comment-box" id="preview-pinned-box" style="display: none;">
                                    <div class="yt-pinned-label">Pinned Comment</div>
                                    <div id="preview-pinned-display">Pinned comment text goes here</div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Post Upload Analytics Dashboard -->
                <div class="analytics-dashboard" id="analytics-dashboard" style="display: none;">
                    <div class="analytics-title">Post-Publish Performance</div>
                    <div class="analytics-grid">
                        <div class="view-score-badge">
                            <div>
                                <div class="stat-label">Performance View Score</div>
                                <div style="font-size: 11px; color: var(--text-muted); text-transform: none;">View count vs expectations</div>
                            </div>
                            <div class="view-score-val" id="score-val">0.0</div>
                        </div>
                        <div class="stat-card">
                            <span class="stat-value" id="stats-views">0</span>
                            <span class="stat-label">Views</span>
                        </div>
                        <div class="stat-card">
                            <span class="stat-value" id="stats-likes">0</span>
                            <span class="stat-label">Likes</span>
                        </div>
                        <div class="stat-card">
                            <span class="stat-value" id="stats-comments">0</span>
                            <span class="stat-label">Comments</span>
                        </div>
                        <div class="stat-card">
                            <span class="stat-value" id="stats-engagement">0.0%</span>
                            <span class="stat-label">Engagement</span>
                        </div>
                        <div class="stat-card" style="grid-column: span 2;">
                            <span class="stat-value" id="stats-opts" style="font-size: 14px;">0 / 3 attempts</span>
                            <span class="stat-label">Auto Optimization Iterations</span>
                        </div>
                    </div>
                </div>
            </div>
        </div>

        <div class="placeholder-screen" id="placeholder-screen">
            <svg class="placeholder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <polyline points="21 15 16 10 5 21" />
            </svg>
            <h2>Select a generated short to review and customize</h2>
            <p>Upload a source video to generate more shorts.</p>
        </div>
    </div>

    <div class="toast" id="toast-message">Metadata saved successfully!</div>

    <script>
        let clips = [];
        let activeClipId = null;

        async function fetchClips() {
            try {
                const response = await fetch('/api/clips');
                clips = await response.json();
                renderClipsList();
            } catch (err) {
                console.error("Error fetching clips:", err);
            }
        }

        function renderClipsList() {
            const listEl = document.getElementById('clips-list');
            listEl.innerHTML = '';
            
            if (clips.length === 0) {
                listEl.innerHTML = '<div style="color: var(--text-muted); font-size: 14px; text-align: center; padding: 20px;">No clips generated yet.</div>';
                return;
            }

            clips.forEach(clip => {
                const item = document.createElement('div');
                item.className = `clip-list-item ${clip.id === activeClipId ? 'active' : ''}`;
                item.onclick = () => selectClip(clip.id);

                const durationFormatted = Math.round(clip.duration) + 's';
                const scoreFormatted = 'Score: ' + clip.score.toFixed(1);
                
                let badgeClass = 'badge-pending';
                let statusText = clip.metadata_status;
                if (clip.publish_status === 'published') {
                    badgeClass = 'badge-published';
                    statusText = 'Published';
                } else if (clip.metadata_status === 'ready') {
                    badgeClass = 'badge-ready';
                    statusText = 'Ready';
                } else if (clip.metadata_status === 'approved') {
                    badgeClass = 'badge-approved';
                    statusText = 'Approved';
                }

                item.innerHTML = `
                    <div class="clip-item-title">${clip.title || 'Untitled Clip'}</div>
                    <div class="clip-item-meta">
                        <span>${durationFormatted} | ${scoreFormatted}</span>
                        <span class="badge ${badgeClass}">${statusText}</span>
                    </div>
                `;
                listEl.appendChild(item);
            });
        }

        function selectClip(clipId) {
            activeClipId = clipId;
            renderClipsList();

            const clip = clips.find(c => c.id === clipId);
            if (!clip) return;

            document.getElementById('placeholder-screen').style.display = 'none';
            document.getElementById('editor-workspace').style.display = 'grid';

            // Populate form
            document.getElementById('edit-header').innerText = 'Review Short: ' + (clip.title || 'Untitled');
            document.getElementById('clip-title').value = clip.title || '';
            document.getElementById('clip-desc').value = clip.description || '';
            document.getElementById('clip-tags').value = (clip.tags || []).join(', ');
            document.getElementById('clip-pinned').value = clip.pinned_comment || '';
            document.getElementById('clip-privacy').value = clip.privacy || 'public';
            document.getElementById('clip-category').value = clip.category || '22';
            document.getElementById('clip-kids').checked = !!clip.made_for_kids;

            // Update character counters
            document.getElementById('title-char-count').innerText = (clip.title || '').length;
            document.getElementById('pinned-char-count').innerText = (clip.pinned_comment || '').length;

            // Status Badge
            const statusBadge = document.getElementById('clip-status-badge');
            statusBadge.className = 'badge';
            if (clip.publish_status === 'published') {
                statusBadge.classList.add('badge-published');
                statusBadge.innerText = 'Published';
            } else {
                statusBadge.classList.add('badge-ready');
                statusBadge.innerText = clip.metadata_status.toUpperCase();
            }

            // Video player
            const videoPlayer = document.getElementById('preview-video');
            // Assuming the video is accessible locally or proxied
            // Serve directly from the backend base
            videoPlayer.src = `http://localhost:8000/api/clips/${clip.id}/download`;
            videoPlayer.load();

            // Preview Overlay
            updatePreviewTitle(clip.title || '');
            updatePreviewPinned(clip.pinned_comment || '');

            // Show Analytics if published
            const analyticsDash = document.getElementById('analytics-dashboard');
            if (clip.publish_status === 'published') {
                analyticsDash.style.display = 'flex';
                document.getElementById('score-val').innerText = (clip.analytics_view_score || 0).toFixed(1);
                document.getElementById('stats-views').innerText = clip.analytics_views || 0;
                document.getElementById('stats-likes').innerText = clip.analytics_likes || 0;
                document.getElementById('stats-comments').innerText = clip.analytics_comments || 0;
                document.getElementById('stats-engagement').innerText = ((clip.analytics_engagement_rate || 0) * 100).toFixed(1) + '%';
                document.getElementById('stats-opts').innerText = `${clip.optimization_attempts || 0} / 3 attempts`;
            } else {
                analyticsDash.style.display = 'none';
            }
        }

        function updatePreviewTitle(val) {
            document.getElementById('title-char-count').innerText = val.length;
            document.getElementById('preview-title-display').innerText = val || 'Shorts Title Preview';
        }

        function updatePreviewPinned(val) {
            document.getElementById('pinned-char-count').innerText = val.length;
            const previewBox = document.getElementById('preview-pinned-box');
            const previewDisplay = document.getElementById('preview-pinned-display');
            if (val) {
                previewBox.style.display = 'flex';
                previewDisplay.innerText = val;
            } else {
                previewBox.style.display = 'none';
            }
        }

        function updatePreviewDesc(val) {}
        function updatePreviewTags(val) {}

        async function saveMetadata() {
            if (!activeClipId) return;

            const tagsStr = document.getElementById('clip-tags').value;
            const tags = tagsStr.split(',').map(t => t.trim()).filter(t => t);

            const payload = {
                title: document.getElementById('clip-title').value,
                description: document.getElementById('clip-desc').value,
                tags: tags,
                pinned_comment: document.getElementById('clip-pinned').value,
                privacy: document.getElementById('clip-privacy').value,
                made_for_kids: document.getElementById('clip-kids').checked,
                category: document.getElementById('clip-category').value
            };

            try {
                const response = await fetch(`/api/clips/${activeClipId}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                const result = await response.json();
                showToast("Metadata saved successfully!");
                // Refresh list
                await fetchClips();
            } catch (err) {
                console.error("Error saving metadata:", err);
                showToast("Failed to save metadata", true);
            }
        }

        async function publishClip() {
            if (!activeClipId) return;
            
            // Save first
            await saveMetadata();

            showToast("Uploading to YouTube... Please wait.");
            
            try {
                const response = await fetch(`/api/clips/${activeClipId}/publish`, {
                    method: 'POST'
                });
                const result = await response.json();
                
                if (response.ok) {
                    showToast("Published to YouTube successfully!");
                    await fetchClips();
                    selectClip(activeClipId);
                } else {
                    showToast("Publishing failed: " + (result.detail || "Error"), true);
                }
            } catch (err) {
                console.error("Error publishing clip:", err);
                showToast("Failed to publish clip", true);
            }
        }

        function showToast(msg, isError = false) {
            const toast = document.getElementById('toast-message');
            toast.innerText = msg;
            toast.style.borderColor = isError ? 'var(--accent-red)' : 'var(--primary)';
            toast.style.display = 'block';
            setTimeout(() => {
                toast.style.display = 'none';
            }, 4000);
        }

        // Fetch clips on load
        fetchClips();
    </script>
</body>
</html>
"""
    return HTMLResponse(content=html_content)

if __name__ == "__main__":
    port = 8050
    print(f"Starting ClipForge Metadata Review Portal at http://localhost:{port}")
    # Open in browser automatically
    try:
        webbrowser.open(f"http://localhost:{port}")
    except Exception as e:
        print(f"Could not open browser: {e}")
    uvicorn.run(app, host="0.0.0.0", port=port)
