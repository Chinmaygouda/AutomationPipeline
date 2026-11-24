import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test('Automation Page Direct Video Processing & Deprecated Modal Removal Suite', async (t) => {
  const pagePath = path.resolve(__dirname, '../app/automation/page.tsx');
  const protectedModalPath = path.resolve(__dirname, '../components/gaming/GamingSelectionModal.tsx');
  const modalPath = path.resolve(__dirname, '../components/automation/VideoActionModal.tsx');

  const pageSrc = fs.readFileSync(pagePath, 'utf8');
  const protectedSrc = fs.readFileSync(protectedModalPath, 'utf8');

  // ── Contract 1: Monitored Channel Cards Modern Rounded & Circular Avatar Glow ────
  await t.test('Contract 1: Monitored Channel Cards Modern Rounded & Circular Avatar Glow', () => {
    // 1. Channel cards container must use modern rounded corners (borderRadius: 16)
    assert.match(
      pageSrc,
      /id=\{"channel-profile-card-" \+ ch\.id\}[\s\S]*?borderRadius:\s*16/,
      'Sidebar channel cards must use modern rounded cards (borderRadius: 16)'
    );

    // 2. Avatar images and fallback circle must use circular avatars (borderRadius: 50%)
    assert.match(
      pageSrc,
      /borderRadius:\s*['"]50%['"][\s\S]*?objectFit:\s*['"]cover['"]/,
      'Channel thumbnail image must use circular avatar (borderRadius: 50%)'
    );
    assert.match(
      pageSrc,
      /borderRadius:\s*['"]50%['"][\s\S]*?\{initial\}/,
      'Channel fallback initial must use circular avatar (borderRadius: 50%)'
    );

    // 3. Avatar glow ring when selected
    assert.match(
      pageSrc,
      /0 0 14px rgba\(99, 102, 241, 0\.5\), 0 0 0 2px rgba\(129, 140, 248, 0\.8\)/,
      'Selected channel avatar must render the required glow ring'
    );

    // 4. Micro-dot status indicator pill
    assert.match(
      pageSrc,
      /width:\s*7,\s*height:\s*7,\s*borderRadius:\s*['"]50%['"]/,
      'Channel card must render micro-dot status indicator'
    );
    assert.match(
      pageSrc,
      /Active Monitoring/,
      'Channel card must display clean Active Monitoring status tag'
    );
  });

  // ── Contract 2: Interactive Channel Toggle Selection / Deselection ──
  await t.test('Contract 2: Channel Profile Toggle Expansion and Deselection Behavior', () => {
    // In handleSelectChannel: clicking an already selected channel must toggle off / deselect
    assert.match(
      pageSrc,
      /const handleSelectChannel = \(channelId: string\) => \{[\s\S]*?if \(selectedChannelId === channelId\) \{[\s\S]*?setSelectedChannelId\(''\);[\s\S]*?localStorage\.removeItem\('last_automation_channel_id'\);[\s\S]*?localStorage\.removeItem\('last_automation_video_id'\);[\s\S]*?setSelectedVideo\(null\);[\s\S]*?return;/,
      'handleSelectChannel must toggle off and return early when selectedChannelId matches channelId'
    );

    // Simulate state machine toggle
    let selectedChannelId = '';
    let selectedVideo = null;
    const localStorageMock = new Map();

    const simulateSelect = (channelId) => {
      if (selectedChannelId === channelId) {
        selectedChannelId = '';
        localStorageMock.delete('last_automation_channel_id');
        localStorageMock.delete('last_automation_video_id');
        selectedVideo = null;
        return;
      }
      selectedChannelId = channelId;
      localStorageMock.set('last_automation_channel_id', channelId);
    };

    // 1. Initial click expands channel
    simulateSelect('channel_alpha');
    assert.equal(selectedChannelId, 'channel_alpha', 'Initial click selects channel');
    assert.equal(localStorageMock.get('last_automation_channel_id'), 'channel_alpha');

    // 2. Second click on same channel deselects and returns to global overview
    simulateSelect('channel_alpha');
    assert.equal(selectedChannelId, '', 'Second click deselects channel and returns to overview');
    assert.equal(localStorageMock.get('last_automation_channel_id'), undefined);
    assert.equal(selectedVideo, null);

    // 3. Clicking another channel transitions selection
    simulateSelect('channel_beta');
    assert.equal(selectedChannelId, 'channel_beta', 'Clicking another channel selects it');
  });

  // ── Contract 3: Direct 1-Click Processing with Channel Defaults ───────────
  await t.test('Contract 3: Direct 1-Click Processing with Channel Defaults', () => {
    // 1. Direct process button on video card with "🚀 Process Video" label
    assert.match(
      pageSrc,
      /<button[\s\S]*?onClick=\{\(e\) => \{[\s\S]*?e\.stopPropagation\(\);[\s\S]*?handleProcessVideoDefaults\(ch\.id, v\);[\s\S]*?\}\}[\s\S]*?>[\s\S]*?🚀 Process Video/,
      'Video card must have a direct "🚀 Process Video" button calling handleProcessVideoDefaults directly'
    );

    // 2. Card click toggles video selection instead of opening an intermediate modal
    assert.match(
      pageSrc,
      /onClick=\{\(\) => \{[\s\S]*?if \(!v\.is_generated_short\) \{[\s\S]*?toggleSelectVideo\(ch\.id, v\);[\s\S]*?\}[\s\S]*?\}\}/,
      'Clicking a video card container toggles selection instead of opening a modal'
    );

    // 3. handleProcessVideoDefaults dispatches video processing with channel defaults
    assert.match(
      pageSrc,
      /const handleProcessVideoDefaults = async \(channelId: string, vid: any\) => \{[\s\S]*?const res = await processChannelVideo\(channelId, \{[\s\S]*?video_id: vid\.id,[\s\S]*?video_title: vid\.title,[\s\S]*?video_url: vid\.url,[\s\S]*?\}\);/,
      'handleProcessVideoDefaults must call processChannelVideo without override questions'
    );
  });

  // ── Contract 4: Deprecated Modal & Question Logic Completely Purged ─────────
  await t.test('Contract 4: Deprecated Question Modal & Framing Overrides Completely Purged', () => {
    // 1. No VideoActionModal import or state in page.tsx
    assert.doesNotMatch(
      pageSrc,
      /import\s+VideoActionModal/,
      'page.tsx must NOT import VideoActionModal'
    );
    assert.doesNotMatch(
      pageSrc,
      /actionModalData/,
      'page.tsx must NOT have actionModalData state'
    );
    assert.doesNotMatch(
      pageSrc,
      /<VideoActionModal/,
      'page.tsx must NOT mount VideoActionModal'
    );

    // 2. No intermediate modal asking "Profile Defaults" vs "Custom Overrides"
    assert.doesNotMatch(
      pageSrc,
      /Profile Defaults[\s\S]*?Custom Overrides/,
      'page.tsx must NOT contain intermediate Profile Defaults vs Custom Overrides questions'
    );

    // 3. VideoActionModal.tsx file must NOT exist
    assert.equal(
      fs.existsSync(modalPath),
      false,
      'VideoActionModal.tsx must be completely deleted/purged'
    );
  });

  // ── Contract 5: Output Short Provenance Protection Guard ─────────────────
  await t.test('Contract 5: ClipForge Output Short Provenance Protection Guard', () => {
    // 1. Checkbox disabled for output shorts
    assert.match(
      pageSrc,
      /<input[\s\S]*?disabled=\{v\.is_generated_short\}/,
      'Video checkbox must be disabled for output Shorts'
    );

    // 2. Process button disabled for output shorts
    assert.match(
      pageSrc,
      /disabled=\{processingVideo === v\.id \|\| v\.is_generated_short\}/,
      'Process Video button must be disabled for output Shorts'
    );

    // 3. Provenance badge rendered
    assert.match(
      pageSrc,
      /🎬 ClipForge Short/,
      'Output Shorts must display the 🎬 ClipForge Short badge'
    );
  });

  // ── Contract 6: Scope & Integrity Guardrails ──────────────────────────
  await t.test('Contract 6: Immutable Protected Files (GamingSelectionModal.tsx & Backups)', () => {
    // 1. Verify GamingSelectionModal.tsx git diff is 0
    const gamingDiff = execSync('git diff clipforge/frontend/components/gaming/GamingSelectionModal.tsx', {
      encoding: 'utf8'
    });
    assert.equal(gamingDiff.trim(), '', 'GamingSelectionModal.tsx must remain completely untouched (0 git diff)');

    // 2. Verify backups/version_3_stable_baseline/ git diff is 0
    const backupDiff = execSync('git diff clipforge/backups/version_3_stable_baseline/', {
      encoding: 'utf8'
    });
    assert.equal(backupDiff.trim(), '', 'version_3_stable_baseline must remain completely untouched (0 git diff)');

    // 3. Verify GamingSelectionModal SHA-256 hash is preserved
    const sha256 = crypto.createHash('sha256').update(protectedSrc).digest('hex');
    assert.equal(sha256, '414152f1b8695897fa05d1eaae8f6a17489ae257e4b76cbc28d5ef1d943d8490');
  });
});
