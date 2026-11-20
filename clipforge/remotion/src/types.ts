export interface WordTiming {
  word: string;
  start: number; // in seconds
  end: number;   // in seconds
}

export interface CaptionBlock {
  id?: string;
  start: number; // in seconds
  end: number;   // in seconds
  text: string;
  words?: WordTiming[];
}

export type RemotionPresetStyle = 'submagic' | 'karaoke' | 'newsroom' | 'glitch';

export interface CaptionsCompositionProps {
  blocks: CaptionBlock[];
  presetStyle?: RemotionPresetStyle;
  videoSrc?: string;
}
