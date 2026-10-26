# ClipForge Monitoring Page — Forensic Audit, Historical Backfill, Auto-Monitoring, Auto-Publishing, and Safe Implementation Specification

**Document type:** Primary implementation and verification prompt for Antigravity or another coding agent  
**Project:** ClipForge  
**Primary surface:** Monitoring / Automation page (`/automation` unless the current repository proves otherwise)  
**Related surfaces:** Channel management, Clips Library, publishing queue, YouTube channel connection, settings, dashboard/job history  
**Mode:** Inspect the real implementation first; preserve working behavior; make only justified additive changes; independently verify each phase.

---

## 0. Binding Instruction

You are being asked to investigate and improve ClipForge's existing **channel-monitoring workflow**. This is not permission to replace it with manual uploads, build a parallel monitoring system, rewrite unrelated pages, or assume that features work because a UI control exists.

Your first responsibility is to establish from the current repository and runtime **how Monitoring actually works today**. Then compare that reality with the intended behavior in this document. If the intended behavior already exists and has sufficient evidence, preserve it. If a requirement is missing or broken, propose and implement the smallest safe correction after the required review gate.

The intended user experience is:

1. The user adds or selects a source YouTube channel in Monitoring.
2. The user chooses the initial historical-video backfill strategy (if a backfill is wanted).
3. The user enables **Auto Monitor** and **Auto Publish** for that channel.
4. Existing, eligible historical videos can be processed in a deliberately selected, bounded batch; future uploads are then continuously discovered and handled automatically.
5. Generated Shorts use the channel's configured options, are validated, and receive the correct metadata and thumbnail associations.
6. Eligible clips are sent through the existing publishing queue to the verified destination channel.
7. Test publications must be set to **Private** and independently verified as private.
8. The app records source video → processing job → generated clip → publication job → YouTube video ID relationships so every result can be reconciled.

**Monitoring is the initiator and coordinator of the automatic workflow.** Upload Studio and manual per-clip publishing are not acceptable substitutes for the channel-monitoring use case. The Publish page may still be used to inspect queue results, but a monitoring test must be initiated from the Monitoring page and must follow its native channel configuration and automation path.

Do not claim that every requirement is already supported. Inspect, prove, and report.

---

## 1. Project Context and Safety Constraints

### 1.1 Known project context — verify against the current repository

The project is known as ClipForge. Its previously reported stack includes a React/TypeScript frontend, a Python/FastAPI backend, PostgreSQL, Redis, and Celery background tasks. A previously reported frontend route for Monitoring/Automation was `/automation`, with a likely primary page at `frontend/app/automation/page.tsx` and child components such as:

- `ChannelCard.tsx`
- `DecisionCountdownTimer.tsx`
- `PendingDecisionsList.tsx`
- `DecisionHistoryTable.tsx`
- `CreateChannelModal.tsx`
- `ChannelSettingsModal.tsx`

Previous reports mentioned channel APIs resembling `/api/channels/`, `/api/channels/{channel_id}/sync`, `/api/channels/decisions/pending`, and decision approve/reject/customize/history routes. These names are investigative starting points only. **Verify all actual file paths, route decorators, methods, schemas, task names, and runtime registrations before relying on them.**

Do not assume the current branch, current commit, database schema, route paths, container names, component inventory, or service state match any older report.

### 1.2 Permanent constraints

- Preserve the current PostgreSQL, Redis, Celery, API, frontend, and artifact-storage architecture unless a specific verified defect requires a minimal change.
- Do not use destructive Git actions such as `git reset --hard`, `git clean`, broad restore operations, or commands that discard existing working-tree changes.
- Before editing, capture `git status --short`, branch, and commit. Preserve all pre-existing tracked and untracked files.
- Do not run destructive database tests, reset schemas, drop tables, or apply unapproved migrations to the operational database.
- Do not overwrite or delete source videos or the only copy of generated media during tests.
- Do not restart the live stack unnecessarily.
- Do not create duplicate channel, video, job, clip, or publication records to make an audit appear complete.
- Do not reintroduce captions/subtitles, SRT/ASS generation or burn-in, automatic caption rendering, or Ollama. Internal transcription remains allowed for semantic analysis, scoring, and metadata.
- Watermark functionality remains deferred unless separately approved.
- A test publication must not be public. For the specific acceptance sequence in Section 20, the visibility is **Private** and must be verified against the actual YouTube result.
- Never log, print, commit, or reveal OAuth tokens, API keys, refresh tokens, cookies, or other secrets.

### 1.3 Rights and authorization gate

A public YouTube URL does not, by itself, establish permission to download, transform, or republish that creator's content. Before a live media-processing and publication test using a source channel that may belong to a third party, verify that the user has the necessary ownership, rights, or permission to reuse the selected content. If that authorization is not established, restrict work to lawful read-only metadata discovery or an authorized test source, and ask for the missing authorization before downloading/rendering for redistribution or publishing.

Do not bypass platform restrictions or use an unauthorized acquisition method. The user's intent to test ClipForge does not override rights, OAuth, quota, account, or platform controls.

### 1.4 External side effects must be controlled

During the initial audit, do not enable automation, queue a live upload, publish, delete, or modify the user's data. Phase 0 is read-only. After the analysis is presented, make changes only under the approved implementation plan. Actual private publication tests described in Section 20 require verified authorization and the explicit go-ahead in the interactive run sequence. Do not publish batches merely because a prompt file mentions them; follow the stated confirmation gates.

---

## 2. Product Intent and Terms

Use these terms consistently throughout the implementation and report.

### 2.1 Source channel
The monitored YouTube channel from which source videos are discovered.

### 2.2 Destination channel
The connected YouTube channel where generated Shorts are published. For the acceptance sequence later in this document, the intended destination name is **ClipSee** (spelled C-L-I-P-S-E-E), but the actual destination must be resolved from the connected-channel inventory and confirmed by canonical YouTube channel ID. A display name alone is insufficient.

### 2.3 Auto Monitor
A channel-scoped setting that enables recurring discovery/synchronization of eligible videos according to the application's configured polling cadence or schedule. It must be persisted, reflected in the UI, consumed by the backend scheduler/worker, and survive refresh/restart as designed.

### 2.4 Auto Publish
A channel-scoped setting that allows eligible, validated generated clips to progress through the existing automatic publishing workflow without requiring the user to manually upload the source through Upload Studio or manually press Publish on every generated clip. It remains subject to authorization, clip readiness, publication policy, destination connection, quota, configured privacy, deduplication, and scheduler controls.

### 2.5 Initial historical backfill
An explicitly bounded one-time operation that selects eligible videos already present on the source channel before the ongoing monitor's new-upload checkpoint. It must not be confused with the ongoing future-video monitor.

### 2.6 Future monitoring checkpoint
The durable point from which the recurring monitor watches for previously unseen source videos after the initial backfill has been scheduled or reconciled. It must avoid gaps and duplicate work. A checkpoint should be based on stable identifiers and/or timestamps/cursors supported by the actual discovery API, not merely on the current list position.

### 2.7 AI Highlights
A mode that selects suitable excerpts rather than guaranteeing complete coverage of every second of the source video.

### 2.8 Equal Split
A mode that divides the source timeline into consecutive, non-overlapping segments according to a configured target duration. If source duration is `D` and target segment length is `L`, the normal planned segment count is `ceil(D/L)`, with the last segment potentially shorter. A configured AI highlight count must not silently truncate Equal Split coverage.

### 2.9 Eligible video
A discovered source video that is accessible, authorized for the intended use, within configured limits, not excluded by the current policy, and not already completed in a way that would cause duplicate processing or publication.

### 2.10 Idempotency
Repeating a sync, retry, or scheduling operation must not create duplicate channel records, source-video records, generated clip records, or successful YouTube publications. Existing completed work should be reused or reconciled wherever possible.

---

## 3. Phase 0 — Read-Only Forensic Audit

**No implementation edits in this phase.** First determine the actual current behavior.

### 3.1 Capture environment baseline

Collect and record:

- Current Git branch and commit.
- `git status --short` output.
- Existing modified/untracked files that must be preserved.
- Frontend route list and app structure.
- Backend route inventory and router registration.
- Celery task registration and scheduler/beat configuration.
- Monitoring-related settings and persisted channel configuration.
- Relevant container/service health, if a runtime is already available.
- Current test names and prior logs, if present.

Do not treat a healthy container as proof that monitoring behavior is correct.

### 3.2 Trace the Monitoring UI

Find every visible control on the Monitoring/Automation page and each relevant child modal/component. Build a component inventory that includes at least:

- Page shell, heading, refresh and empty states.
- Monitored-channel list/cards.
- Add/Create Channel button and modal.
- Channel URL/handle input and validation.
- Save, cancel, close and keyboard dismissal behavior.
- Auto Monitor toggle/switch.
- Auto Publish toggle/switch.
- Channel Sync Now action.
- Destination channel selector and its default.
- Processing mode selection if present.
- Clip count/target-duration controls if present.
- Layout selection and thumbnail previews if present.
- Enhancement options, if exposed per channel.
- Pending decisions/approval workflow, if present.
- Approve, reject, customize, expire and countdown actions, if present.
- Decision history and filtering.
- Delete/remove/disconnect actions, if present.
- Per-channel settings drawer/modal.
- Loading, saving, error, offline, empty and success states.
- Mobile/responsive navigation and keyboard accessibility.

For every control, record its actual label, component file, callback, state source, API method/path, request schema, backend handler, persistence effect, task side effect, return state, and user-visible feedback. Do not report a control as functional merely because it renders or has an `onClick` handler.

### 3.3 Trace the real backend chain

Follow the implementation through:

1. Frontend state and API client.
2. FastAPI request route and schema.
3. Validation and channel identity resolution.
4. Database reads/writes.
5. Sync/discovery service.
6. Scheduler or Celery beat trigger.
7. Celery task dispatch and worker execution.
8. Source video records and discovery status.
9. Processing-job creation and configuration propagation.
10. Clip-generation pipeline and artifact registration.
11. Publication eligibility and metadata preparation.
12. Publishing queue and destination resolution.
13. YouTube upload provider/API operation.
14. Result reconciliation and persistent publication status.
15. Frontend polling/WebSocket/refresh and visible status.

For each transition, identify the precise record or identifier that links the next stage. A log line saying “queued” is not proof that a later stage completed.

### 3.4 Inspect existing polling and job controls

Verify actual behavior of Auto Monitor, Sync Now, Auto Publish, and any pending decision/approval settings. Establish which of these is authoritative and which are only UI representations. Check whether:

- Auto Monitor is stored in a channel model or configuration record.
- Auto Publish is stored independently or derived from global settings.
- The worker actually reads the saved flags before processing/publishing.
- The periodic scheduler queries enabled channels.
- The sync action only discovers videos or also processes them.
- The publishing task is invoked by the monitoring workflow or only by a manual page action.
- New videos are distinguished from historical videos.
- The current system supports historical backfill or only new uploads.
- Approval countdowns can block auto-publishing.
- A no-change sync can be distinguished from a failed sync.
- Task retries and repeated syncs are idempotent.
- The system has a durable checkpoint for future monitoring.

### 3.5 Audit current channel-backfill capabilities

Determine how the current implementation lists a channel's videos, how pagination is handled, whether results are sorted by newest or view count, and whether it has a stable view-count field. Verify how many historical videos can be fetched and whether the existing API/worker has resource limits.

Report the distinction between:

- “latest” (by publication/creation timestamp or API-defined chronology),
- “most viewed” (by authoritative view count available from the source API), and
- “new since checkpoint” (future monitoring).

These are three separate selection modes. Do not approximate most-viewed by latest, and do not approximate latest by a list page that happens to be cached.

### 3.6 Phase 0 deliverable

Provide an evidence table with:

- Requirement/control ID.
- Actual current implementation.
- Relevant files and exact symbols.
- Registered endpoint/task.
- Persistence/data model.
- Evidence collected.
- Current status: Confirmed working / Partially working / Confirmed defect / Not implemented / Unverified.
- Risk and smallest safe next step.

Do not start implementing until this baseline is complete and the proposed plan is available for review.

---

## 4. Desired Monitoring Page Information Architecture

Add to the existing Monitoring interface. Do not replace the existing page or remove current capabilities.

### 4.1 Channel overview card

Each monitored channel card should make the following clear where information exists:

- Channel thumbnail/avatar.
- Channel title and canonical handle/URL.
- Stable channel ID available in details/diagnostics.
- Monitoring state (Enabled / Paused / Error / Syncing).
- Auto Monitor toggle.
- Auto Publish toggle.
- Destination channel name and, in details, channel ID.
- Last successful synchronization time.
- Last discovery result and any error.
- Last processed source video, when available.
- Counts for discovered, eligible, processing, ready, queued, published, failed, and skipped videos where accurately supported.
- Current backfill progress, if a historical batch is running.
- Actions for channel settings, Sync Now, backfill and view status.

Do not fabricate counts or show a successful state based solely on a stale cache. Distinguish zero results from unavailable information and failed requests.

### 4.2 Monitoring configuration

Auto Monitor and Auto Publish must be clearly separated because they have different responsibilities:

- **Auto Monitor:** discover new eligible source videos on the configured cadence.
- **Auto Publish:** allow eligible, validated generated clips to pass automatically through the native publication workflow.

A saved UI toggle must correspond to a durable, backend-consumed setting. If a save fails, revert the optimistic UI state or clearly show the unsaved/error state. Do not leave the control showing ON when the backend persisted OFF.

Auto Publish must be channel-scoped and destination-aware. It must never silently select a different destination channel when the saved destination is missing or ambiguous.

### 4.3 Historical backfill panel

Introduce a clearly labeled, optional section such as **Process existing videos**. It must explain that this handles selected historical videos once, while Auto Monitor continues watching future uploads.

Offer two mutually exclusive choices:

**A. Latest videos**

- User selects a count `N` (examples: 1, 3, 5, 10, plus a validated custom count within a justified safe limit).
- The system selects the `N` newest eligible source videos according to the authoritative source publication timestamp, excluding already completed work by default.
- Display what will be selected before the user starts the operation.
- Define processing order explicitly. Prefer chronological order from older selected item to newer selected item if this allows the batch to finish at the latest known video; otherwise explain the order shown in the UI.
- If fewer than `N` eligible videos exist, explain the actual count and ask for confirmation when the discrepancy materially changes the request.

**B. Most viewed videos**

- User selects a count `N` using the same validated count mechanism.
- The system selects the `N` most-viewed eligible source videos according to authoritative view-count data available from the supported source API.
- Show title, thumbnail, view count and publication date for the candidate list where these data are available.
- Exclude already completed/published source videos by default to avoid duplicate work; provide accurate counts for excluded items.
- Do not describe “popular” results as exact if view-count data is missing, delayed or incomplete. In that case, explain the limitation and avoid silently using upload recency as a substitute.

The choices must clearly state that they are historical backfill; the ongoing monitor for unseen future videos is a separate setting.

### 4.4 Preview and confirmation before backfill

Before starting a backfill, show a confirmation summary:

- Source channel title and ID.
- Selection method (Latest or Most viewed).
- Requested count and actual eligible count.
- Selected video titles, thumbnails, dates and view counts when applicable.
- Target processing mode and segment-duration setting.
- Expected clip-count estimate, with a clear note that AI Highlights counts are estimates.
- Layout and enhancement defaults.
- Destination channel name/ID.
- Visibility, including **Private** for the acceptance test.
- Publishing cadence and relevant limits.
- Videos excluded because they are already completed, unavailable or unauthorized.

The user must be able to cancel without creating processing or publishing tasks. Starting the backfill must create one durable batch/request record or use the existing equivalent, so refresh/retry does not start a duplicate batch.

### 4.5 Separate one-time backfill from ongoing monitoring

The initial backfill must not reset, replace, or disable the ongoing future-monitoring checkpoint.

A selected historical batch should have its own durable record, including strategy, requested count, selected video IDs, start time, outcome and progress. Future monitoring should continue to look for unseen videos beyond the checkpoint, without reprocessing the backfill videos or repeatedly selecting the same historical items.

If the current architecture has no distinct backfill and ongoing-monitoring concepts, propose a minimal additive model/state design after inspection. Reuse existing job/batch/task models wherever possible. Do not add a new table or migration without showing why current records cannot represent the lifecycle safely.

---

## 5. Selection Semantics for Historical Videos

### 5.1 Latest N eligible source videos

The selection must be computed from the complete authorized inventory in scope, not just the first result page. Pagination must be followed until the selected count can be resolved confidently or a documented API/limit boundary is reached.

For latest-N mode:

1. Collect eligible source video IDs and authoritative published timestamps.
2. Deduplicate by canonical source video ID.
3. Exclude videos already completed for the same processing configuration and destination, unless the user deliberately requests a reprocess/re-publish operation.
4. Sort using the documented timestamp semantics.
5. Select the newest `N` eligible remaining videos.
6. Save the exact selected IDs in the backfill batch before dispatching work.
7. Display the list and count for confirmation.
8. Process only those IDs for that batch.

Do not select “the first N returned by an API” unless the API contract guarantees the desired ordering and the code validates the order.

### 5.2 Most-viewed N eligible source videos

For popular mode:

1. Gather eligible source IDs and the actual available view count.
2. Follow pagination or use a supported data source that truly provides the required ranking.
3. Deduplicate by source ID.
4. Exclude completed/published content by default.
5. Sort descending by view count, with a deterministic tie-breaker such as publication timestamp and video ID.
6. Select the top `N` remaining eligible videos.
7. Persist the selected set before dispatching tasks.
8. Display the view count and selection reasons when supported.

If the API exposes no sufficiently complete or reliable view-count data, mark this selection mode unavailable or incomplete. Do not synthesize view counts or present a recency-ranked list as the most-viewed videos.

### 5.3 Re-run and duplicate safety

A duplicate source video may already have a processed clip but no successful publication, or a successful publication but failed metadata reconciliation. Do not handle these cases with a single simplistic boolean.

Distinguish:

- Never processed.
- Processing in progress.
- Processed with valid clips.
- Partially processed.
- Queued for publication.
- Publishing in progress.
- Published successfully.
- Publication failed with a known retryable outcome.
- Publication result uncertain.
- Explicitly skipped by the user.

The default should avoid repeated processing and duplicate live publication, while leaving a clear, deliberate reprocess option for authorized cases. If the previous publication result is uncertain, reconcile it before attempting another upload.

---

## 6. Expected Native Auto-Monitor Behavior

When Auto Monitor is enabled for a valid channel, the application should:

1. Query the channel on the established cadence.
2. Resume safely from its durable checkpoint.
3. Discover eligible previously unseen source videos.
4. Handle pagination and API rate limits.
5. Deduplicate source IDs.
6. Apply existing eligibility and authorization policies.
7. Persist discovery state before scheduling work.
8. Schedule processing only for eligible videos that require processing.
9. Update a last-sync timestamp and useful counts after success.
10. Record a durable error state after failure and allow safe retry.
11. Avoid marking a channel synchronized if only part of its inventory was processed and the system has not recorded that partial state.
12. Continue future monitoring while an independent historical batch is processed, subject to safe worker capacity and consistent checkpoint behavior.

Verify the actual scheduling engine rather than assuming a UI toggle automatically schedules a task. Check whether Celery beat, a channel polling task, a database query, or another service is responsible for recurring sync.

If Auto Monitor is disabled, no new periodic monitoring tasks should be scheduled for that channel unless the current product explicitly defines a final in-flight sync as allowed. Existing completed clip and publication records must not be deleted by toggling the setting.

---

## 7. Expected Native Auto-Publish Behavior

When Auto Publish is enabled, an eligible generated clip should proceed through the existing publication flow without requiring the user to open Upload Studio or manually press a per-clip Publish button.

The pipeline must verify:

1. The source channel's automation setting is ON.
2. The configured destination exists and is connected.
3. The clip is ready and its artifact is valid.
4. The clip is not already successfully published to the same destination under the same operation identity.
5. Required metadata is valid.
6. The selected privacy setting is persisted.
7. The queue/scheduler accepts the publication item.
8. The publication worker uploads to the correct destination channel.
9. The external result is reconciled into the database.
10. The UI shows the real state and YouTube ID when available.

Auto Publish does not mean “ignore all safeguards.” It means the configured automation makes the ordinary decisions and performs allowed actions without repeated manual intervention. The system must still honor authorization, eligibility, privacy, platform limits, destination integrity, and deduplication.

### 7.1 Private visibility for the acceptance run

For the specific acceptance sequence in Section 20, every test upload must use `privacyStatus=private` or the exact supported equivalent. Verify the actual returned YouTube status when the API permits. Do not assume that a local UI setting proves the video is private.

Do not change the global privacy setting for unrelated channels. Use a narrowly scoped channel/batch override if the existing model supports it; otherwise explain the safest compatible way to perform the private test.

### 7.2 Publication cadence

The acceptance sequence requires a minimum interval of two full minutes after one upload completes successfully before the next upload starts. The interval should be enforced in a durable scheduler/queue rather than a frontend sleep only.

Store timestamps for the relevant start and completion events. Handle restarts and retries without accidentally violating the interval or duplicating a publication.

---

## 8. Processing Configuration Must Be Real and Consistent

Inspect current channel defaults and the exact configuration passed from Monitoring to processing. Do not invent parameter names.

### 8.1 Generation mode

- AI Highlights: returns selected excerpts; does not guarantee full source coverage.
- Equal Split: plans consecutive intervals covering the complete source duration.

For Equal Split with source duration `D` and target duration `L`, the planned segment count is normally `ceil(D/L)`. The last segment may be shorter. No `Clips per Video` limit must silently cap full-coverage segments unless a verified safety limit explicitly applies and is disclosed.

### 8.2 Layout

Reuse the existing canonical layout identifiers and visual thumbnail selector. The default preference is Blur where appropriate, but preserve a saved per-channel setting and select an alternative only when necessary and supported. Ensure the submitted ID is the same ID understood by the backend renderer.

### 8.3 Enhancements

Only expose/use enhancements that are implemented and accepted by the current pipeline. Failed providers, empty SFX plans, missing B-roll and failed rendering must not be reported as successes.

### 8.4 Captions and subtitles

Captions/subtitles remain permanently removed. Do not add caption-generation controls or subtitle burn-in. Internal transcription remains permitted for analysis and metadata generation. Explicit hook-title graphics are not a caption pipeline.

---

## 9. State Model and Progress Visibility

The Monitoring page should provide a truthful view of channel and backfill status using the current model where possible.

### 9.1 Channel-level states

Examples include:

- Disabled.
- Monitoring enabled.
- Syncing.
- Partially synchronized.
- Last sync failed.
- Auto-publish enabled.
- Destination unavailable.
- Paused by user.

The exact enum set must be based on the actual project. Do not create inconsistent parallel states if an existing state machine already expresses them.

### 9.2 Video-level states

Represent actual discovered video lifecycle, such as:

- Discovered.
- Eligibility pending.
- Skipped/ineligible.
- Queued for processing.
- Processing.
- Partially processed.
- Clips ready.
- Queued for publication.
- Publishing.
- Published.
- Failed.
- Retry scheduled.

These are semantic examples. Map them to the project's real state names and avoid state values that cannot be persisted or understood by existing consumers.

### 9.3 Batch-level states

Historical backfill should expose a meaningful batch state, e.g. preparing selection, awaiting confirmation, queued, processing, publishing, completed, partially completed, failed, or cancelled, as supported by the architecture.

Display progress from durable task/record data rather than assuming that the count of submitted tasks equals successful outputs.

### 9.4 UI refresh and error semantics

Verify polling/WebSocket state propagation, stale-state recovery, empty states, error visibility and retry behavior. Ensure the UI cannot show Auto Monitor or Auto Publish as saved ON when the backend rejected the change.

---

## 10. Data Model, Persistence, and API Contract Requirements

Before suggesting schema changes, inspect existing models and determine whether they can already represent:

- Source channel identity.
- Monitoring enabled state.
- Auto-publish enabled state.
- Destination channel ID.
- Processing defaults.
- Discovery checkpoint/cursor.
- Source video identity and metadata.
- Backfill batch identity/strategy/selected IDs.
- Processing and generated clip relationships.
- Publication idempotency and outcome.

Do not create duplicate columns, models or endpoint families if an existing contract already supports the requirement.

If a minimal schema change is truly needed, document:

1. The exact missing representation.
2. Why current models cannot express it safely.
3. Migration design and rollback approach.
4. Effects on existing data.
5. How the migration is tested against a disposable database.
6. Any compatibility changes needed in API responses/frontend types.

Do not apply destructive schema changes to the operational database during tests.

### API contract verification

For every affected operation, trace actual frontend request → actual registered route and HTTP method → request schema → handler → service/task → DB/artifact side effect → response → UI state. Verify both success and failure behavior.

Do not infer an endpoint from a name in documentation. Use the actual router registration and API client. Distinguish routes that merely exist from routes tested end-to-end.

---

## 11. Queue, Retry, Rate Limit, and Concurrency Rules

- Use the established task queue and scheduler.
- Process bounded batches and bounded concurrency.
- Avoid repeatedly querying the full channel on every frontend render.
- Respect external API rate limits and retry guidance.
- Use backoff for retryable errors and avoid retry loops for invalid credentials, permissions, or nonretryable errors.
- Do not discard completed clips or their artifacts when another video fails.
- Do not reprocess completed source IDs unnecessarily.
- Do not mark the entire batch failed because one independent video fails if the architecture supports partial completion.
- Do not mark the entire batch completed while eligible source IDs remain unaccounted for.
- Persist enough task identity and status for safe recovery after service restarts.
- Ensure an in-flight upload is reconciled before retrying if the outcome is uncertain.
- Enforce the two-minute interval during the acceptance run using a durable queue/scheduler mechanism.

If the current product imposes a legitimate batch or duration limit, surface the limit and record the uncovered remainder. Never silently claim that the full historical inventory was processed.

---

## 12. Source and Destination Identity Verification

The source and destination must be separate, explicit entities.

For source identity, use the canonical YouTube channel ID and preserve the supplied handle/URL as display/reference metadata.

For destination identity, resolve the authenticated channel profile from the connected account and verify its canonical channel ID. Do not choose a destination merely because its title resembles “ClipSee.”

In the acceptance report, record both source and destination identities without exposing credentials.

If OAuth status is invalid or channel identity cannot be determined, pause before any live publication.

---

## 13. Authorization, Privacy, and User Confirmation

The fact that a source channel is publicly viewable does not prove republication rights. Verify that the user has authorization to use the videos for this transformation/republication workflow before live media acquisition and publishing.

For the requested acceptance run:

- Process only content that is authorized for the intended use.
- Verify destination ClipSee by canonical channel ID.
- Use Private visibility for test uploads.
- Ask for interactive confirmation at the defined checkpoints in Section 20.
- Do not initiate the next publication batch until the user confirms when the sequence calls for that confirmation.
- Do not change unrelated global settings.

Never expose or store OAuth tokens in source files or audit documents.

---

## 14. Failure Handling and No False Success

Every operation must distinguish between success, partial success, a valid no-op, a retryable failure, and a terminal failure.

Examples:

- A sync that finds zero new videos can succeed, but the UI should say no new videos were found rather than imply that videos were processed.
- A discovered video that is private/unavailable can be skipped with an actual reason.
- A source video whose processing task fails must not be recorded as having generated valid clips.
- A clip with a missing/invalid artifact must not be placed into the publishing queue.
- A publishing request that returned a task ID is not yet a successful upload.
- A YouTube upload with uncertain response status must be reconciled before retrying to avoid a duplicate.
- A channel with Auto Publish ON but no connected destination should display a clear blocker and must not silently choose another channel.
- A backfill interrupted mid-batch must retain completed outcomes and resume or retry safely according to the current task model.

Do not hide errors, turn empty plans into successful modifications, or manufacture status records.

---

## 15. Test Strategy — Do Not Begin with Live Publishing

### 15.1 Read-only and mocked tests

First verify the existing discovery, selection, scheduler, state, and API behavior using unit tests and mocked external calls. Test historical selection algorithms with fixture records, including more than one API page and duplicate IDs.

### 15.2 Backfill selection tests

At minimum, verify:

1. Latest-N selects the newest eligible source videos by the correct timestamp.
2. Latest-N traverses pages and is not capped to the first page unintentionally.
3. Most-viewed-N uses actual view counts and orders descending.
4. Missing view counts do not silently become zero or cause a fake popularity order.
5. Tied view counts use a deterministic tie-breaker.
6. Existing completed videos are excluded by default.
7. The exact selected video IDs are persisted before jobs are dispatched.
8. Repeating the same backfill request does not duplicate work or publication.
9. Selection count and actual eligible count are reflected accurately.
10. Backfill and future-monitor checkpoint state are independent.

### 15.3 Automatic monitor tests

Verify:

- Auto Monitor OFF prevents new recurring sync scheduling for that channel according to product semantics.
- Auto Monitor ON schedules and executes the existing sync task.
- Only unseen eligible source IDs are scheduled on future runs.
- Checkpoint advancement is durable and does not skip unseen videos after a partial failure.
- Duplicate webhook/poll results do not create duplicate source records.
- Sync failure is visible and recoverable.

### 15.4 Auto-publish tests

Use mocked YouTube upload services to verify:

- Auto Publish OFF does not enqueue automatic publication.
- Auto Publish ON enqueues only eligible, validated clips.
- Destination channel identity is correct.
- Visibility is Private for acceptance fixtures.
- Titles/descriptions/tags and thumbnail association correspond to the correct clip.
- A successful upload stores the returned YouTube video ID and actual result metadata.
- A retry cannot produce a duplicate successful publication.
- Two-minute spacing is enforced by the scheduling code and timestamps.
- Disabled/missing destination and provider errors are reported clearly.

### 15.5 UI and browser tests

If browser automation is available, test actual Monitoring page interactions for:

- Add/reuse source channel.
- Persist Auto Monitor ON/OFF.
- Persist Auto Publish ON/OFF.
- Select Latest-N and Most-viewed-N backfill options.
- Change the count and verify the preview list/count updates.
- Cancel a selection without dispatching work.
- Confirm a selection and verify a single durable batch is created.
- View progress and individual failures.
- Verify destination and Private visibility before the test batch starts.
- Refresh the page and verify the state remains correct.

Do not claim browser-tested behavior based only on component compilation or a unit test.

### 15.6 Regression tests

Run the relevant existing monitoring, channel decision, background job, clip generation, publishing, idempotency, and settings suites. Preserve existing test expectations unless a genuine defect is confirmed and a targeted replacement test demonstrates the intended behavior.

Record exact commands, exit codes, and test counts. Avoid counting repeated executions as unique tests.

---

## 16. Observability and Audit Trail

For every backfill and recurring monitoring cycle, preserve an auditable chain of identifiers:

- Source channel ID.
- Sync/run ID, where applicable.
- Backfill batch ID for historical batches.
- Source video IDs.
- Processing job IDs.
- Generated clip IDs.
- Artifact references.
- Publication job IDs.
- Destination channel ID.
- YouTube video IDs and URLs after verified success.

Keep audit entries appropriately scoped and consistent with existing project patterns. Do not log secrets.

The interface/report should differentiate the following counts:

- Total discovered source videos.
- Eligible videos.
- Already processed videos.
- Newly scheduled processing videos.
- Processing successes and failures.
- Clips generated and validated.
- Clips held back from publication.
- Clips queued for publication.
- Uploads successfully published.
- Uploads failed or awaiting reconciliation.
- New videos found on the ongoing monitor.

Do not sum counts from overlapping categories without explaining the definitions.

---

## 17. Implementation Rules — Additive, Not Destructive

Once the read-only audit and implementation plan have been reviewed, implement only the confirmed missing behavior.

- Reuse existing channel models, job models, decision models, publishing jobs, artifact records and endpoints wherever possible.
- Do not delete a working feature because a new backfill option is being added.
- Do not replace the entire Monitoring page or its child-component architecture.
- Do not change the semantics of existing Auto Monitor or Auto Publish flags without documenting the reason and preserving compatibility.
- If introducing a backfill section, keep current channel synchronization and pending-decision behavior intact.
- Avoid unneeded dependencies and schema migrations.
- If a migration is necessary, use a new reversible migration and test it against a disposable database.
- Preserve layout settings and the permanent no-captions/no-Ollama constraints.
- Keep all source changes narrowly scoped and test each phase before proceeding.
- Do not change unrelated pages unless a real API/data contract dependency requires a coordinated minimal change.

If actual current behavior differs from the desired behavior, first document the discrepancy and proposed correction; then implement under the agreed scope. Do not silently modify product behavior based on a guess.

---

## 18. Required Audit Report Before Implementation

Return a detailed report before editing code. Include:

1. Actual Monitoring page and child component inventory.
2. Current Auto Monitor behavior, including where it is persisted and how scheduled work consumes it.
3. Current Auto Publish behavior and how a generated clip enters the publisher.
4. Current source-video discovery and pagination semantics.
5. Whether historical backfill exists today.
6. Whether latest-N selection exists today.
7. Whether most-viewed-N selection exists today and the data source for view counts.
8. Current checkpoint and deduplication model.
9. Current destination channel selection and privacy handling.
10. Actual processing path for a monitored source video.
11. Actual publishing path for an automatically eligible clip.
12. Current approvals/decision gates that may block automation.
13. Registered route/task mappings with evidence.
14. Existing tests and missing coverage.
15. Confirmed defects versus unverified claims.
16. Minimal implementation plan, risks, migration needs and rollback strategy.

Use explicit evidence labels: `CONFIRMED`, `PARTIALLY CONFIRMED`, `INFERRED`, `UNVERIFIED`, or `NOT IMPLEMENTED`. Cite real source files/functions, not made-up line numbers. Distinguish unit, integration, live-runtime, browser and external-service evidence.

**Wait for approval before changing code or triggering live processing/publication.**

---

## 19. Acceptance Criteria for the Monitoring Product

The full intended product behavior should satisfy these requirements:

1. A channel can be added or selected without duplicate records.
2. Auto Monitor is channel-scoped, persistent and consumed by the recurring backend service.
3. Auto Publish is channel-scoped, persistent and consumed by the existing publishing flow.
4. The destination is explicit and verified.
5. Historical videos can be processed through an explicit Latest-N or Most-viewed-N backfill choice if the required supporting API data exists.
6. Latest-N selection follows actual video chronology and complete enough discovery results.
7. Most-viewed-N selection follows actual view counts, not recency approximations.
8. Historical backfill and future monitoring do not duplicate work or skip unseen videos.
9. AI Highlights and Equal Split retain distinct semantics.
10. Every selected eligible source video receives a durable terminal outcome.
11. Every validated clip has correct parentage, artifact, layout, thumbnail, and metadata associations.
12. Auto Publish initiates the real publishing workflow without a manual Upload Studio workaround.
13. The queue respects destination, privacy, rate limits, idempotency and the configured cadence.
14. Publishing states are reconciled against actual YouTube results.
15. Failures are visible and do not become false success records.
16. Existing channel settings, sync, decisions and history remain functional.
17. Automated tests and actual browser checks are described accurately.
18. Operational data and media are preserved.

---

## 20. Final Interactive Browser Acceptance Sequence — Perform Only After Authorization and Approval

This final sequence is deliberately last. Do not execute it during the read-only audit.

Source channel URL for this run:

`https://www.youtube.com/@NishantChahar11`

Destination channel requested by the user:

`ClipSee`

### Step 20.1 — Open Monitoring in the actual web browser

Open the running ClipForge web application in the browser and navigate to the existing Monitoring/Automation page. Do not start this acceptance workflow from Upload Studio or the manual Publish page.

Verify the source channel identity, destination channel identity, and relevant authorization before continuing.

If source-content reuse permission has not been established, stop before downloading/rendering for republishing and ask the user for the necessary permission or an authorized source channel.

### Step 20.2 — Prepare the latest-three historical batch

Check whether the source channel is already registered. Reuse the existing record or add it through Monitoring if missing.

In the historical backfill control, choose **Latest videos** and a count of **3**. Show the three exact selected source videos and their IDs/titles/thumbnails before starting.

Do not include videos already successfully processed/published unless the user explicitly requests a duplicate/reprocess test.

Confirm that destination ClipSee is correct and visibility is Private. Display the publishing summary and ask the user to confirm this first live batch.

Only after the user confirms and all authorization checks succeed should the native Monitoring/backfill workflow be allowed to process and auto-publish those clips. Do not manually upload source videos through Upload Studio. Do not manually publish the resulting individual clips as a workaround.

Wait for all selected videos and eligible clips to reach verified outcomes. Record actual YouTube video IDs, URLs, and returned privacy status for successful uploads. Do not start the next batch while uploads from the first batch are still ambiguous or could be duplicated.

### Step 20.3 — Ask for confirmation before the most-viewed-three batch

After the first batch has been reconciled, return a summary of completed and failed items. Then ask the user to confirm the next batch.

If confirmed, choose **Most viewed videos** and a count of **3**, using actual view-count data across the complete supported discovery scope. Preview the three selected videos and exclude already completed/published source IDs by default. If fewer than three eligible, unprocessed popular videos remain, show the real available count and ask how to proceed rather than silently selecting duplicates.

Again confirm destination ClipSee and Private visibility. Use the existing Monitoring/backfill path and Auto Publish workflow. Respect the two-minute minimum interval between successful upload completion and the next upload start.

If the API cannot provide sufficiently authoritative view counts or the selected videos cannot be accessed, report the issue rather than pretending the top three were correctly selected.

### Step 20.4 — Enable ongoing future monitoring

After both approved historical batches are reconciled, return to the same Monitoring channel record.

Verify and enable:

- `Auto Monitor = ON`
- `Auto Publish = ON`
- Destination = verified `ClipSee` channel ID
- Test visibility/publishing default remains Private for this test scope
- Existing saved processing mode, duration, layout and enhancement settings are valid

Save the configuration if needed, refresh the page and verify the setting values persisted. Confirm the actual backend scheduler/worker consumes the two flags.

The recurring monitor should then discover **new, unseen eligible uploads** going forward. Historical videos that were already processed or published must not be duplicated. The historical backfill checkpoint and future-monitor checkpoint must not introduce discovery gaps.

Do not fabricate a future video to test the monitor. Use a mocked or authorized fixture if a deterministic check is needed; otherwise verify scheduling and perform actual new-upload verification only when a legitimate new source video appears.

### Step 20.5 — Cross-verify and report

After the sequence, verify the actual state through the browser, backend records and authorized YouTube result details. Record:

- Source channel canonical ID.
- Destination ClipSee canonical channel ID.
- The three latest source video IDs selected.
- Each processing job ID and generated clip ID.
- Each successful publication's YouTube video ID and URL.
- The actual privacy status of every test upload.
- The three most-viewed source IDs selected, the available view counts, and the exclusion of duplicates.
- Each processing job and publication result from the second batch.
- Actual start/completion timestamps proving the minimum two-minute cadence.
- Persisted Auto Monitor and Auto Publish values.
- Future-monitor checkpoint and last-sync status.
- Any failures, omissions, partial completions or unverified outcomes.

Do not mark the sequence complete because the UI displays a green success toast. Cross-check database/API states with the real provider result where supported.

If a private upload is created, explicitly report that it is **private**, including the returned video ID and verified destination. Do not claim a public upload. Do not re-upload a clip merely to obtain better evidence.

---

## 21. Required Final Report Format

### A. Baseline findings
- Branch/commit/status snapshot.
- Actual files and components inspected.
- Current behavior of Auto Monitor and Auto Publish.
- Current discovery/backfill capability.
- Current destination and privacy contract.

### B. Implementation findings
- Confirmed behavior already present.
- Confirmed defects.
- Exact changes made after approval.
- Files and symbols changed.
- Any schema/API changes and rollback notes.

### C. Backfill inventory
- Latest-N candidates and selection evidence.
- Most-viewed-N candidates, authoritative view counts, and selection evidence.
- Duplicate/exclusion rules.
- Checkpoint behavior and pagination scope.

### D. Operational outcome
- Source videos discovered, eligible, processed, skipped and failed.
- Clips generated, validated, queued, published and failed.
- Publication IDs/URLs and privacy status.
- Cadence timestamps.
- Saved ongoing monitor status.

### E. Verification quality
- Commands actually executed and exit codes.
- Automated test counts and source logs.
- Browser-based tests performed.
- Live runtime checks performed.
- External API checks actually performed.
- Unverified items and remaining limitations.

Do not double-count repeated runs. Do not report “all videos processed” unless every eligible video in the agreed discovery scope has a recorded outcome. Do not report “most viewed” unless the ranking was actually based on view-count data. Do not report “Auto Publish works” unless the native monitoring-driven workflow produced and reconciled the publication without manual upload/publish bypasses.

**Start now with Phase 0 read-only inspection. Return the evidence-based audit and minimal implementation plan, then wait for approval before code changes or live side effects.**
