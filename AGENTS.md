# Workspace Agent Guidelines & Governance

All Antigravity agents, subagents, and tools operating within this repository (`d:\automation video clips`) MUST strictly adhere to the authoritative engineering standards defined in:

1. **[MASTER_ENGINEERING_RULEBOOK.md](file:///d:/automation%20video%20clips/.agents/rules/MASTER_ENGINEERING_RULEBOOK.md)**: Rules 1 through 18 covering repository intelligence, dependency preservation, safe modification, and verified delivery.
2. **[ANTIGRAVITY_CLIPFORGE_FREEZE_RULES.md](file:///d:/automation%20video%20clips/clipforge/ANTIGRAVITY_CLIPFORGE_FREEZE_RULES.md)**: The 10 logic domains (L1–L10), dependency gates, and verified-code freeze protocol.
3. **[LOGIC_FREEZE_LEDGER.md](file:///d:/automation%20video%20clips/clipforge/docs/engineering/LOGIC_FREEZE_LEDGER.md)** & **[LOGIC_DEPENDENCY_MAP.md](file:///d:/automation%20video%20clips/clipforge/docs/engineering/LOGIC_DEPENDENCY_MAP.md)**: The active status, baselines, and dependency gates for all project components.
4. **[PROJECT_CONTINUITY.md](file:///d:/automation%20video%20clips/clipforge/docs/engineering/PROJECT_CONTINUITY.md)**: Canonical persistent system memory and read-first architecture guide.
5. **[IMPLEMENTATION_STATUS.md](file:///d:/automation%20video%20clips/clipforge/docs/engineering/IMPLEMENTATION_STATUS.md)**: System-wide implementation inventory and evidence log.

### Core Working Rules:
- **Understand Before Modifying**: Trace files, symbols, callers, database models, and runtime effects before touching any code.
- **Preserve Working Functionality**: Treat existing verified code and tests as protected contracts. Never rewrite or delete working code without proof and callers analysis.
- **Preserve User Changes**: Never overwrite, discard, or reset pre-existing user work.
- **Evidence-Based Verification**: Only report tests as passing when actually executed in the current environment. Record exact pass/fail/skip counts.

---

## Mandatory Project Continuity, Endpoint Inventory and Handoff Protocol

### 1. Before Every Task
Every AI coding agent MUST:
1. Resolve the actual repository root (`d:\automation video clips\clipforge`).
2. Read the root `AGENTS.md` and all relevant nested `AGENTS.md` files.
3. Read `docs/engineering/PROJECT_CONTINUITY.md`.
4. Read `docs/engineering/IMPLEMENTATION_STATUS.md`.
5. Read the applicable engineering rulebook, freeze rules, dependency map, and logic-freeze ledger.
6. Read the two endpoint inventory files before changing routes, API clients, or frontend controls:
   - **[BACKEND_ENDPOINT_INVENTORY.md](file:///d:/automation%20video%20clips/clipforge/docs/engineering/api_audit/BACKEND_ENDPOINT_INVENTORY.md)**
   - **[FRONTEND_INTERACTION_ENDPOINT_MAP.md](file:///d:/automation%20video%20clips/clipforge/docs/engineering/api_audit/FRONTEND_INTERACTION_ENDPOINT_MAP.md)**
7. Read the relevant feature specification or archived implementation prompt in `docs/engineering/prompts/`.
8. Inspect the actual code and Git working-tree state before editing rather than trusting historical reports.
9. Compare relevant documentation against the current code instead of blindly trusting old status claims.

### 2. No Guessing and No Fabricated History
An agent must never:
- Claim that a feature was previously implemented without evidence.
- Claim that tests passed when there is no execution evidence.
- Assume an old migration is the current database head.
- Assume a database record is genuine merely because it exists.
- Treat a design proposal as proof of implementation.
- Invent credentials, statistics, production data, or channel-authorization states.
- Infer that an earlier coding agent completed work correctly without inspection.
- Distinguish verified facts, earlier reports, assumptions, and open questions.

### 3. Frozen Logic and Dependency Protection
Before changing existing code:
1. Identify the affected logic domain (L1 through L10).
2. Read its freeze entry in `LOGIC_FREEZE_LEDGER.md` and dependency map.
3. Trace its callers and downstream effects.
4. Establish a concrete reason for the change.
5. Make the smallest necessary change.
6. Record a change exception when required by the project's freeze rules.
7. Run focused tests for the defect and regression checks for the affected dependants.

### 4. Documentation and Inventories are Part of Implementation
Every substantive feature, schema change, bug fix, or behavior change must update the relevant implementation records:
- Update `IMPLEMENTATION_STATUS.md` and `PROJECT_CONTINUITY.md` to record actual changes and verified status.
- Update **[BACKEND_ENDPOINT_INVENTORY.md](file:///d:/automation%20video%20clips/clipforge/docs/engineering/api_audit/BACKEND_ENDPOINT_INVENTORY.md)** whenever an API route or externally accessible backend interface changes.
- Update **[FRONTEND_INTERACTION_ENDPOINT_MAP.md](file:///d:/automation%20video%20clips/clipforge/docs/engineering/api_audit/FRONTEND_INTERACTION_ENDPOINT_MAP.md)** whenever a user-facing action, API call, navigation path, or interaction changes.
- Update the cross-layer mappings whenever an API contract or route-to-UI relationship changes.
- Before changing code, capture the task and intended scope.
- As the work progresses, record actual changes and findings.
- At the end, update the verified status, tests, limitations, and remaining work.
- Never update a documentation entry to "completed" solely because implementation has started.
- Record failed commands or tests when their failure reveals an unresolved issue.

### 5. Multi-Agent Safety
Assume another agent may be working from a separate chat and may not know the current task:
- Before editing, inspect recent changes and `git status`. Do not overwrite another agent's uncommitted work or replace a file with an older version of its contents.
- For overlapping work, make small, clearly scoped edits. Reinspect the final file after modifications and validate its actual resulting contents.

### 6. Completion Gate
Before declaring completion, the agent must:
- Run the required focused tests.
- Check affected integrations.
- Verify migrations when applicable.
- Perform type-checking (`npx tsc --noEmit`) and build checks (`npm run build`) for frontend changes.
- Perform real browser verification when required and available.
- Record the actual results.
- Update the continuity and implementation records.
- Identify unresolved limitations.
- If verification is unavailable, record it as unverified. Do not manufacture evidence.

### 7. Safe Operations
- Do not perform irreversible or externally consequential operations simply to test a feature.
- Use isolated test data (`is_test = true`) and mocked external APIs where practical.
- Never modify actual YouTube content or perform a real upload during verification.
- Explicit approval is still required for genuinely destructive or external actions.
- Do not expose secrets or credentials in continuity documents, prompt archives, or logs.
