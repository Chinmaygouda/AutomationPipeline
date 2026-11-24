import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const repoRoot = fs.existsSync(path.resolve('clipforge')) ? path.resolve('.') : path.resolve('../..');
const frontendRoot = path.join(repoRoot, 'clipforge/frontend');
const pagePath = path.join(frontendRoot, 'app/live-streaming/page.tsx');
const apiPath = path.join(frontendRoot, 'lib/api.ts');
const livestreamTasksPath = path.join(repoRoot, 'clipforge/backend/tasks/livestream_tasks.py');
const clipTasksPath = path.join(repoRoot, 'clipforge/backend/tasks/clip_tasks.py');
const publishRoutePath = path.join(repoRoot, 'clipforge/backend/api/routes/publish.py');
const gamingModalPath = path.join(frontendRoot, 'components/gaming/GamingSelectionModal.tsx');

test('Live Streaming Per-Clip Delete, One-Click Publish, 4-Minute Review Window, and 2-Minute Staggered Auto-Publish Suite', async (t) => {
  const pageCode = fs.readFileSync(pagePath, 'utf8');
  const apiCode = fs.readFileSync(apiPath, 'utf8');
  const livestreamTasksCode = fs.readFileSync(livestreamTasksPath, 'utf8');
  const clipTasksCode = fs.readFileSync(clipTasksPath, 'utf8');
  const publishRouteCode = fs.readFileSync(publishRoutePath, 'utf8');

  await t.test('Contract 1: Per-clip delete button and handleDeleteClip implementation', () => {
    assert.match(pageCode, /import\s*\{[^}]*deleteClip[^}]*\}\s*from\s*['"]@\/lib\/api['"]/, 'deleteClip must be imported from @/lib/api');
    assert.match(pageCode, /handleDeleteClip\s*=\s*async\s*\(/, 'handleDeleteClip function must exist');
    assert.match(pageCode, /await\s+deleteClip\(clipId\)/, 'handleDeleteClip must call deleteClip(clipId)');
    assert.match(pageCode, /🗑️\s*Delete/, 'Clip card action bar must include a 🗑️ Delete button');
    assert.match(pageCode, /deletingClipId/, 'page.tsx must manage deletingClipId state for feedback');
  });

  await t.test('Contract 2: One-click direct public publish button', () => {
    assert.match(pageCode, /handleDirectPublishClip\s*=\s*async\s*\(/, 'handleDirectPublishClip function must exist');
    assert.match(pageCode, /privacy:\s*['"]public['"]/, 'handleDirectPublishClip must enforce privacy: "public"');
    assert.match(pageCode, /await\s+publishNow\(/, 'handleDirectPublishClip must call publishNow');
    assert.doesNotMatch(pageCode, /href=\{`\/publish\?clip=\$\{clip\.id\}`\}/, 'Static /publish?clip= link must be completely replaced');
    assert.match(pageCode, /🚀\s*Publish/, 'Clip card action bar must include a 🚀 Publish button');
  });

  await t.test('Contract 3: 4-minute interactive review window countdown banner', () => {
    assert.match(pageCode, /4-Minute Clip Review Window/, 'Banner must indicate 4-minute review window');
    assert.match(pageCode, /formatCountdownDisplay\(reviewSecondsRemaining\)/, 'Banner must display formatted countdown');
    assert.match(pageCode, /reviewSecondsRemaining/, 'reviewSecondsRemaining state must be tracked');
  });

  await t.test('Contract 4: Backend 4-minute review window + 2-minute staggered auto-publish calculation', () => {
    assert.match(livestreamTasksCode, /clip_offset\s*=\s*max\(0,\s*clip_seq_num\s*-\s*1\)/, 'Must calculate clip offset from sequence number');
    assert.match(livestreamTasksCode, /initial_review_seconds\s*=\s*240/, 'Initial review window must be 240 seconds (4 minutes)');
    assert.match(livestreamTasksCode, /stagger_interval_seconds\s*=\s*120/, 'Stagger interval must be 120 seconds (2 minutes)');
    assert.match(livestreamTasksCode, /clip_countdown\s*=\s*initial_review_seconds\s*\+\s*\(clip_offset\s*\*\s*stagger_interval_seconds\)/, 'Total countdown must be 240 + offset * 120');
    assert.match(livestreamTasksCode, /countdown=clip_countdown/, 'Celery apply_async must use countdown=clip_countdown');
  });

  await t.test('Contract 5: Explicit Public mode enforcement in backend Celery tasks and routes', () => {
    assert.match(livestreamTasksCode, /target_privacy\s*=\s*["']public["']/, 'livestream_tasks must set target_privacy = "public"');
    assert.match(clipTasksCode, /target_privacy\s*=\s*getattr\(target,\s*["']privacy["'],\s*None\)\s*or[\s\S]*?["']public["']/, 'clip_tasks publish_clip_task must accept target_privacy defaulting to public');
    assert.match(publishRouteCode, /privacy=clip\.privacy\s+or\s+["']public["']/, 'publish.py resume_grace_period must default to public');
  });

  await t.test('Contract 6: Immutable File Diff Invariant (GamingSelectionModal.tsx)', () => {
    const gitDiff = execSync('git diff --stat clipforge/frontend/components/gaming/GamingSelectionModal.tsx', {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    assert.equal(gitDiff.trim(), '', 'GamingSelectionModal.tsx must maintain exact 0 git diff');
  });
});
