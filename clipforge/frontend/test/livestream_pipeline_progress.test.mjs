import test from 'node:test';
import assert from 'node:assert/strict';

export function parseStepProgress(step) {
  if (!step) return null;

  const pctMatch = step.match(/(\d+)%/);
  if (pctMatch) {
    const pct = Math.min(100, Math.max(0, parseInt(pctMatch[1], 10)));
    let detail = '';
    
    // Look for details after the bullet / percentage
    const parts = step.split('•');
    if (parts.length > 1) {
      const after = parts.slice(1).join('•').trim();
      const parenMatch = after.match(/\(([^)]+)\)/);
      const bracketMatch = after.match(/\[([^\]]+)\]/);
      if (parenMatch && bracketMatch) {
        detail = `${parenMatch[1]} • Speed: ${bracketMatch[1]}`;
      } else if (parenMatch) {
        detail = parenMatch[1];
      } else {
        detail = parts[0].trim();
      }
    } else {
      const parenMatch = step.match(/\(([^)]+)\)/);
      detail = parenMatch ? parenMatch[1] : step.trim();
    }
    return { pct, detail };
  }

  const ratioMatch = step.match(/(\d+)\s+of\s+(\d+)/i);
  if (ratioMatch) {
    const current = parseInt(ratioMatch[1], 10);
    const total = parseInt(ratioMatch[2], 10);
    const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((current / total) * 100))) : 0;
    return { pct, detail: `Short ${current} of ${total} processing` };
  }

  return null;
}

export function getActiveStageIndex(step, status) {
  if (status === 'completed') return 6;
  const s = (step || '').toLowerCase();
  if (s.includes('rendering') || s.includes('vertical')) return 5;
  if (s.includes('analyzing') || s.includes('highlights') || s.includes('viral')) return 4;
  if (s.includes('transcribing') || s.includes('speech') || s.includes('audio')) return 3;
  if (s.includes('downloading') || s.includes('footage') || s.includes('capture')) return 2;
  if (s.includes('inspecting') || s.includes('starting')) return 1;
  if (s.includes('waiting') || status === 'waiting') return 6;
  return 1;
}

test('Pipeline Progress: Stage 2 Capture (Download)', () => {
  const step = 'Downloading footage segment (01:57:53 - 02:17:53) • 79% (411.3 MB / ~520.6 MB) [1.01x]';
  const progress = parseStepProgress(step);
  assert.ok(progress !== null);
  assert.equal(progress.pct, 79);
  assert.ok(progress.detail.includes('411.3 MB'));
  assert.ok(progress.detail.includes('1.01x'));
  assert.equal(getActiveStageIndex(step, 'processing'), 2);
});

test('Pipeline Progress: Stage 3 Transcribe (Audio Extraction & AI Speech-to-Text)', () => {
  const step1 = 'Extracting audio track • 10% (FFmpeg MP3)';
  const p1 = parseStepProgress(step1);
  assert.ok(p1 !== null);
  assert.equal(p1.pct, 10);
  assert.equal(p1.detail, 'FFmpeg MP3');
  assert.equal(getActiveStageIndex(step1, 'processing'), 3);

  const step2 = 'Transcribing speech with AI • 50%';
  const p2 = parseStepProgress(step2);
  assert.ok(p2 !== null);
  assert.equal(p2.pct, 50);
  assert.equal(getActiveStageIndex(step2, 'processing'), 3);

  const step3 = 'Transcribing speech (Whisper) • 35% (~120s remaining)';
  const p3 = parseStepProgress(step3);
  assert.ok(p3 !== null);
  assert.equal(p3.pct, 35);
  assert.equal(p3.detail, '~120s remaining');
  assert.equal(getActiveStageIndex(step3, 'processing'), 3);

  const step4 = 'Speech transcription complete • 100% (84 speech segments)';
  const p4 = parseStepProgress(step4);
  assert.ok(p4 !== null);
  assert.equal(p4.pct, 100);
  assert.equal(p4.detail, '84 speech segments');
  assert.equal(getActiveStageIndex(step4, 'processing'), 3);
});

test('Pipeline Progress: Stage 4 Highlights (AI Viral Moments)', () => {
  const step1 = 'AI viral moment detection • 45% (Scanning segment 12/24)';
  const p1 = parseStepProgress(step1);
  assert.ok(p1 !== null);
  assert.equal(p1.pct, 45);
  assert.equal(p1.detail, 'Scanning segment 12/24');
  assert.equal(getActiveStageIndex(step1, 'processing'), 4);

  const step2 = 'AI viral moments selected • 100% (10 clips chosen)';
  const p2 = parseStepProgress(step2);
  assert.ok(p2 !== null);
  assert.equal(p2.pct, 100);
  assert.equal(p2.detail, '10 clips chosen');
  assert.equal(getActiveStageIndex(step2, 'processing'), 4);
});

test('Pipeline Progress: Stage 5 9:16 Shorts (Vertical Reframing)', () => {
  const step1 = 'Rendering 9:16 vertical short 1 of 10 • 10%';
  const p1 = parseStepProgress(step1);
  assert.ok(p1 !== null);
  assert.equal(p1.pct, 10);
  assert.equal(getActiveStageIndex(step1, 'processing'), 5);

  const step2 = 'Rendering 9:16 vertical short 6 of 10...';
  const p2 = parseStepProgress(step2);
  assert.ok(p2 !== null);
  assert.equal(p2.pct, 60);
  assert.equal(p2.detail, 'Short 6 of 10 processing');
  assert.equal(getActiveStageIndex(step2, 'processing'), 5);

  const step3 = 'All 9:16 vertical shorts rendered • 100% (10 shorts created)';
  const p3 = parseStepProgress(step3);
  assert.ok(p3 !== null);
  assert.equal(p3.pct, 100);
  assert.equal(p3.detail, '10 shorts created');
  assert.equal(getActiveStageIndex(step3, 'processing'), 5);
});

test('Pipeline Progress: Stage 6 Library Ready & Completed', () => {
  assert.equal(getActiveStageIndex('Livestream clips ready in library', 'completed'), 6);
  assert.equal(getActiveStageIndex('Waiting for next cycle', 'waiting'), 6);
});
