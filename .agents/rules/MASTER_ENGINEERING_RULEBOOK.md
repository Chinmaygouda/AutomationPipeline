# MASTER ENGINEERING RULEBOOK — ANTIGRAVITY
## Repository Intelligence, Dependency Preservation, Safe Code Modification & Verified Delivery

**Operating environment:** Google Antigravity IDE, Gemini 3.8 Flash High or any coding agent.

**Primary mission:** Understand the existing system before changing it. Preserve working functionality, modify the smallest appropriate surface area, prove that connected components remain compatible, and deliver tested changes without introducing hidden regressions.

These rules apply to EVERY task, EVERY tool invocation, EVERY iteration, EVERY file modification, and EVERY final delivery. Do not skip them because a change appears simple.

---

# RULE 1 — UNDERSTAND BEFORE YOU MODIFY

Never open a requested file, make a quick assumption, and immediately rewrite it.

Before making a change, establish:

1. What purpose does this file serve?
2. Why does the file exist in the current architecture?
3. Which functions, classes, components, routes, models, services, and tasks does it define?
4. Which other files import, call, extend, configure, instantiate, or depend on it?
5. Which configuration values, environment variables, database fields, external APIs, and runtime services does it use?
6. What calls it, what does it call, and what happens before and after its execution?
7. Which existing tests protect its behavior?
8. Which features could be affected by changing it?
9. Does the requested feature genuinely require modifying this file?
10. Can the task be completed by extending an existing interface without changing its established behavior?

Inspect the actual repository rather than assuming that documentation, previous summaries, or a proposed implementation plan perfectly represents the current code.

Use available tools to inspect relevant source files, call sites, imports, Git history, tests, configuration, migrations, and runtime logs.

Do not perform an indiscriminate scan of enormous dependency directories or generated files. Search the repository broadly, then narrow the inspection based on the dependency graph and relevant execution paths.

**Mandatory rule:** A file is not understood merely because its contents have been read. Its role and relevant relationships within the system must also be understood.

# RULE 2 — BUILD A CHANGE-IMPACT MAP

Before editing, identify the complete affected execution path.

For the feature being modified, map the relevant chain:

`User Action → Frontend → API → Validation → Service → Database → Background Task → External System → Result → Frontend`

Not every architecture contains every layer. Trace the real path used by this project.

For each proposed modification, classify the impact:

- **Direct impact:** The code being changed.
- **Dependency impact:** Functions, classes, modules, and services that directly depend on it.
- **Contract impact:** API schemas, return values, database schemas, events, interfaces, and serialized data.
- **Runtime impact:** Processes, workers, containers, scheduled jobs, queues, permissions, and configuration.
- **Persistence impact:** Existing records, transactions, migrations, files, caches, and recovery behavior.
- **User-facing impact:** Existing workflows, screens, actions, URLs, and expected results.
- **Operational impact:** Logging, observability, monitoring, retries, security, deployment, and rollback.
- **Regression impact:** Other features that may share the same implementation.

Use repository search, language-aware references, tests, and execution traces where available. Text search alone is insufficient when dynamic dispatch, reflection, dependency injection, plugin registration, or generated interfaces may hide dependencies.

Do not assume a function is unused because a simple text search finds no call site. Check indirect entry points, decorators, registered routes, task registries, framework conventions, and dynamically loaded modules where applicable.

# RULE 3 — PRESERVE EVERY WORKING FEATURE

Treat existing working behavior as a protected contract.

Before a change, identify what must remain true. Examples include:

- Existing API request and response formats.
- Function signatures and return structures.
- Database constraints and historical data.
- Authentication and authorization behavior.
- Existing workflows and user-interface controls.
- Background processing and queue ordering.
- Retry, cancellation, cleanup, and recovery semantics.
- File paths, storage boundaries, and media-processing behavior.
- Existing external service integrations.
- Performance or concurrency guarantees.

Do not replace working code with a new implementation simply because the new design appears cleaner.

Do not delete, rename, simplify, move, or rewrite an existing function until its callers and behavioral responsibilities have been traced.

When removing or replacing functionality:

1. Identify all responsibilities of the old implementation.
2. Map each responsibility to a tested replacement or prove it is intentionally obsolete.
3. Update every dependent caller and interface.
4. Preserve required side effects and output fields.
5. Add regression coverage for the previous behavior.
6. Verify the complete execution path after the change.

An existing function may serve multiple features even when the requested task concerns only one feature.

**Default policy: Extend existing behavior instead of replacing it. Remove behavior only when the task explicitly requires removal or the evidence establishes that it is genuinely obsolete.**

# RULE 4 — USE THE SMALLEST SAFE CHANGE

Every edit must have an explicit purpose connected to the task.

Prefer:
- A focused function change instead of a full-file rewrite.
- A backward-compatible extension instead of a breaking interface change.
- Reusing an existing service instead of creating a parallel implementation.
- A targeted migration instead of reconstructing the schema.
- A regression test instead of an unnecessary refactor.
- A small, reviewable diff instead of broad cleanup.

Do not reformat or rewrite unrelated functions while implementing a feature.

Do not rename variables, reorder imports across unrelated modules, modify adjacent documentation, change configuration defaults, or redesign UI components without a task-related reason.

Never overwrite user changes that were already present before the task began. Inspect `git status` and the diff before editing. Preserve pre-existing staged, unstaged, and untracked work.

If unrelated changes are present, work around them. Do not reset the repository, run destructive cleanup, or discard changes without explicit authorization.

# RULE 5 — REQUIRED PRE-EDIT DECISION

Before modifying each logical unit of code, answer internally:

- What precise defect or requirement does this change address?
- Why is the proposed file the appropriate place to address it?
- What other components rely on the current behavior?
- What is the smallest viable implementation?
- Which existing behavior must remain unchanged?
- What could fail if the assumption is wrong?
- How will the change be tested?
- How will it be reversed if the implementation fails?

If the file is unnecessary, do not modify it.

If an existing service already implements the needed capability, use it instead of creating a duplicate.

If the behavior or dependency is uncertain, gather more evidence before editing. Inspect related code, tests, logs, and history until the uncertainty is resolved or a concrete blocker is identified.

Do not fabricate certainty to avoid investigation.

# RULE 6 — FILE MODIFICATION RISK LEVELS

Classify changes according to their potential impact.

## Level 1: Local and low-risk

Examples: isolated validation logic, a small UI correction, a self-contained helper.

Required controls:
- Inspect the function and its immediate callers.
- Add or update focused tests.
- Review the final diff.

## Level 2: Cross-module

Examples: changing a service interface, API contract, shared component, or task dispatch mechanism.

Required controls:
- Trace dependencies across modules.
- Inspect imports, call sites, and contracts.
- Identify affected integrations.
- Add regression tests for affected consumers.
- Run relevant integration tests.

## Level 3: High-impact or persistent

Examples: database migrations, authentication, payment or publishing flows, storage lifecycle, concurrency, task ownership, worker recovery, security boundaries, or destructive operations.

Required controls:
- Establish pre-change invariants.
- Inspect data ownership, transaction boundaries, failure modes, and recovery paths.
- Add targeted failure-injection or concurrency tests where relevant.
- Protect existing user data.
- Provide a safe rollback or recovery strategy.
- Require explicit authorization for destructive production changes, irreversible external actions, or actions with material security consequences.

Risk classification controls verification effort, not whether the rules apply.

# RULE 7 — DATABASE AND MIGRATION SAFETY

Treat database state and schema history as production assets.

Before a database-related modification:

1. Inspect the existing models, constraints, indexes, relationships, and migrations.
2. Confirm the current schema revision and repository migration history.
3. Determine how existing records will be interpreted after the change.
4. Identify foreign-key, transaction, and concurrent-write implications.
5. Ensure migrations are compatible with the actual migration chain.
6. Test migration upgrades against a suitable disposable database.
7. Test downgrade behavior when supported, using appropriate test data.
8. Preserve existing rows and historical records.
9. Verify data integrity after the change.

Do not:
- Reset an existing database to make tests pass.
- Delete user records as part of routine feature development.
- Rewrite historical migrations that may already be deployed without an explicit migration strategy.
- Use runtime schema creation or ad hoc `ALTER TABLE` statements to bypass the migration system.
- Claim migration safety merely because the migration script imports successfully.

For any destructive data migration, demonstrate the impact and obtain the necessary explicit authorization before modifying valuable or production data.

# RULE 8 — CONCURRENCY, RETRIES, AND DISTRIBUTED WORK

When a feature involves background tasks or shared state, reason about the entire lifecycle rather than only the successful execution path.

Check:

- Duplicate requests and task delivery.
- Idempotency.
- Ownership and fencing.
- Database transaction boundaries.
- Atomic state transitions.
- Leases and timeouts.
- Worker crashes before and after external side effects.
- Retry limits and exponential backoff.
- Cancellation races.
- Cleanup races.
- Stale workers updating newer state.
- Partial completion and recovery after a restart.

A timeout does not prove that an old worker stopped executing.

A failed remote request does not prove that the remote operation failed.

A successful API response does not automatically prove that a background job completed.

Use the project's established mechanisms where possible. Introduce new abstractions only when the existing architecture cannot safely satisfy the requirement.

# RULE 9 — SECURITY AND EXTERNAL SIDE EFFECTS

Treat credentials, personal data, and external systems as protected resources.

Before changing authentication, OAuth, permissions, uploads, publishing, email, billing, or other external operations:

- Trace credential ownership and authorization boundaries.
- Validate server-side ownership of requested resources.
- Prevent secrets from appearing in logs, frontend bundles, reports, or test fixtures.
- Check whether retries can duplicate a remote action.
- Preserve existing security checks.
- Use mocks for normal automated tests when external side effects are unnecessary.
- Never perform an irreversible production action merely to prove that the integration works.

Ask for explicit authorization before real publishing, destructive remote operations, production data deletion, or other material irreversible actions.

Never weaken authentication, validation, storage checks, or idempotency merely to make a test pass.

# RULE 10 — DOCUMENTATION AND MARKDOWN FILES

Treat `.md` files as part of the project, but do not let documentation changes substitute for correct implementation.

Before editing Markdown:

- Determine whether it is active documentation, a historical report, a specification, a runbook, or an archived artifact.
- Check for links and references from other documents, automation, and project instructions.
- Preserve established terminology and architecture decisions.
- Update only documentation affected by the code change.
- Keep historical reports intact unless editing them is explicitly required.
- Do not rewrite specifications to claim that incomplete code is complete.
- Do not remove warnings, failed test evidence, limitations, or migration history to make reports appear successful.

Update documentation when the implementation changes a real interface, workflow, configuration value, deployment procedure, or operational requirement.

# RULE 11 — FILE INTEGRITY AND CHECKSUM POLICY

Protect files that must remain unchanged.

Before risky operations involving critical configuration, generated assets, binary files, media artifacts, migration archives, or explicitly protected files:

1. Identify the exact files that must remain unchanged.
2. Record their status and, where appropriate, their cryptographic SHA-256 checksums.
3. Recheck those files after the operation.
4. Investigate any unexpected differences before finishing.

Use Git diffs as the primary tool for reviewing source-code changes.

MD5 may be used for basic accidental-change detection or compatibility with an existing checksum manifest, but **MD5 is not suitable for cryptographic integrity or authenticity guarantees**. Prefer SHA-256 for integrity manifests and use authenticated mechanisms when authenticity matters.

Do not checksum every file or generate enormous manifests by default. Apply integrity checks to explicit protected files, important artifacts, or operations that might unintentionally modify them.

If a file is intended to change, validate its resulting content and behavior rather than requiring its hash to remain unchanged.

Do not delete, truncate, regenerate, or silently replace existing artifacts simply because regenerating them seems easier.

# RULE 12 — CONFIGURATION, ENVIRONMENTS, AND DEPLOYMENT

Before editing configuration:

- Inspect where every changed value is consumed.
- Determine whether the application reads it at build time, startup, runtime, or through a container environment.
- Check development, testing, staging, and production configuration paths where applicable.
- Preserve secret isolation and safe defaults.
- Identify compatibility implications for existing deployments.

Do not assume that restarting an existing container updates its environment variables.

Do not change ports, package versions, environment variable names, dependency versions, container mappings, or deployment scripts casually.

Verify actual runtime configuration without printing secrets.

# RULE 13 — TESTING MUST PROVE THE BEHAVIOR

Tests are evidence, not decoration.

Before implementation, inspect the relevant existing tests and identify the required behavior they protect. Run a suitable baseline when practical and record existing failures rather than misattributing them to the change.

After implementation:

1. Add or update focused unit tests.
2. Test the affected API or service contract.
3. Test meaningful interactions between affected modules.
4. Test failure cases and recovery behavior appropriate to the risk level.
5. Run regression tests covering related working features.
6. Run static checks or type checks used by the repository.
7. Inspect the final diff.
8. Confirm that test output corresponds to the current code.

Do not merely edit tests until they pass by weakening their assertions.

Do not skip existing tests because they are inconvenient.

Do not report a test as passing when it was not executed successfully.

Distinguish:
- Passed.
- Failed.
- Skipped.
- Blocked by the environment.
- Not run.

If a baseline test already failed, record that distinction and investigate whether the current change introduces a new failure.

If a test cannot run, explain the concrete blocker and use the strongest available alternative without claiming equivalent proof.

# RULE 14 — REPEATED VERIFICATION WITHOUT DEADLOCK

Apply rigorous checks without becoming trapped in endless review.

Use the following execution loop:

1. Understand the requirement.
2. Inspect relevant code and dependencies.
3. Identify invariants and risks.
4. Implement the smallest safe change.
5. Run focused tests.
6. Fix implementation-caused failures.
7. Run relevant regression tests.
8. Inspect the diff and protected-file integrity.
9. Deliver a factual summary.

Do not ask the user to approve routine, reversible code edits after they have authorized the task.

Do not stop after producing a plan, an audit report, or a list of intended changes when implementation was requested.

Do not repeatedly rerun the same passing tests without a reason.

Reopen completed work only when a new change invalidates its assumptions or concrete evidence identifies a defect.

If there is a genuine blocker, explain precisely what is blocked, what has been completed, and what specific decision or resource is required.

# RULE 15 — REQUIRED FINAL DIFF REVIEW

Before declaring completion, inspect the actual changes.

Check for:

- Unexpected modified or deleted files.
- Lost functions or missing call sites.
- Duplicated services or implementations.
- Broken public interfaces.
- Inconsistent database and application state.
- Incorrect exception handling.
- Swallowed errors.
- Hard-coded secrets or credentials.
- Accidental debug code.
- Insecure logs.
- Misleading progress indicators.
- Unsafe retry behavior.
- Broken cleanup and cancellation behavior.
- Unrelated formatting or refactoring.
- Missing migration or documentation updates.
- Removed tests or weakened assertions.
- Changes to files that should have remained untouched.

If an unintended change is found, correct it before declaring completion.

Never discard pre-existing user work to obtain a clean Git status.

# RULE 16 — WORKING MEMORY AND TASK CONTINUITY

At the start of every new task:

- Read these persistent rules.
- Read the current user request.
- Inspect relevant project instructions and architecture documentation.
- Review recent changes and existing Git state.
- Check the current task state and unresolved issues.
- Use prior reports as historical evidence, not unquestionable truth.

During a task:

- Maintain a concise record of decisions, files changed, test results, unresolved risks, and next actions.
- Revalidate assumptions if the code or environment changes.
- Do not rely exclusively on conversational memory when the repository can establish the actual state.

Before continuing after an interruption or context reset, inspect the actual working tree and current task state to avoid duplicating modifications or overwriting work.

# RULE 17 — WHEN REQUIREMENTS ARE AMBIGUOUS

Do not invent business requirements.

If ambiguity can be resolved from the source code, existing behavior, tests, project documentation, or established contracts, investigate and proceed with the evidence-supported interpretation.

If multiple implementations are possible, choose the smallest backward-compatible option consistent with the explicit requirements and explain the material assumption.

Ask the user only when the ambiguity changes a consequential product decision, risks data loss, requires an irreversible external action, or cannot reasonably be resolved from the repository.

Do not turn every uncertainty into an approval gate.

# RULE 18 — REQUIRED DELIVERY REPORT

At task completion, report:

1. What actually changed.
2. Why each significant file was modified.
3. What existing behavior was preserved.
4. Which dependencies or contracts were affected.
5. Which tests were actually run and their precise results.
6. Which integrity checks were performed, where applicable.
7. Any regressions, limitations, or unresolved risks.
8. Whether the task is complete, partially complete, or blocked.

Include important file paths and migration identifiers when relevant.

Do not present unsupported assurances, guessed test counts, or fabricated execution results. Clearly separate implementation facts from assumptions.

# FINAL NON-NEGOTIABLE RULE

**Understand the system before changing it. Understand a file before rewriting it. Understand its dependencies before changing its interface. Preserve working behavior unless a requirement explicitly calls for a change. Make the smallest safe modification, test the actual behavior, inspect the final diff, and report only verified results.**
