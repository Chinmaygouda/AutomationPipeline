# ClipForge Monitoring Audit — Agent Onboarding and Execution Instructions

## Purpose of this file

This is the **instruction manual for the AI agent** that will use `ClipForge_Monitoring_Page_Forensic_Audit_and_Enhancement_Spec.md`.

- **File 1** (`ClipForge_Monitoring_Page_Forensic_Audit_and_Enhancement_Spec.md`) is the authoritative, detailed investigation and implementation prompt. It explains how to audit the current Monitoring page, what the intended behavior should be, how historical backfill should work, how Auto Monitor and Auto Publish should work, and how to verify the final workflow.
- **File 2** (this document) tells you how to read and execute File 1 without guessing, inventing existing functionality, overwriting working changes, or bypassing the intended Monitoring architecture.

Read both files. Use File 1 for the detailed requirements; use this file for the execution method and interpretation rules.

---

## 1. The most important product principle

The user wants the Monitoring page to be the orchestration point for channel automation.

The intended model is:

1. The user adds or selects a source channel in Monitoring.
2. The user chooses whether to process a bounded historical batch (latest N or most-viewed N).
3. The user enables Auto Monitor and Auto Publish on that channel.
4. Monitoring discovers and schedules eligible source videos.
5. The existing processing system generates and validates Shorts.
6. The existing automatic publishing system publishes eligible clips to the configured destination.
7. Ongoing monitoring continues for unseen future uploads.

Do not substitute manual Upload Studio submissions or manually publishing each clip for this monitoring-driven workflow. The Publish page can be used to inspect results but must not be used to bypass a broken Monitoring-to-processing-to-publishing connection.

## 2. Mandatory interpretation rules

### Inspect instead of assuming

Everything in File 1 is either a target requirement or an investigation instruction. It is not proof that the existing application already implements it. Read the actual source, routes, schemas, models, task definitions, logs and tests.

### Separate current behavior from desired behavior

For every feature, report:

- What the current code does.
- What the user expects.
- What evidence supports the comparison.
- Whether it already meets the expectation.
- What minimal change is needed if it does not.

Do not quietly claim that a proposed feature exists because it appears in the target specification.

### Separate the three source-video selection concepts

1. **Latest N:** select the newest eligible videos by authoritative chronological metadata.
2. **Most-viewed N:** select videos using actual view counts and a defensible ranking across the available inventory.
3. **Future monitoring:** discover previously unseen videos beyond the durable monitor checkpoint.

Do not conflate these lists. Do not simulate popular ranking using recency. Do not repeatedly process historical items because the future checkpoint was changed.

### Distinguish processing from publication

A source video discovered is not necessarily processed. A video processed is not necessarily a valid clip. A valid clip is not necessarily queued. A queued clip is not necessarily uploaded. An upload request is not necessarily a successful YouTube publication.

Maintain explicit counts and identifiers for each stage.

### Distinguish existing functionality from new requirements

File 1 asks for analysis first and only justified additive changes. Do not replace existing channel monitoring, pending decisions, sync behavior, layouts, settings, or queue semantics unnecessarily. If a feature exists and is verified, preserve it. If missing, propose a targeted implementation.

---

## 3. Exact execution order

### Step 1 — Read the full specification

Read File 1 from beginning to end. Do not begin editing code before you have inspected its safety requirements, phases, acceptance criteria and final interactive workflow.

### Step 2 — Capture the repository baseline

Inspect the actual branch, commit and working tree. Preserve all modified and untracked user files. Do not use destructive Git commands or reset the repository.

### Step 3 — Perform Phase 0 only

File 1 Section 3 defines the read-only forensic audit. Trace Monitoring UI → request → API route → service/task → database → discovery → processing → clips/artifacts → publishing queue → YouTube result → UI state.

Do not edit files, enable automation, run a historical batch, or publish while doing the initial audit.

### Step 4 — Report findings with evidence labels

Use these labels consistently:

- **CONFIRMED:** supported by inspected current code or a reproduced execution with evidence.
- **PARTIALLY CONFIRMED:** some aspects are verified, but an end-to-end link or requirement remains unverified.
- **INFERRED:** plausible explanation, not yet proven.
- **UNVERIFIED:** not enough evidence is available.
- **NOT IMPLEMENTED:** a requirement is missing from the current implementation after a meaningful search.

For each finding, identify actual current paths and functions. Do not invent line numbers or route names. If the tool did not execute a test, do not say the test passed.

### Step 5 — Recommend a minimal plan

Prioritize real defects in this order:

1. Wrong source/destination channel identity or authorization issues.
2. Monitoring setting persistence and scheduler consumption.
3. Discovery completeness, pagination, stable IDs and historical/future checkpoint correctness.
4. Correct Latest-N and Most-viewed-N selection, deduplication and persisted batch selection.
5. Monitoring-driven processing handoff.
6. Auto Publish handoff to the existing publisher and destination.
7. Privacy and two-minute scheduling guard.
8. UI progress, error handling, restart recovery, and report accuracy.

Do not create an entirely separate pipeline if existing services can be connected correctly.

### Step 6 — Wait for approval

Return the audit and proposed changes. Wait for the user to approve implementation. Do not interpret a request to prepare/audit as authorization for live uploads or destructive changes.

### Step 7 — Implement in bounded phases

When approved, make one logically bounded group of changes at a time. Run relevant tests after each group. Reinspect the diff and preserve pre-existing user changes. Do not bundle a UI redesign, new database framework, manual uploader, and unrelated backend refactor into the monitoring feature.

### Step 8 — Verify behavior, not only compilation

A TypeScript build, registered endpoint or successful unit test is not proof that the real automation flow works. Use appropriate levels of evidence:

1. Source/code inspection.
2. Unit tests.
3. API integration tests.
4. Celery/worker tests in an isolated or safely controlled environment.
5. Browser verification of Monitoring controls.
6. Safe end-to-end test of discovery → processing → clip validation → queueing.
7. Live external YouTube verification only after permission, destination identity, privacy and user approval are established.

Label each result with the level actually completed.

---

## 4. Historical backfill and future monitoring rules

The product requirement has two separate jobs:

### Historical backfill

The Monitoring page should offer a user-controlled option to process historical videos:

- **Latest videos:** user chooses N, for example 3 or 5.
- **Most viewed videos:** user chooses N, using actual view counts when available.

Show the exact selected videos before scheduling the batch. Persist the selected source IDs so refreshing or retrying cannot silently select a different set or create duplicates. Completed/published videos should be excluded by default unless the user deliberately asks for reprocessing/republication.

If the current app cannot support a complete most-viewed ranking, report the data/API limitation. Do not fabricate one.

### Ongoing future monitor

Auto Monitor continuously discovers new/unseen eligible videos from a durable checkpoint. It must not rely solely on the historical batch selection. Auto Publish allows eligible clips to flow through the existing publisher automatically, subject to authorization, readiness, privacy, destination, idempotency, rate limit and queue rules.

Backfill completion must not reset the ongoing monitoring checkpoint and must not create a discovery gap. Conversely, enabling future monitoring must not automatically enqueue every old video unless that historical scope was explicitly selected.

---

## 5. Interactive acceptance sequence in File 1

The final acceptance sequence is not part of the read-only audit. Do not jump directly to it.

Only after the audit, implementation, and relevant tests:

1. Open the actual ClipForge web application in the browser.
2. Navigate to the Monitoring page, not Upload Studio.
3. Resolve and confirm the source channel identity.
4. Verify authorization to republish the source content. Public visibility alone is not permission.
5. Resolve and verify the connected destination channel **ClipSee** by its actual channel ID.
6. Preview the **Latest 3** historical videos selected by Monitoring.
7. Confirm privacy is **Private** and ask the user to confirm the first live batch before allowing it to publish.
8. Let the Monitoring/backfill and Auto Publish workflow run; do not manually upload the source or manually publish each clip through another page.
9. Reconcile the actual outcomes before asking the user to confirm the next batch.
10. Preview and confirm the **Most-viewed 3** eligible videos using actual view-count data, excluding prior successful publications by default.
11. Publish the second authorized batch privately and verify the actual YouTube results.
12. Enable Auto Monitor and Auto Publish for the source channel, with ClipSee as the verified destination and the agreed private test setting. Verify that the settings persist and are consumed by the backend.
13. Verify that future unseen videos are monitored without duplicating the historical batches.

The two-minute minimum interval must be enforced by the persistent scheduler/queue. Actual publication must only proceed after permission, destination and explicit batch confirmations have been established.

If authorization to republish the source channel is not established, stop before downloading/rendering or publishing the creator's videos and ask for the necessary rights confirmation or an authorized test source.

---

## 6. Project invariants and prohibited shortcuts

- Do not use Upload Studio or manual per-clip publishing as a replacement for a broken Monitoring workflow.
- Do not invent backend endpoints, task names, models, state values or configuration properties.
- Do not duplicate channels, jobs, clips, artifacts or YouTube publications.
- Do not mark clips/publishing complete based only on queued task IDs or success toasts.
- Do not bypass OAuth, quotas, visibility settings, authorization, or platform restrictions.
- Do not publish publicly during the specified acceptance test; verify Private from the actual provider result.
- Do not reset/delete working-tree changes or operational media.
- Do not run destructive tests on the operational database.
- Do not reintroduce captions/subtitles or Ollama.
- Do not implement the deferred watermark feature.
- Do not print credentials or ask the user to paste API/OAuth secrets into chat.

---

## 7. Expected evidence and final report

The final report should be based on File 1 Section 21. It must include:

- Confirmed current behavior of Monitoring and Auto Publish.
- Actual source and destination channel identities.
- Whether initial historical backfill exists and what scope is supported.
- How Latest-N and Most-viewed-N are selected and deduplicated.
- Actual checkpoint and scheduler behavior for future videos.
- The complete native Monitoring-to-processing-to-publishing path.
- Selected source video IDs and processing job/clip IDs for the acceptance batches.
- Actual YouTube video IDs, URLs, destination and privacy status for successful uploads.
- Evidence that uploads were initiated through Monitoring automation rather than a manual page workaround.
- Timestamp evidence for the minimum two-minute interval.
- Test commands, exit codes, counts and verification level.
- Failures, partial results and unverified claims.

Do not say “everything works,” “100% verified,” or “all videos published” unless the underlying inventory and actual provider results support the claim.

---

## 8. Copy-ready first instruction to the agent

Read `ClipForge_Monitoring_Page_Forensic_Audit_and_Enhancement_Spec.md` completely and use it as the primary task specification. Treat this onboarding document as the execution protocol.

Start with a read-only forensic audit of the current Monitoring page. Establish how channel registration, Auto Monitor, Auto Publish, historical discovery, pending decisions, processing, publication queue, destination selection, and ongoing future monitoring really work today. Compare the actual implementation with the requested Latest-N / Most-viewed-N historical backfill plus future Auto Monitor behavior.

Report exact current files/functions/routes and evidence labels. Do not implement changes, activate automation, queue video processing, or publish anything during Phase 0. Preserve the current repository and operational data. Provide a minimal additive repair plan and wait for approval.
