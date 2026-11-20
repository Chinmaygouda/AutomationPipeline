import React from 'react';
import { WordTiming } from './types';

interface KaraokeHighlighterProps {
  words: WordTiming[];
  activeWordIndex: number;
}

export const KaraokeHighlighter: React.FC<KaraokeHighlighterProps> = ({ words, activeWordIndex }) => {
  return (
    <div
      style={{
        display: 'inline-flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '14px',
        maxWidth: '850px',
        padding: '16px',
      }}
    >
      {words.map((w, idx) => {
        const isActive = idx === activeWordIndex;
        return (
          <span
            key={idx}
            style={{
              position: 'relative',
              fontFamily: "'Montserrat', sans-serif",
              fontSize: '50px',
              fontWeight: 800,
              textTransform: 'uppercase',
              color: isActive ? '#000000' : 'rgba(255, 255, 255, 0.45)',
              background: isActive ? '#FFE600' : 'transparent',
              padding: isActive ? '4px 14px' : '4px 2px',
              borderRadius: isActive ? '8px' : '0px',
              boxShadow: isActive ? '0 4px 20px rgba(255, 230, 0, 0.5)' : 'none',
              transform: isActive ? 'scale(1.08)' : 'scale(1)',
              transition: 'all 60ms ease-out',
              display: 'inline-block',
            }}
          >
            {w.word}
          </span>
        );
      })}
    </div>
  );
};
