# ClipForge Engineering Defect & Capability Register

**Document Type:** Authoritative Defect & Architectural Gap Register  
**Governing Standard:** `MASTER_ENGINEERING_RULEBOOK.md` & `ANTIGRAVITY_CLIPFORGE_FREEZE_RULES.md`  
**Repository Root:** `d:\automation video clips\clipforge`  
**Active Phase:** Phase 0.1 (Baseline Reconciliation & Tracking)  
**Last Updated:** 2026-10-13  
**Status Policy:** Every defect ID is stable, evidence-backed, and mapped to exact code locations, runtime tests, and proposed isolated remediation phases.

---

## 1. Summary Matrix

| Defect / Item ID | Category | Title | Affected Subsystem | Severity | Status | Target Remediation Phase |
|---|---|---|---|---|---|---|
| `CF-DEF-001` | Bug | Storage Cleanup Missing Globally on Backend | `clips.py`, `cleanup_storage.py` | High | `RESOLVED IN PHASE 1.3` | Phase 1.3 |
| `CF-DEF-002` | Bug | Cross-Origin Relative URL Bug in `RetentionHeatmap` | `RetentionHeatmap.tsx` | High | `RESOLVED IN PHASE 2.1` | Phase 2.1 |
| `CF-DEF-003` | UI Gap | Publishing Queue Cancel & Retry Actions Missing | `publish/page.tsx` | Medium | `RESOLVED IN PHASE 3.1` | Phase 3.1 |
| `CF-DEF-005` | UI Gap | Per-Video Analytics & Optimization Subsystem Disconnected | `analytics.py`, `analytics/page.tsx` | Medium | `RESOLVED & VERIFIED IN PHASE 4.1` | Phase 4.1 |
| `CF-DEF-007` | Doc Discrepancy | Documentation Migration Head Stale | `LOGIC_FREEZE_LEDGER.md` | Low | `RESOLVED IN PHASE 0.1` | Phase 0.1 |
| `CF-DEF-008` | Bug | Cross-Channel Batch Selection Loss & Indiscriminate Dequeue | `automation/page.tsx` | High | `RESOLVED IN PHASE 1.1` | Phase 1.1 |
| `CF-DEF-009` | Bug | Unscoped Synthetic Fixture Interception in Downloader/Transcriber | `downloader.py`, `transcriber.py` | Medium | `RESOLVED IN PHASE 1.2.1` | Phase 1.2.1 |
| `CF-DEF-010` | Bug | Decision Cancellation Terminal State Guard in Celery Beat Sweep | `orchestration.py` | Low | `RESOLVED IN PHASE 1.2.1` | Phase 1.2.1 (Incidental) |
| `CF-DEF-011` | Bug | Unscoped Synthetic SFX Fallback Generation in Production | `sfx_planner.py` | High | `RESOLVED IN PHASE 2.1.1A.1` | Phase 2.1.1A.1 |
| `CF-DEF-012` | Bug | Unsafe GET Side-Effects and Event-Loop Blocking in SFX Plan Retrieval | `clips.py`, `virality_predictor.py` | Medium | `RESOLVED IN PHASE 2.1.1B` | Phase 2.1.1B |
| `REQ-GAP-001` | Architecture | Settings Backend Persistence Architecture | `settings.py`, `settings/page.tsx` | Medium | `RESOLVED & VERIFIED IN PHASE 5.1` | Phase 5.1 (C-09) |
| `CAP-001` | Capability | Multi-Language Auto-Dubbing Prototype | `dubbing.py`, `dubbing_tasks.py` | None | `DEFERRED CAPABILITY` | Phase 6.1 (Optional) |

---

## 2. Detailed Defect & Gap Specifications

### `CF-DEF-001` — Storage Cleanup Missing Globally on Backend
- **Category:** Functional Code Defect (Missing Backend Handlers)
- **Code Locations:**
  - Caller: `frontend/app/clips/page.tsx:253,266` via `previewCleanup()` and `executeCleanup()`
  - Client Definition: `frontend/lib/api.ts:129-130`
    * `export const previewCleanup = () => request<any>('/api/clips/cleanup/preview');`
    * `export const executeCleanup = () => request<any>('/api/clips/cleanup/execute', { method: 'POST' });`
  - Backend Module: `backend/api/routes/clips.py`
- **Expected Behavior:** `GET /api/clips/cleanup/preview` returns removable clips count and reclaimable bytes. `POST /api/clips/cleanup/execute` executes storage cleanup and returns deleted count.
- **Actual Observed Behavior:** Neither route exists in `clips.py` or anywhere in FastAPI.
- **Runtime Verification Evidence:**
  1. Python reflection searching all 106 registered routes for `'cleanup'` returned `[]`.
  2. Direct HTTP probe to `http://localhost:8000/api/clips/cleanup/preview` returned:
     `HTTP 404: {"detail":"Not Found"}`
  3. Direct HTTP probe to `http://localhost:8000/api/clips/cleanup/execute` returned:
     `HTTP 404: {"detail":"Not Found"}`
- **User Impact:** Clicking "Preview Cleanup" or "Execute Cleanup" on the Clips page throws browser alert error.
- **Severity:** High (Broken user-facing button causing runtime HTTP 404).
- **Dependencies:** L3 (Storage Service), L9 (API Routes), L10 (Clips UI).
- **Proposed Isolated Remediation:** In Phase 1.1, implement `GET /api/clips/cleanup/preview` and `POST /api/clips/cleanup/execute` in `backend/api/routes/clips.py` wrapping `backend.cleanup_storage.preview()` and `cleanup()`.

---

### `CF-DEF-002` — Cross-Origin Relative URL Bug in `RetentionHeatmap.tsx`
- **Category:** Functional Code Defect (URL Resolution / Port Mismatch)
- **Status:** **RESOLVED & VERIFIED IN PHASE 2.1**
- **Code Location:** `frontend/components/RetentionHeatmap.tsx`
- **Expected Behavior:** Component requests target the backend API server (`http://localhost:8000`) using typed methods in `@/lib/api`.
- **Actual Observed Behavior:** Previously used raw relative URLs without `API_BASE`. Because Next.js runs on port 3000 and has no API rewrites in `next.config.ts`, browser issued HTTP requests to `http://localhost:3000/api/clips/...`, returning 404 HTML from Next.js.
- **Remediation:** Replaced relative fetch calls in `RetentionHeatmap.tsx` with typed client methods `getClipRetention` and `applyAutofix` from `frontend/lib/api.ts`.
- **Runtime Verification Evidence:** Verified via `phase_2_1_browser_verification.test.mjs` and Playwright browser execution without relative 404 URL errors.
- **Severity:** High (Resolved).
- **Dependencies:** L7 (Analysis Endpoints), L9 (FastAPI), L10 (Retention Heatmap Widget).

---

### `CF-DEF-003` — Publishing Queue Cancel & Retry Actions Missing in UI
- **Category:** User Interface Gap (Missing Interactive Triggers)
- **Status:** **RESOLVED & VERIFIED IN PHASE 3.1 (C-05)**
- **Code Locations:**
  - Backend Endpoints: `GET /api/publish/queue`, `POST /api/publish/clips/{clip_id}/cancel`, `POST /api/publish/clips/{clip_id}/retry` (`backend/api/routes/publish.py`)
  - Client Helpers: `frontend/lib/api.ts` (`getPublishQueue`, `retryPublish`, `cancelPublish`)
  - UI Page: `frontend/app/publish/page.tsx`
- **Expected Behavior:** Queued, scheduled, failed, and in-flight publishing items displayed in `/publish` queue drawer render interactive Cancel, Retry, and Force Retry buttons allowing users to govern the publishing lifecycle.
- **Root Cause & Remediation:**
  1. `GET /api/publish/queue` previously selected only `publish_status.in_(["queued", "published"])`, masking failed, cancelling, and manual review items; expanded query to all active/historic publishing statuses and enriched with stage, progress, attempt, error, and timestamp metadata.
  2. `POST /api/publish/clips/{clip_id}/cancel` enhanced with immediate Celery revocation for pending/failed jobs and cooperative `cancelling` for active uploads.
  3. `POST /api/publish/clips/{clip_id}/retry` enhanced with progress reset, Celery dispatch, conflict guards (409 if running, 400 if published), and explicit `force=True` gating for `manual_review` clips.
  4. `frontend/app/publish/page.tsx` updated with responsive Cancel (`btn-cancel-publish-{id}`), Retry (`btn-retry-publish-{id}`), Force Retry (`btn-force-retry-{id}`), and Refresh (`btn-refresh-queue`) buttons, per-item loading spinners, expandable error boxes, and 4-second auto-polling.
- **Runtime Verification Evidence:** Verified with 18/18 passing tests in `backend/tests/test_c05_publish_queue_actions.py` and 71/71 system-wide regression tests. Clean TypeScript check and Next.js build.
- **Severity:** Medium (Resolved).
- **Dependencies:** L8 (Publishing), L9 (API Contracts), L10 (Publishing UI).

---

### `CF-DEF-004` — Clip AI Enhancement Routes Unwired to UI
- **Category:** User Interface Gap (Unwired Subsystems)
- **Status:** **RESOLVED & VERIFIED IN PHASE 2.1**
- **Code Locations:**
  - Backend Endpoints in `backend/api/routes/clips.py`:
    * `GET /api/clips/{clip_id}/broll-plan`, `POST /api/clips/{clip_id}/broll-apply`
    * `GET /api/clips/{clip_id}/sfx-plan`, `POST /api/clips/{clip_id}/sfx-apply`
    * `GET /api/clips/{clip_id}/hook`, `POST /api/clips/{clip_id}/hook/plan`, `POST /api/clips/{clip_id}/hook/apply`
  - UI Page: `frontend/app/clips/page.tsx`
  - API Client: `frontend/lib/api.ts`
- **Expected Behavior:** In the Clip Preview modal, users can preview and apply AI B-roll, SFX, and Hook plans with interactive controls.
- **Root Cause & Remediation:**
  1. Frontend client helpers (`getBrollPlan`, `applyBrollPlan`, `getSfxPlan`, `applySfxPlan`, `getHookPlan`, `generateHookPlan`, `applyHookPlan`) and TypeScript models were missing in `frontend/lib/api.ts`; added in full.
  2. `PreviewModal` in `frontend/app/clips/page.tsx` lacked AI creative enhancement controls; implemented glassmorphic AI Creative Enhancements suite with 3 tabs (Hooks, B-Roll, SFX), live plan previews, and task dispatch triggers.
  3. Fixed backend defect in `backend/tasks/clip_tasks.py` importing `ArtifactManager` from non-existent `storage.manager`.
  4. Fixed `analyze_hook_opportunities_task` in `backend/tasks/hook_tasks.py` to persist `ClipHookPlan` in database.
  5. Fixed `SFXPlanner` in `backend/services/sfx_planner.py` to support mock synthesis fallback when database asset tables are empty and corrected `ArtifactType.AUDIO_SFX`.
- **Runtime Verification Evidence:**
  - Acceptance suite: `backend/tests/test_phase_2_1_clip_ai_enhancements.py` (15/15 passed in 5.68s).
  - Full regression suite: 59/59 passed across all suites in 14.30s.
  - TypeScript compilation: `npx tsc --noEmit` clean (0 errors).
  - Next.js production build: `npm run build` clean (exit code 0).
  - Real browser Playwright verification: `frontend/test/phase_2_1_browser_verification.test.mjs` passed with 4 screenshots (`01_preview_modal_ai_enhancements_hook.png`, `02_preview_modal_ai_enhancements_broll.png`, `03_preview_modal_ai_enhancements_sfx.png`, `04_preview_modal_ai_enhancement_applied.png`).
- **Severity:** Medium (Resolved).
- **Dependencies:** L6 (Video Processing), L7 (Clip Analysis), L9 (FastAPI), L10 (Clips UI).

---

### `CF-DEF-005` — Per-Video Analytics & Optimization Subsystem Disconnected
- **Category:** User Interface Gap (Unwired Endpoints)
- **Status:** **RESOLVED & VERIFIED IN PHASE 4.1 (C-07)**
- **Code Locations:**
  - Backend Endpoints in `backend/api/routes/analytics.py`:
    * `GET /api/analytics/{video_id}`
    * `GET /api/analytics/active`
    * `POST /api/analytics/track/{video_id}`
    * `POST /api/analytics/cancel/{task_id}`
    * `POST /api/analytics/optimize/{video_id}`
    * `PATCH /api/analytics/optimize/{video_id}/flag`
    * `GET /api/analytics/optimize/{video_id}/log`
    * `GET /api/analytics/seo/{video_id}`
  - UI Page: `frontend/app/analytics/page.tsx`
  - API Client: `frontend/lib/api.ts`
  - Service Module: `backend/new_files/performance_tracker.py`
- **Expected Behavior:** Analytics dashboard allows selecting a video to view SEO recommendations, view optimization logs, start/cancel active tracking tasks, and toggle auto-optimization.
- **Root Cause & Remediation:**
  1. Fixed missing `timedelta` import in `backend/new_files/performance_tracker.py` that crashed tracking task creation.
  2. Enriched `list_active_trackers()` with full database queue attributes (`clip_id`, `youtube_video_id`, `uploaded_at`, `next_check_at`, `optimization_attempts`, `last_score`, `status`).
  3. Protected FastAPI event loop against sync blocking I/O using `await asyncio.to_thread(...)` in `start_tracker`, `cancel_tracker`, and `list_active`.
  4. Added dual-direction cross-lookup in `get_seo_analysis`, `get_analytics`, and `get_optimization_log` to seamlessly resolve queries whether addressed with parent `Video.id` or child `Clip.id`.
  5. Implemented `_parse_list()` to normalize hashtag/tag strings, JSON strings, or string arrays into clean string lists for interactive hashtag/keyword chips.
  6. Added 7 typed client methods and 7 TypeScript models to `frontend/lib/api.ts`.
  7. Built comprehensive per-video drilldown on `frontend/app/analytics/page.tsx` with target clip dropdown, VSI score badges, trend arrows, views/likes/comments stats, SEO intelligence chips, auto-optimization logs, and active tracker lifecycle controls.
- **Runtime Verification Evidence:**
  - Focused test suite: `backend/tests/test_c07_video_analytics.py` (16/16 passed in 40.53s).
  - Full system regression: 104/104 passed in 171.99s.
  - TypeScript compilation: `npx tsc --noEmit` clean (0 errors).
  - Next.js production build: `npm run build` clean (11/11 static pages prerendered).
- **Severity:** Medium (Resolved).
- **Dependencies:** L7 (Analysis), L8 (Publishing), L9 (API Contracts), L10 (Analytics UI).

---

### `REQ-GAP-001` — Settings Persistence Architecture
- **Category:** Architecture / Backend Persistence & Dynamic Configuration
- **Code Locations:** `backend/api/routes/settings.py`, `frontend/app/settings/page.tsx`, `frontend/lib/api.ts`, `backend/core/config.py`, `backend/main.py`
- **Delivered Remediation in Phase 5.1 (C-09):**
  1. Created dedicated `backend/api/routes/settings.py` with `GET /api/settings` and `PUT /api/settings`.
  2. Implemented sensitive credential masking: `YOUTUBE_CLIENT_SECRET_SET` flag and `YOUTUBE_CLIENT_SECRET_MASKED` ("••••••••") prevent leaking plaintext secrets in API responses.
  3. Implemented safe partial update: submitting placeholder mask does not overwrite genuine secrets.
  4. Implemented strict parameter validation (allowed Whisper models, clip limit bounds [1, 20], channel check interval bounds [5, 1440], reframe modes).
  5. Implemented durable persistence to `data/settings.json` (protected by `.gitignore`) and immediate dynamic in-memory synchronization of `backend.core.config.settings`.
  6. Connected `init_dynamic_settings()` to backend startup in `backend/main.py`.
  7. Updated `frontend/app/settings/page.tsx` with live backend synchronization, graceful offline `localStorage` fallback, and deterministic testids.
- **Verification Evidence:**
  - `backend/tests/test_c09_settings_persistence.py`: 15/15 passed in 3.57s.
  - Combined differential regression: 134/134 passed across 9 suites in 48.75s.
  - Frontend static build: `npx tsc --noEmit` clean (0 errors), `npm run build` clean (all 11 static routes prerendered).
- **Status:** **RESOLVED & VERIFIED IN PHASE 5.1 (C-09)**.

---

### `CF-DEF-007` — Documentation Migration Head Stale
- **Category:** Documentation Discrepancy
- **Locations:** `docs/engineering/LOGIC_FREEZE_LEDGER.md:6`, `LOGIC_DEPENDENCY_MAP.md:6`
- **Current Code / Evidence:**
  - `python -m alembic current` -> `c3d4e5f6a7b8 (head)`
  - Older documentation claimed `a1b2c3d4e5f6` or `f3b4c5d6e7f8`
- **Status:** `RESOLVED IN PHASE 0.1` (Reconciled across all ledgers, maps, and status docs).

---

### `CF-DEF-008` — Cross-Channel Batch Selection Loss & Indiscriminate Dequeue
- **Category:** Functional Code Defect (Batch Selection & Outcome Reconciliation)
- **Code Locations:** `frontend/app/automation/page.tsx:645-730`
- **Initial Defect:**
  1. The sticky batch action bar routed all selected videos across channels into a single target channel ID (`targetChannelId = Object.values(selectedVideos)[0]?.channelId || selectedChannelId`), conflating channel identities.
  2. Batch submission cleared `setSelectedVideos({})` unconditionally on HTTP response, even if backend returned individual items as `rejected` or `failed`.
  3. Network transport exceptions were treated as complete failure, losing tracking of uncertain outcomes.
- **Remediation Delivered in Phase 1.1:**
  1. Separated Behavior A (global sticky bar groups strictly by `v.channelId`, never cross-contaminates channel payloads or reassigns channel identities) and Behavior B (explicit channel-scoped batch dispatch).
  2. Implemented item-level outcome reconciliation (`reconcileBatchOutcomes`): only confirmed `queued` and `already_processing` items are removed from selection; `rejected`, `failed`, and `unresolved` items remain selected in `selectedVideos`.
  3. Network error uncertainty safely preserves selection for retry and relies on verified server duplicate detection.
- **Verification Evidence:**
  - `frontend/test/automation_batch_selection.test.mjs` (8/8 unit/integration tests passed in 897ms).
  - `backend/tests/test_automation_repairs.py` (7/7 pytest tests passed in 4.50s).
  - `npx tsc --noEmit` clean (0 errors), Next.js production build clean (11/11 prerendered).
- **Status:** `RESOLVED IN PHASE 1.1`.

---

### `CAP-001` — Multi-Language Auto-Dubbing Prototype (Deferred Capability)
- **Category:** Optional Architectural Capability (Explicitly Not a Defect)
- **Code Locations:** `backend/api/routes/dubbing.py`, `backend/tasks/dubbing_tasks.py`
- **Current State:** Backend routes `/api/dubbing/{clip_id}` exist. Zero frontend callers.
- **Project Governance Invariant:** Optional dubbing is outside implementation scope and deferred until explicitly authorized.
- **Status:** `DEFERRED CAPABILITY`.

---

### `CF-DEF-009` — Unscoped Synthetic Fixture Interception in Downloader & Transcriber
- **Category:** Functional Code Defect (Unsafe Test Fixture Interception)
- **Code Locations:**
  - `backend/services/downloader.py:30, 71`
  - `backend/services/transcriber.py:117`
- **Initial Defect Description:**
  - Synthetic fixture interception added during Phase 1.2 triggers on broad substring checks (`"synth_"`, `"mock_"`, `"test_fixture"`, `"synthetic"`).
  - The check is **not** gated to test mode (`is_test=True` on Channel/Job or `settings.PUBLISH_MODE == "test"`).
  - If a production user submits a real YouTube video with `"synthetic"` in the URL, title, or path (e.g. synthetic biology, synthetic diamonds), the system intercepts the request, copies the 20s test fixture instead of downloading the video, and returns a synthetic transcript.
- **Severity:** Medium (Potential false-positive interception of real production videos containing common keywords).
- **Remediation Delivered in Phase 1.2.1:**
  1. Updated `get_video_info` and `download_video` in `downloader.py` and `transcribe_video` in `transcriber.py` to accept backwards-compatible `is_test: bool = False`.
  2. Removed generic `"synthetic"` and `"mock_"` substring matching from URLs.
  3. Gated fixture substitution strictly behind `is_test is True` AND specific fixture target identifier (`synth_*` or `synthetic_test_fixture.mp4`).
  4. Resolved trusted test authorization in `download_task` and `transcription_task` (`video_tasks.py`) strictly from database `Job.is_test` and `Channel.is_test` records, failing closed (`is_test = False`) when absent or unverified.
  5. Kept fixture selection completely separated from `PUBLISH_MODE`.
- **Verification Evidence:**
  - `backend/tests/test_phase_1_2_1_synthetic_isolation.py` (5/5 passed: Tests A through E).
  - Existing regression suites: 33/33 passed across failure handling, automation batching, monitoring lifecycle, and queue repair.
  - Live Celery worker end-to-end orchestration verified (`test_orchestration.py`, 1/1 passed).
  - Audit Report: `docs/engineering/audits/PHASE_1_2_1_SYNTHETIC_FIXTURE_ISOLATION.md`.
- **Status:** `RESOLVED IN PHASE 1.2.1`.

---

### `CF-DEF-010` — Decision Cancellation Terminal State Guard in Celery Beat Sweep
- **Category:** Functional Code Defect (State Machine Guard Flaw in Video Decision Lifecycle)
- **Code Location:** `backend/tasks/orchestration.py:270-282`
- **Initial Defect Description:**
  - In `resolve_video_decision_sync`, terminal state protection was gated by `if decision.status in (RESOLVED_DEFAULTS, RESOLVED_CUSTOM, CANCELLED) and decision.job_id:`.
  - When a user explicitly cancelled an awaiting decision via `action="cancel"`, `decision.status` became `cancelled`, but `decision.job_id` remained `None` because cancellation occurs before a Celery job is created.
  - When a periodic Celery Beat sweep (`sweep_pending_decisions_task`) or stale countdown task ran `resolve_video_decision_sync(action="sweep")` on the cancelled decision, it bypassed the terminal guard because `decision.job_id` was `None`. It fell through to the ineligible status branch, returning `{"skipped": "ineligible_status"}` and omitting `"already_resolved": True`.
- **Reproducible Failure Evidence:**
  - Running pre-existing test `backend/tests/test_automatic_channel_monitoring_and_decision_lifecycle.py::test_user_cancellation_remains_cancelled` failed at line 461:
    `assert res_sweep["already_resolved"] is True` -> `KeyError: 'already_resolved'`.
- **Scope Distinction from CF-DEF-009:**
  - `CF-DEF-009` is strictly confined to downloader/transcriber synthetic fixture isolation (Domain L1 / L6 / L7).
  - `CF-DEF-010` is a state machine guard issue in `resolve_video_decision_sync` (Domain L2 / L5). It does NOT affect fixture selection or media downloading.
- **Remediation Delivered in Phase 1.2.1:**
  - Updated terminal state protection in `orchestration.py` lines 270-282 to recognize `CANCELLED` as a terminal state regardless of whether `job_id` exists:
    `if ((decision.status in (RESOLVED_DEFAULTS, RESOLVED_CUSTOM) and decision.job_id) or decision.status == CANCELLED): return {"already_resolved": True}`.
- **Verification Evidence:**
  - `test_automatic_channel_monitoring_and_decision_lifecycle.py` passed 15/15 tests cleanly (including `test_user_cancellation_remains_cancelled`).
- **Status:** `RESOLVED IN PHASE 1.2.1 (INCIDENTAL REGRESSION FIX)`.

---

### `CF-DEF-011` — Unscoped Synthetic SFX Fallback Generation in Production
- **Category:** Functional Code Defect (Unscoped Synthetic Fixture Generation in Production Path)
- **Status:** **RESOLVED & VERIFIED IN PHASE 2.1.1A.1**
- **Code Location:** `backend/services/sfx_planner.py`
- **Initial Defect Description:**
  - In `SFXPlanner.generate_plan()`, when no eligible SFX assets were found in the `sfx_assets` database table, fallback generation via `_mock_generate_asset()` was executed unconditionally without verifying whether the clip was an explicit test fixture or a real production video.
  - If a production environment lacked pre-seeded sound effect assets, plan requests for real user clips generated synthetic 440Hz/880Hz/220Hz sine wave audio tones via FFmpeg, registered synthetic `SFXAsset` records in production database tables, and mixed placeholder audio into real user videos.
- **Remediation Delivered in Phase 2.1.1A & Phase 2.1.1A.1:**
  1. **Strict Trusted Test-Context Authorization (Phase 2.1.1A.1):**
     - Completely removed identifier prefix matching (`test_sfx_`, `test_fixture_`, `p21_test_`, `test_p21_`, etc.) from `_is_trusted_test_clip()`. No string prefix, filename, or run-identity substring can independently authorize test fallback.
     - Resolved test context strictly through verified, authoritative database relationships: `Job.is_test` (via `clip.video_id` or `clip.run_identity`) and `Channel.is_test` (via `video.channel_id` or `job.channel_id`).
     - Conflict & Ambiguity Guard: If both `Job` and `Channel` records exist with conflicting test flags (`bool(job.is_test) != bool(channel.is_test)`), logs a warning and fails closed (`False`).
     - Missing Context Guard: If neither `Job` nor `Channel` exists, fails closed (`False`).
     - Untrusted Caller Override Guard: Caller-supplied `is_test=False` fails closed immediately (`False`). Caller-supplied `is_test=True` is verified against database context; if authoritative database state does not confirm test context, it fails closed (`False`). No untrusted API parameter can turn a production clip into a test fixture.
  2. **Synthetic Mock Filtering (Phase 2.1.1A):**
     - Implemented `_is_synthetic_mock_asset(asset)` to identify autogenerated placeholder tone assets.
     - Filtered eligible assets in `generate_plan()` so production clips strictly exclude synthetic mock assets, preventing previously synthesized test tones from being selected for real clips.
  3. **Gated Fallback Tone Synthesis (Phase 2.1.1A):**
     - Test context: generates synthetic placeholder sine wave tones via `_mock_generate_asset()` as documented.
     - Production context: logs a warning, skips synthesis/persistence, and returns a safe empty plan (`SFXPlan(clip_id=clip_id, placements=[])`).
  4. **Subprocess & Persistence Hardening (Phase 2.1.1A):**
     - Hardened `_mock_generate_asset()` to assert FFmpeg exit code and validate artifact registration before committing to the database, preventing orphaned artifact records on failure.
- **Verification Evidence (Distinguished Across Tiers):**
  - **Tier 1 (Focused Regression Tests):** `backend/tests/test_phase_2_1_1a_sfx_production_isolation.py`: 14/14 passed in 5.40s covering:
    1. Verified test job permits synthetic fallback when library is empty.
    2. Verified test channel permits fallback only where contract treats it as authoritative.
    3. Production clip with normal UUID and `Job.is_test=False` is denied fallback.
    4. Production clip with test prefixes (`test_sfx_`, `test_fixture_`, `p21_test_`, `test_p21_`) denied fallback when DB context identifies it as production.
    5. Missing clip fails closed (`False`).
    6. Missing job and channel context fails closed (`False`).
    7. Conflicting job and channel flags (`True-False` and `False-True`) fail closed (`False`).
    8. Untrusted parameter `explicit_is_test=True` cannot override production clip (`Job.is_test=False`).
    9. Explicit `is_test=False` fails closed even if DB says test.
    10. Normal planning with real assets ignores synthetic filter.
    11. Production clip filters out previously synthesized mock assets.
    12. Repeated plan requests reuse existing synthetic assets without duplicate creation.
    13. Subprocess FFmpeg failure cleanly aborts without orphaned records.
  - **Tier 2 (Combined System Regression Suite):** 73/73 passed across 7 test suites in 31.63s (`test_phase_2_1_1a_sfx_production_isolation.py` [14], `test_phase_2_1_clip_ai_enhancements.py` [15], `test_phase_1_3_storage_cleanup.py` [20], `test_phase_1_2_1_synthetic_isolation.py` [5], `test_phase_1_2_execution_and_failure_handling.py` [5], `test_automation_repairs.py` [7], `test_youtube_channels_management.py` [7]).
  - **Tier 3 (Static Code Verification):** TypeScript `npx tsc --noEmit` clean (0 errors).
  - **Tier 4 (In-Process Task / Service Execution):** Fully verified in-process via `AsyncSession` and `SFXPlanner` service invocations in pytest test harness.
  - **Tier 5 (Live Docker Celery Worker):** **UNVERIFIED.** The Docker container `clipforge_worker` was not restarted and did not execute tasks in Phase 2.1.1A.1; live worker execution remains unverified pending container restart.
- **Severity:** High (Resolved).
- **Dependencies:** L7 (Audio/SFX Services), L9 (API Routes).

---

### `CF-DEF-012` — Unsafe GET Side-Effects and Event-Loop Blocking in SFX Plan Retrieval
- **Category:** Functional Code Defect (HTTP Semantics Violation & Async Event-Loop Blocking)
- **Status:** **RESOLVED & VERIFIED IN PHASE 2.1.1B**
- **Code Locations:**
  - `backend/api/routes/clips.py:1240-1305` (`get_clip_sfx_plan`, `generate_clip_sfx_plan`)
  - `backend/services/virality_predictor.py:32-75` (`ViralityPredictor.analyze_clip`)
  - `frontend/lib/api.ts:250` (`generateSfxPlan`)
  - `frontend/components/RetentionHeatmap.tsx:100-115` (`applySfx`)
  - `frontend/app/clips/page.tsx:280-310` (`PreviewModal`, `handleLoadSfxPlan`)
- **Expected Behavior:**
  1. `GET /api/clips/{clip_id}/sfx-plan` is strictly read-only and idempotent. Returns an existing persisted `ClipSFXPlan` or HTTP 404 Not Found without creating or mutating database records, synthesizing placeholder assets, or running media analysis.
  2. `POST /api/clips/{clip_id}/sfx-plan` explicitly generates, persists, and returns the SFX plan. Validates clip existence, executes retention risk analysis if missing, synthesizes tones strictly under verified test context, commits `ClipSFXPlan`, and returns plan JSON.
  3. Heavy synchronous media analysis (`ViralityPredictor.analyze_clip`), which invokes multiple `ffprobe` subprocesses, is offloaded off FastAPI's async event loop via `asyncio.to_thread` to prevent thread starvation and event loop blocking.
- **Actual Observed Behavior Prior to Remediation:**
  1. Every `GET /api/clips/{clip_id}/sfx-plan` request for a clip without an existing plan triggered database mutations: it ran `ViralityPredictor` and committed a `ClipRetention` record, and `SFXPlanner.generate_plan` persisted a `ClipSFXPlan` record on every GET call.
  2. `ViralityPredictor.analyze_clip` ran synchronous `ffprobe` subprocesses directly on FastAPI's main async event loop, blocking all concurrent HTTP requests.
  3. Frontend lacked an explicit `generateSfxPlan` client method and used GET indiscriminately.
- **Remediation Delivered (Phase 2.1.1B):**
  1. **Strictly Read-Only GET Endpoint:** Refactored `GET /api/clips/{clip_id}/sfx-plan` in `backend/api/routes/clips.py` to query only `select(ClipSFXPlan).where(ClipSFXPlan.clip_id == clip_id)`. Returns 404 (`{"detail": "SFX plan not found. Explicitly generate plan first."}`) if no plan exists or if clip does not exist. Performs zero DB writes, zero task dispatches, and zero media analysis.
  2. **Explicit POST Generation Endpoint:** Added `POST /api/clips/{clip_id}/sfx-plan` in `backend/api/routes/clips.py`. Verifies clip existence, reuses existing `ClipRetention` or requires rendered video file on disk, executes `ViralityPredictor.analyze_clip` via `await asyncio.to_thread(...)`, runs `SFXPlanner.generate_plan()` under Phase 2.1.1A.1 test context authorization, persists `ClipSFXPlan`, and returns plan JSON.
  3. **Event-Loop Offloading:** Updated both `POST /{clip_id}/sfx-plan` and `GET /{clip_id}/retention` to run `ViralityPredictor.analyze_clip` inside `await asyncio.to_thread(...)`. Database operations (`db.commit()`, `db.refresh()`) remain strictly on the async event loop without passing `AsyncSession` across threads.
  4. **Pydantic V2 Serialization & Helper Methods:** Added `@property def overall_score(self) -> float:` to `RetentionAnalysis` and `analyze_clip()` method to `ViralityPredictor`. Updated deprecated `.dict()` calls to `.model_dump()`.
  5. **Frontend API & Component Integration:** Exported `generateSfxPlan` in `frontend/lib/api.ts`. In `PreviewModal` (`frontend/app/clips/page.tsx`), prefetch existing plan on mount via read-only GET; trigger explicit POST generation on clicking "Load / Re-generate Plan" (`data-testid="btn-load-sfx"`). Updated `RetentionHeatmap.tsx` to retrieve existing plan or generate if missing before applying.
- **Verification Evidence (Distinguished Across Tiers):**
  - **Tier 1 (Focused Regression Tests):** `backend/tests/test_phase_2_1_1b_sfx_get_cleanup.py`: 9/9 passed in 5.84s:
    1. Repeated GET returns existing plan without DB mutations.
    2. GET with no existing plan does not mutate DB or create records (returns 404).
    3. GET does not invoke `ViralityPredictor` or `ffprobe`.
    4. Explicit POST generates and persists expected plan.
    5. Repeated and concurrent POST generations are consistent and idempotent.
    6. Missing clip and missing media files handled gracefully with 404 / 400.
    7. Test context isolation preserved on generation (production context returns empty placements without mock tones).
    8. Event-loop offloading executes `ViralityPredictor` on worker thread.
    9. Media analysis failure propagates cleanly without orphaned state.
  - **Tier 2 (Combined System Regression Suite):** 63/63 passed across 5 test suites in 20.56s (`test_phase_2_1_clip_ai_enhancements.py` [15], `test_phase_2_1_1a_sfx_production_isolation.py` [14], `test_phase_2_1_1b_sfx_get_cleanup.py` [9], `test_phase_1_2_1_synthetic_isolation.py` [5], `test_phase_1_3_storage_cleanup.py` [20]).
  - **Tier 3 (Static Code Verification & Build):**
    * TypeScript `npx tsc --noEmit` clean (0 errors).
    * Next.js production build (`npm run build`) clean (11/11 static pages generated).
    * Node test runner unit tests (`npm test`): 18/18 passed in 94ms.
  - **Tier 4 (In-Process Task / Service Execution):** Fully verified in-process via `AsyncSession` and `SFXPlanner` service invocations in pytest test harness.
  - **Tier 5 (Live Docker Celery Worker):** **UNVERIFIED.** Live worker container restart deferred; live worker execution remains unverified pending container reload.
- **Severity:** Medium (Resolved).
- **Dependencies:** L7 (Audio/SFX Services, Retention Prediction), L9 (API Routes), L10 (Clips UI & Retention Heatmap).



