# Phase 3: Face-Aware Dynamic Caption Safe Zone & Active Speaker Engine

## 🎯 Goal
Integrate MediaPipe face bounding-box tracking metadata and active speaker lip-variance detection into the reframing and caption layout calculator—guaranteeing zero subtitle occlusion over speaker mouths/eyes, keeping text out of native social media UI regions, and automatically switching camera focus to whichever speaker is actively talking.

---

## 🛠️ Implementation Tasks

### 1. Active Speaker Lip-Sync Variance Detector
- **Target Files:** `backend/services/clip_cutter.py`, `backend/services/speaker_detector.py` (NEW)
- Track lip distance variance across consecutive MediaPipe FaceMesh landmarks:
  - Measures upper vs lower lip landmark distance variation $\Delta d_{lips}$ per frame.
  - Identifies which face bounding box is actively speaking during each word phrase chunk $[t_{start}, t_{end}]$.
  - Automatically pans the 9:16 crop window to focus on the active speaker.

### 2. Social Media Native UI Safe-Zone Boundary Engine
- **Target Files:** `backend/services/caption_positioner.py` (NEW)
- Define strict native platform UI occlusion boundaries on 9:16 vertical canvas (1080x1920):
  - **Top Exclusion Zone (0% - 14% height, Y: 0 - 268px):** Reserved for platform search bars, channel avatars, and sound titles.
  - **Bottom Exclusion Zone (82% - 100% height, Y: 1574 - 1920px):** Reserved for video titles, hashtags, sound waveforms, and action buttons.
  - **Right Exclusion Zone (85% - 100% width, X: 918 - 1080px):** Reserved for Like, Comment, Share, and Remix vertical icon stack.
  - **Allowed Vertical Range:** Y = 15% (288px) to Y = 80% (1536px).

### 3. Dynamic Collision-Free Position Calculator
- **Target Files:** `backend/services/caption_positioner.py`, `backend/services/overlay_engine.py`
- Build layout optimizer `calculate_optimal_caption_position(phrase_chunk, face_metadata)`:
  - Computes active speaker face bounding box region over that temporal window.
  - **Primary Placement Rule (Lower Safe Zone):** Attempt positioning at $Y = 72\%$ height. If $Y = 72\%$ collides with speaker mouth/chin (i.e. $Y_{caption\_top} < Y_{face\_bottom} + 0.05$), automatically shift caption DOWN to $Y = 78\%$.
  - **Secondary Placement Rule (Upper Safe Zone):** If active speaker is low in frame, dynamically shift caption UP to $Y = 22\%$.
  - **Temporal Smoothing Filter:** Apply Exponential Moving Average (EMA, $\alpha = 0.12$) to vertical $Y$-coordinates across consecutive phrase chunks to eliminate abrupt vertical jumps.

---

## 🧪 Verification & Acceptance Criteria

1. **Active Speaker Camera Switching:** Test on a podcast interview clip. Confirm crop window automatically pans to Speaker A when Speaker A talks, and switches to Speaker B when Speaker B replies.
2. **Occlusion Prevention Test:** Verify 100% of subtitle text stays outside active speaker face bounding boxes.
3. **Social UI Safe Zone Test:** Overlay clips onto YouTube Shorts, TikTok, and Instagram Reels player UI mockups. Verify zero text overlaps with platform icons.
