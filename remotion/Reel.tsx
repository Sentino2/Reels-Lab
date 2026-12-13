import React, { useMemo } from 'react';
import { AbsoluteFill, Sequence, interpolate, useCurrentFrame } from 'remotion';
import { ReelProps } from '../shared/types';
import { MediaLayer } from './components/MediaLayer';
import { TextLayer } from './components/TextLayer';

export const Reel: React.FC<ReelProps> = (props) => {
  const { segments, media, genome, loopToStart, durationInFrames } = props;
  const frame = useCurrentFrame();
  const byId = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  const first = segments[0];

  return (
    <AbsoluteFill style={{ background: '#000' }}>
      {segments.map((seg, i) => (
        <Sequence key={i} from={seg.from} durationInFrames={seg.duration} name={`${seg.label}`}>
          {seg.role === 'before' ? (
            <MediaLayer seg={seg} media={byId} punch={false} split="left" />
          ) : (
            <MediaLayer seg={seg} media={byId} punch={i === 0 && genome.open === 'motion-punch'} />
          )}
          {seg.role === 'open' && genome.open === 'text-card' ? <AbsoluteFill style={{ background: 'rgba(0,0,0,.82)' }} /> : null}
          <TextLayer seg={seg} style={genome.textStyle} />
        </Sequence>
      ))}

      {/* loop structure: last 12 frames dissolve into the first shot so the replay is seamless */}
      {loopToStart && first ? (
        <Sequence from={durationInFrames - 12} durationInFrames={12} name="Loop seam">
          <AbsoluteFill style={{ opacity: interpolate(frame, [durationInFrames - 12, durationInFrames - 1], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) }}>
            <MediaLayer seg={{ ...first, from: 0, duration: 12 }} media={byId} punch={false} />
          </AbsoluteFill>
        </Sequence>
      ) : null}
    </AbsoluteFill>
  );
};
