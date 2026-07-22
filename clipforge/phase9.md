# Phase 9: Real-Time Interactive Subtitle Canvas Editor UI

## 🎯 Goal
Build an interactive drag-and-drop React canvas subtitle editor in the frontend clip detail modal allowing users to visually reposition, recolor, edit line breaks, and fine-tune caption text in real time with an Undo/Redo history stack (`Ctrl+Z` / `Ctrl+Y`), keyboard shortcuts, and live 60fps preview before triggering sub-3-second fast compositing.

---

## 🛠️ Implementation Tasks

### 1. Interactive HTML5 / React Subtitle Canvas Component
- **Target Files:** `frontend/components/CaptionCanvasEditor.tsx` (NEW), `frontend/app/clips/page.tsx`
- Create an interactive canvas editor overlaying the video player:
  - Displays keyframe video frame in native 9:16 aspect ratio (1080x1920 preview scale).
  - Renders draggable bounding boxes around active subtitle word phrase chunks with visual snapping guidelines to safe UI margins.

### 2. State Undo/Redo Stack & Keyboard Shortcuts
- **Target File:** `frontend/components/CaptionCanvasEditor.tsx`
- Implement robust canvas edit state history:
  - **Undo/Redo Stack:** Maintains canvas edit stack for `Ctrl+Z` (Undo) and `Ctrl+Y` / `Cmd+Shift+Z` (Redo).
  - **Keyboard Shortcuts:**
    - `Spacebar`: Play/Pause video preview.
    - `Up/Down Arrow`: Nudge active subtitle Y-position by 2px.
    - `Delete / Backspace`: Hide caption for selected phrase.

### 3. Live Style & Word Inspector Controls
- **Target File:** `frontend/components/CaptionCanvasEditor.tsx`
- Add live inspector panel controls:
  - **Font Size Slider:** Adjust text size from 24px to 72px with instant canvas re-render.
  - **Active Highlight Palette:** Interactive color picker for active word fills, inactive word fills, stroke borders, and drop shadows.
  - **Phrase Line-Break Editor:** Click on any word in the phrase timeline to split or merge subtitle chunks.

### 4. Immediate Fast-Pass Restyle Integration
- **Target Files:** `frontend/lib/api.ts`, `backend/api/routes/clips.py`
- Send custom overlay parameters (X/Y coordinates, font size, custom color fills) to `POST /api/clips/{id}/restyle`.
- Leverages the Phase 2 Decoupled Overlay Compositing engine to render the final MP4 video in **<2.5 seconds**.

---

## 🧪 Verification & Acceptance Criteria

1. **Undo/Redo Test:** Perform Y-drag, change color to red, hit `Ctrl+Z`. Confirm editor instantly reverts to previous state cleanly.
2. **Keyboard Shortcut Test:** Press `Up Arrow` key. Verify selected subtitle box nudges up by 2px with visual feedback.
3. **End-to-End Restyle Test:** Perform custom tweak and hit "Apply Restyle". Confirm video completes fast composite pass in under 2.5 seconds.
