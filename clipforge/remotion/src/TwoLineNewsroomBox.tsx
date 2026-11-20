import React from 'react';
import { WordTiming } from './types';

interface TwoLineNewsroomBoxProps {
  words: WordTiming[];
  activeWordIndex: number;
}

export const TwoLineNewsroomBox: React.FC<TwoLineNewsroomBoxProps> = ({ words, activeWordIndex }) => {
  return (
    <div
      style={{
        display: 'inline-flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '12px',
        maxWidth: '820px',
        background: 'rgba(0, 0, 0, 0.85)',
        backdropFilter: 'blur(10px)',
        border: '1px solid rgba(255, 255, 255, 0.15)',
        borderRadius: '16px',
        padding: '18px 28px',
        boxShadow: '0 10px 30px rgba(0, 0, 0, 0.7)',
      }}
    >
      {words.map((w, idx) => {
        const isActive = idx === activeWordIndex;
        return (
          <span
            key={idx}
            style={{
              fontFamily: "'Archivo Black', 'Montserrat', sans-serif",
              fontSize: '48px',
              fontWeight: 900,
              textTransform: 'uppercase',
              color: isActive ? '#000000' : '#FFFFFF',
              background: isActive ? '#F59E0B' : 'transparent',
              padding: isActive ? '4px 12px' : '4px 2px',
              borderRadius: isActive ? '6px' : '0px',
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
