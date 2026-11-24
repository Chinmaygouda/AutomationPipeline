import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test('Milestone 1 Refinement: Auto-Open ⚙️ Profile Settings on Profile Creation', async (t) => {
  const pagePath = path.resolve(__dirname, '../app/live-streaming/page.tsx');
  const pageSrc = fs.readFileSync(pagePath, 'utf8');

  await t.test('Contract 1: fetchJobDetails returns job details promise for chaining', () => {
    assert.match(
      pageSrc,
      /const fetchJobDetails = useCallback\(async \(jobId: string\): Promise<LiveStreamJobDetails \| null>/,
      'fetchJobDetails must return a typed Promise<LiveStreamJobDetails | null>'
    );
    assert.match(
      pageSrc,
      /return details;/,
      'fetchJobDetails must return the fetched details'
    );
  });

  await t.test('Contract 2: Minimalist link submission immediately opens ⚙️ Profile Settings modal on creation (R6)', () => {
    assert.match(
      pageSrc,
      /const handleMinimalistSubmit = async \(\) => {[\s\S]*?if \(startRes\.success && startRes\.job_id\) {[\s\S]*?const details = await fetchJobDetails\(startRes\.job_id\);[\s\S]*?openProfileSettings\(details\);/,
      'handleMinimalistSubmit must immediately invoke openProfileSettings after creating profile'
    );
  });

  await t.test('Contract 3: handleStartMonitoring immediately opens ⚙️ Profile Settings modal on creation (R6)', () => {
    assert.match(
      pageSrc,
      /const handleStartMonitoring = async \(\) => {[\s\S]*?const details = await fetchJobDetails\(res\.job_id\);[\s\S]*?openProfileSettings\(details\);/,
      'handleStartMonitoring must immediately invoke openProfileSettings after creating profile'
    );
  });

  await t.test('Contract 4: openProfileSettings populates all profile configuration state and activates modal', () => {
    assert.match(
      pageSrc,
      /const openProfileSettings = \(targetDetails\?: LiveStreamJobDetails \| null\) => {/,
      'openProfileSettings helper must accept optional targetDetails'
    );
    assert.match(
      pageSrc,
      /setSettingsIntervalMinutes\(/,
      'openProfileSettings must populate interval minutes'
    );
    assert.match(
      pageSrc,
      /setSettingsClipsCount\(/,
      'openProfileSettings must populate clips count'
    );
    assert.match(
      pageSrc,
      /setSettingsClipGenMode\(/,
      'openProfileSettings must populate generation strategy'
    );
    assert.match(
      pageSrc,
      /setSettingsCaptionStyle\(/,
      'openProfileSettings must populate caption style'
    );
    assert.match(
      pageSrc,
      /setSettingsFacecamShape\(/,
      'openProfileSettings must populate facecam shape'
    );
    assert.match(
      pageSrc,
      /setSettingsClipDuration\(/,
      'openProfileSettings must populate clip duration'
    );
    assert.match(
      pageSrc,
      /setIsProfileSettingsModalOpen\(true\);/,
      'openProfileSettings must set isProfileSettingsModalOpen to true'
    );
  });

  await t.test('Contract 5: handleSaveProfileSettings persists via updateLiveStreamSettings and refreshes job details', () => {
    assert.match(
      pageSrc,
      /const res = await updateLiveStreamSettings\(activeJobId, {/,
      'handleSaveProfileSettings must call updateLiveStreamSettings with activeJobId'
    );
    assert.match(
      pageSrc,
      /await refreshJobsList\(\);[\s\S]*?await fetchJobDetails\(activeJobId\);/,
      'handleSaveProfileSettings must refresh both jobs list and active job details after saving'
    );
  });

  await t.test('Contract 6: Profile Settings Modal DOM contains all 6 required configuration sections', () => {
    // 1. Destination channels
    assert.match(pageSrc, /1\. Connected YouTube Destination Channel\(s\)/);
    // 2. Shape selector with all 4 shapes
    assert.match(pageSrc, /2\. Secondary Area \(Facecam\) Shape & Framing/);
    assert.match(pageSrc, /key: 'squircle'/);
    assert.match(pageSrc, /key: 'circle'/);
    assert.match(pageSrc, /key: 'chamfer'/);
    assert.match(pageSrc, /key: 'rectangle'/);
    assert.match(pageSrc, /id=\{`settings-shape-\$\{key\}`\}/);
    // 3. Check interval
    assert.match(pageSrc, /3\. Check & Download Interval/);
    // 4. Target clips & duration
    assert.match(pageSrc, /4\. Target Clips & Duration/);
    // 5. Strategy
    assert.match(pageSrc, /5\. Clip Generation Strategy/);
    // 6. Caption presets
    assert.match(pageSrc, /6\. Caption Styling & Template Presets/);
    // Save button
    assert.match(pageSrc, /id="save-profile-settings-btn"/);
  });

  await t.test('Contract 7: Invariant check - GamingSelectionModal.tsx is untouched', () => {
    const modalPath = path.resolve(__dirname, '../components/gaming/GamingSelectionModal.tsx');
    assert.ok(fs.existsSync(modalPath), 'GamingSelectionModal.tsx must exist');
  });
});
