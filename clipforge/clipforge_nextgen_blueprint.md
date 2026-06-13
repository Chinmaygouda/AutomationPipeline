# ClipForge NextGen: System Architecture & Implementation Blueprint

This document specifies the complete, end-to-end design blueprint for migrating ClipForge from a slow, static, local-only prototype into a hybrid cloud-local automation engine with computer-vision-based reframing.

---

## 1. System Overview

ClipForge NextGen shifts high-latency workloads (transcription, scoring) to cloud APIs, uses lightweight computer vision models to dynamically track the active subject, and runs media processing locally using advanced FFmpeg filters.

```
+--------------------+
|   React Frontend   |
+---------+----------+
          | (REST APIs)
          v
+---------+----------+      +--------------------+
|  FastAPI Backend   | +--->| SQLite Database    |
+---------+----------+      +--------------------+
          | (Celery Jobs)
          v
+---------+----------+      +--------------------+      +--------------------+
|  Celery Workers    | +--->| Cloud APIs (Groq)  | ---> | Fast Transcription |
+---------+----------+      +--------------------+      +--------------------+
          |                 | Cloud APIs (OR)    | ---> | Viral Scoring (LLM)|
          |                 +--------------------+      +--------------------+
          | (Local CPU)
          v
+---------+----------+      +--------------------+
| Computer Vision    | ---> | Subject Tracking   |
+---------+----------+      +--------------------+
          | (Dynamic Coord Stream)
          v
+---------+----------+      +--------------------+
|    FFmpeg Engine   | ---> | Crop, Scale & ASS  |
+--------------------+      +--------------------+
```

---

## 2. Component Specifications

### 2.1 Ingestion & Pre-Flight Check (Local)
1. **Audio Validation:** Run `ffprobe` to verify the presence of an audio stream.
   ```bash
   ffprobe -v error -select_streams a -show_entries stream=codec_name -of default=noprint_wrappers=1:nokey=1 input.mp4
   ```
   If silent or no audio stream exists, fail the job immediately.
2. **Visual Telemetry:** Extract video dimensions (width, height, FPS, and duration) to calculate frame boundaries.

### 2.2 Accelerated Cloud Transcription (Groq / Deepgram)
*   **Engine:** Send audio extraction from the video directly to Groq's Whisper API (`whisper-large-v3`).
*   **Workflow:**
    1. Extract a lightweight audio track (mono, 16kHz MP3) using FFmpeg:
       ```bash
       ffmpeg -i input.mp4 -vn -acodec libmp3lame -ac 1 -ar 16000 output.mp3
       ```
    2. Dispatch audio file to Groq `v1/audio/transcriptions` endpoint.
    3. Return word-level timestamp array matching the format:
       ```json
       {
         "segments": [
           {
             "text": "Hello world",
             "start": 0.0,
             "end": 1.5,
             "words": [
               {"word": "Hello", "start": 0.0, "end": 0.8},
               {"word": "world", "start": 0.8, "end": 1.5}
             ]
           }
         ]
       }
       ```

### 2.3 Viral Moments Scoring (OpenRouter / Nvidia NIMs)
*   **Engine:** OpenRouter API utilizing highly reasoning-dense models (`deepseek/deepseek-r1` or `qwen/qwen-2.5-72b-instruct`).
*   **Input Data:** Word-level transcripts with timings.
*   **Prompt Protocol:**
    ```text
    Analyze this video transcript. Identify up to {CLIPS_PER_VIDEO} segments that:
    1. Have a strong hook in the first 3 seconds.
    2. Maintain high retention (dialogue pacing).
    3. Form a cohesive standalone narrative.

    Output STRICT JSON matching this schema:
    {
      "clips": [
        {
          "title": "Title of the clip",
          "start": 12.5,
          "end": 45.2,
          "hook_text": "First phrase spoken",
          "reasoning": "Why this segment will perform well",
          "score": 9.5
        }
      ]
    }
    ```

### 2.4 Smart Subject-Tracking Reframer (Computer Vision)
Instead of a static center-crop, this module uses a lightweight, CPU-efficient OpenCV or MediaPipe model to generate dynamic cropping coordinates.

#### Core Math & Algorithm:
1. **Frame Sampling:** Process the video at 5-10 FPS (sampling every Nth frame to preserve CPU cycles).
2. **Subject Localization:**
   * Run a Face Detection Cascade or YOLOv8-pose model to identify the primary subject's bounding box center $X_{raw}$.
   * If multiple subjects are present, lock onto the subject closest to the center of the frame, or the one whose speech coordinates correspond to the active dialogue interval.
   * If no subject is detected in a frame, default $X_{raw}$ to the video's absolute horizontal center: $W / 2$.
3. **Temporal Smoothing (Kalman Filter / Exponential Moving Average):**
   To avoid rapid, dizzying camera cuts, calculate the smoothed horizontal center $X_{smooth}$ using a rolling window:
   $$X_{smooth}(t) = \alpha \cdot X_{raw}(t) + (1 - \alpha) \cdot X_{smooth}(t - 1)$$
   *Where $\alpha \approx 0.15$ to simulate a slow, natural pan-and-scan camera sweep.*
4. **Boundary Clamp:**
   Ensure the crop box remains within the bounds of the original video:
   $$\text{Crop Width } (W_{crop}) = H \times (9 / 16)$$
   $$X_{min} = W_{crop} / 2$$
   $$X_{max} = W - (W_{crop} / 2)$$
   $$X_{final}(t) = \min(\max(X_{smooth}(t), X_{min}), X_{max})$$

### 2.5 Media Compilation & Captioning (Local FFmpeg)
1. **Dynamic Crop Execution:** Translate $X_{final}(t)$ into an FFmpeg expression using the `crop` filter. Write coordinates to a temporary script or use the `sendcmd` filter to update the crop coordinate `x` dynamically during video execution.
2. **ASS Caption Generator:**
   * Generate stylized Advanced SubStation Alpha (`.ass`) files containing gradient fills, shadow outlines, and pop-in animations.
   * Burn subtitles directly into the video stream to ensure precise word-level synchronization.

---

## 3. Weekly Implementation Roadmap

### Week 1: Fast Hybrid Pipeline & API Refactoring
*   **Goal:** Replace Celery's local Whisper/Ollama execution blocks with Cloud APIs.
*   **Tasks:**
    *   Integrate Groq Transcription Service (handling audio extraction, payload packaging, and rate-limiting).
    *   Integrate OpenRouter/Nvidia API client wrapper with structured JSON output enforcement.
    *   Add validation check for silent videos (`volumedetect`).
*   **Deliverable:** A pipeline that processes a 10-minute video, transcribes, and extracts clips within 45 seconds.

### Week 2: Dynamic Subject Tracking Engine (Computer Vision)
*   **Goal:** Write and test the dynamic tracking module.
*   **Tasks:**
    *   Implement Python-based OpenCV face and person-tracking model.
    *   Write the smoothing mathematical filter (Kalman/EMA) to prevent camera jitter.
    *   Implement coordinate data generator that exports tracking files per clip.
*   **Deliverable:** A CLI script that inputs a video and spits out a synchronized coordinate mapping file.

### Week 3: Reframing Integration & FFmpeg Execution
*   **Goal:** Connect the coordinate mapping file to the local FFmpeg cutter.
*   **Tasks:**
    *   Upgrade `clip_cutter.py` to parse tracking coordinate files.
    *   Write dynamic crop filter pipeline (`-vf zoompan` or frame-by-frame crop compilation).
    *   Generate and burn customized dynamic ASS subtitles (animations on active words).
*   **Deliverable:** Fully functional vertical portrait clips containing automated pan-and-scan following the speaker.

### Week 4: UI/UX Updates & Publishing OAuth
*   **Goal:** Integrate the NextGen pipeline into the frontend and finalize publishing.
*   **Tasks:**
    *   Expose the job failure status and detail cards on the frontend.
    *   Improve the interactive preview player to show tracking bounds.
    *   Complete OAuth YouTube upload validation tests.
*   **Deliverable:** Fully integrated web application running the NextGen automated pipeline.

---

## 4. Advanced Face Tracking Milestones

### Milestone 1: Core Tracking Upgrade (Active)
* **Goal**: Replace legacy Haar Cascades with MediaPipe Face Detection and introduce a Kalman Filter for smooth prediction-based tracking.
* **Tasks**:
  * Integrate `mediapipe` into the Python execution environment.
  * Implement a fast MediaPipe Face detector in `backend/services/clip_cutter.py`.
  * Write a NumPy-based Kalman Filter (constant-velocity model) to predict and smooth out X/Y tracking coordinates, replacing raw Exponential Moving Average (EMA).
* **Deliverable**: High-accuracy face detection running on CPU with gimbal-smooth coordinate transitions.

### Milestone 2: Bounding Box & Fallbacks
* **Goal**: Minimize tracking failures by using person-detection fallbacks and frame interpolation.
* **Tasks**:
  * Add a Person/Body detection layer (using MediaPipe Pose or MobileNet SSD).
  * Design a priority sequence: Face Detection $\rightarrow$ Body/Person Detection $\rightarrow$ Center Crop.
  * Interpolate tracking coordinates between sampled frames (5 FPS sampling) to reduce CPU detection overhead.
* **Deliverable**: Zero "camera snaps" when a subject turns around or is briefly occluded.

### Milestone 3: Dynamic Zoom & Audio-Visual Speaker Detection
* **Goal**: Add cinematic zoom matching and active speaker focus for group settings.
* **Tasks**:
  * Read face bounding-box dimensions to calculate dynamic crop scales (zoom in for far away, zoom out for close-ups), smoothed via a low-pass filter.
  * Integrate lip-landmark tracking via MediaPipe Face Mesh to determine the active speaker and dynamically transition the camera focus.
* **Deliverable**: Splitscreen/multi-person videos that naturally zoom and auto-pan to follow the speaking character.
