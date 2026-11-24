/**
 * Caption Presets & Resolution Engine for ClipForge
 *
 * Defines the 6 canonical caption style presets:
 * - hormozi: Bold kinetic uppercase with dark pill backing & vibrant yellow/green keyword pop
 * - mrbeast: Heavy slanted impact font with explosive red/yellow contrasting text pop
 * - devin: Clean modern typography with luminous cyan highlight on dark glass pill
 * - neon: Futuristic glowing cyan & dual neon purple/pink glow shadows
 * - bold_stroke: Thick 360° black stroke outline on bold white font for extreme readability
 * - clean_minimal: Subtle & elegant translucent pill subtitles with clean distraction-free styling
 */

export interface CaptionPresetMetadata {
  id: string;
  aliases: string[];
  name: string;
  tag: string;
  description: string;
  accentColor: string;
  badgeBg: string;
  badgeBorder: string;
  sampleText: {
    prefix: string;
    pop: string;
    suffix?: string;
    emoji: string;
  };
}

export const CANONICAL_CAPTION_PRESETS: CaptionPresetMetadata[] = [
  {
    id: 'hormozi',
    aliases: ['hormozi', 'hormozi_bold', 'bold', 'hormozipunch'],
    name: 'Hormozi Bold',
    tag: 'Viral Punch',
    description: 'Bold kinetic uppercase, dark pill backing & vibrant yellow/green keyword pop.',
    accentColor: '#FFE600',
    badgeBg: 'rgba(255, 230, 0, 0.12)',
    badgeBorder: 'rgba(255, 230, 0, 0.35)',
    sampleText: {
      prefix: 'THIS IS ',
      pop: 'INSANE',
      emoji: '🔥',
    },
  },
  {
    id: 'mrbeast',
    aliases: ['mrbeast', 'beast', 'beast_impact', 'dynamic'],
    name: 'MrBeast Dynamic',
    tag: 'High Energy',
    description: 'Heavy slanted impact font with explosive red/yellow contrasting text pop.',
    accentColor: '#FF2A00',
    badgeBg: 'rgba(255, 42, 0, 0.12)',
    badgeBorder: 'rgba(255, 42, 0, 0.35)',
    sampleText: {
      prefix: 'WE WON ',
      pop: '$1,000,000!',
      emoji: '⚡',
    },
  },
  {
    id: 'devin',
    aliases: ['devin', 'devin_minimalist', 'modern'],
    name: 'Devin Modern',
    tag: 'Tech & Crisp',
    description: 'Clean modern typography with luminous cyan highlight on dark glass pill.',
    accentColor: '#38BDF8',
    badgeBg: 'rgba(56, 189, 248, 0.12)',
    badgeBorder: 'rgba(56, 189, 248, 0.35)',
    sampleText: {
      prefix: 'Building the ',
      pop: 'FUTURE',
      emoji: '💎',
    },
  },
  {
    id: 'neon',
    aliases: ['neon', 'cyber_neon', 'cyber', 'neonpulse'],
    name: 'Cyber Neon',
    tag: 'Cyberpunk',
    description: 'Futuristic glowing cyan & dual neon purple/pink glow shadows for night vibes.',
    accentColor: '#00F0FF',
    badgeBg: 'rgba(0, 240, 255, 0.12)',
    badgeBorder: 'rgba(0, 240, 255, 0.35)',
    sampleText: {
      prefix: 'CYBER ',
      pop: 'PULSE',
      emoji: '🔮',
    },
  },
  {
    id: 'bold_stroke',
    aliases: ['bold_stroke', 'heavy_stroke', 'stroke'],
    name: 'Heavy Stroke',
    tag: 'Max Visibility',
    description: 'Thick 360° black stroke outline on bold white font for extreme readability on any video.',
    accentColor: '#FACC15',
    badgeBg: 'rgba(250, 204, 21, 0.12)',
    badgeBorder: 'rgba(250, 204, 21, 0.35)',
    sampleText: {
      prefix: 'HIGH ',
      pop: 'CONTRAST',
      emoji: '🥊',
    },
  },
  {
    id: 'clean_minimal',
    aliases: ['clean_minimal', 'minimal', 'clean_subtitles', 'subtitles'],
    name: 'Clean Subtitles',
    tag: 'Minimalist',
    description: 'Subtle & elegant translucent pill subtitles with clean distraction-free styling.',
    accentColor: '#94A3B8',
    badgeBg: 'rgba(148, 163, 184, 0.12)',
    badgeBorder: 'rgba(148, 163, 184, 0.35)',
    sampleText: {
      prefix: 'Every word counts ',
      pop: 'elegantly',
      emoji: '✨',
    },
  },
];

export const REMOTION_CAPTION_PRESETS: CaptionPresetMetadata[] = [
  {
    id: 'submagic',
    aliases: ['submagic', 'submagic_pill', 'glass_pill', 'pill'],
    name: 'Submagic Glass Pill',
    tag: '✨ Studio React',
    description: 'Frosted glassmorphism pill with luminous cyan border & floating glow shadow.',
    accentColor: '#38BDF8',
    badgeBg: 'rgba(56, 189, 248, 0.15)',
    badgeBorder: 'rgba(56, 189, 248, 0.4)',
    sampleText: {
      prefix: 'NEXT LEVEL ',
      pop: 'CREATIVITY',
      emoji: '✨',
    },
  },
  {
    id: 'karaoke',
    aliases: ['karaoke', 'karaoke_highlighter', 'marker', 'swipe'],
    name: 'Karaoke Swipe',
    tag: '✨ Dynamic Marker',
    description: 'Word-by-word dynamic highlighter marker swiping with authentic yellow gradient fill.',
    accentColor: '#FACC15',
    badgeBg: 'rgba(250, 204, 21, 0.15)',
    badgeBorder: 'rgba(250, 204, 21, 0.4)',
    sampleText: {
      prefix: 'SING IT ',
      pop: 'LOUDER',
      emoji: '🎤',
    },
  },
  {
    id: 'two_line_box',
    aliases: ['two_line_box', 'newsroom', 'box', 'news'],
    name: 'Newsroom Box',
    tag: '✨ Broadcast Pill',
    description: 'Solid charcoal backdrop blur container with high-impact amber highlight pill.',
    accentColor: '#F59E0B',
    badgeBg: 'rgba(245, 158, 11, 0.15)',
    badgeBorder: 'rgba(245, 158, 11, 0.4)',
    sampleText: {
      prefix: 'BREAKING ',
      pop: 'UPDATE',
      emoji: '📰',
    },
  },
  {
    id: 'neon_glitch',
    aliases: ['neon_glitch', 'glitch', 'rgb_split', 'chromatic'],
    name: 'Neon Glitch Split',
    tag: '✨ RGB Split',
    description: 'High-energy Anton font with RGB chromatic aberration split and cybernetic cyan flare.',
    accentColor: '#EC4899',
    badgeBg: 'rgba(236, 72, 153, 0.15)',
    badgeBorder: 'rgba(236, 72, 153, 0.4)',
    sampleText: {
      prefix: 'SYSTEM ',
      pop: 'OVERRIDE',
      emoji: '⚡',
    },
  },
];

/**
 * Resolves any incoming value (including legacy aliases like 'beast' or 'minimal')
 * to one of the canonical or Remotion caption preset IDs.
 */
export function resolveCaptionStyleId(val: string | undefined | null): string {
  if (!val) return 'hormozi';
  const clean = val.toLowerCase().trim();
  if (clean === 'none' || clean === 'disabled' || clean === 'off' || clean === 'false') {
    return 'none';
  }
  for (const preset of CANONICAL_CAPTION_PRESETS) {
    if (preset.id === clean || preset.aliases.includes(clean)) {
      return preset.id;
    }
  }
  for (const preset of REMOTION_CAPTION_PRESETS) {
    if (preset.id === clean || preset.aliases.includes(clean)) {
      return preset.id;
    }
  }
  return 'hormozi';
}

/**
 * Formats a caption style ID into a user-friendly label (e.g. for badges).
 */
export function formatCaptionStyleName(val: string | undefined | null): string {
  if (val && ['none', 'disabled', 'off', 'false'].includes(val.toLowerCase().trim())) {
    return 'No Captions (Disabled)';
  }
  const resolved = resolveCaptionStyleId(val);
  if (resolved === 'none') {
    return 'No Captions (Disabled)';
  }
  const found =
    CANONICAL_CAPTION_PRESETS.find((p) => p.id === resolved) ||
    REMOTION_CAPTION_PRESETS.find((p) => p.id === resolved);
  return found ? found.name : 'Hormozi Bold';
}
