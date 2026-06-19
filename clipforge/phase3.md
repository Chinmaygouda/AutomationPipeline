# Phase 3: Automated Copyright Verification & Mitigation

## 🎯 Goal
Protect the user's YouTube channels from copyright strikes by implementing a "Private-First-Verification" workflow. Clips are uploaded as Private, checked automatically for YouTube Content ID claims, and programmatically promoted to Public only if they are clean.

---

## 🛠️ Implementation Tasks

### 1. Database Model Updates
- Add fields to the `clips` table in [models.py](file:///d:/automation%20video%20clips/clipforge/backend/models/models.py) or relevant database files:
  - `youtube_privacy_status`: String (`private`, `unlisted`, `public`)
  - `copyright_checked`: Boolean (Default `False`)
  - `copyright_status`: String (`clean`, `claimed`, `blocked`, `pending`)
  - `copyright_claim_details`: JSON text containing description of matching work/owner if claimed.

### 2. Private-First Upload Implementation
- Modify `upload_short` in [publisher.py](file:///d:/automation%20video%20clips/clipforge/backend/services/publisher.py):
  - Force `privacyStatus` to `"private"` (or `"unlisted"`) upon initial upload regardless of default settings, to prevent public exposure prior to verification.
  - Set database fields: `youtube_privacy_status = "private"`, `copyright_status = "pending"`.

### 3. Copyright Status Check Task (Celery)
- Add a new Celery task `verify_clip_copyright(clip_id, youtube_video_id)`:
  - Wait for **3 minutes** (to allow YouTube's Content ID processing to complete).
  - Call the YouTube Data API `videos().list(part="contentDetails,status", id=youtube_video_id).execute()`.
  - Extract:
    - `status.rejectionReason`
    - `contentDetails.contentRating` (checks for any content-restriction blocks)
    - Any active Content ID policy claims (if available in client response).
  - Update SQLite database:
    - If a claim or block is detected: set `copyright_status = "claimed"` (or `"blocked"`), save details. Keep video private.
    - If no claim/block is detected: set `copyright_status = "clean"`, `copyright_checked = True`.
- If clean, call `youtube.videos().update()` to update the video's `privacyStatus` to `"public"`. Update the DB record `youtube_privacy_status = "public"`.

### 4. Alert & Notification Integration
- If a video is flagged/claimed:
  - Send an alert webhook (Discord, Slack) or email notification using `backend/services/notifier.py` with details of the matching copyright material.
  - Expose a "Copyright Status" badge on the frontend dashboard next to the clip.

---

## 🚀 Deployment Status
- **Post-Phase Action**: **🚀 DEPLOY TARGET 2**.
- Deploy the updated database models, publishing services, and Celery task logic to active worker environments. This ensures immediate legal protection for all newly generated uploads.
