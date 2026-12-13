import React, { useMemo } from 'react';
import { AbsoluteFill, Audio, Sequence, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { FPS, ReelProps } from '../shared/types';
import { MediaLayer } from './components/MediaLayer';
import { TextLayer } from './components/TextLayer';
import { WordPop } from './components/WordPop';

export const Reel: React.FC<ReelProps> = (props) => {
  const { segments, media, genome, loopToStart, durationInFrames, voiceFile } = props;
  const frame = useCurrentFrame();
  const byId = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  const first = segments[0];
  const wordPop = genome.captions === 'word-pop';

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
          {wordPop && seg.words?.length ? <WordPop seg={seg} shot={byId.get(seg.media[0])} /> : <TextLayer seg={seg} style={genome.textStyle} />}
          {voiceFile && seg.voice ? (
            <Audio src={staticFile(voiceFile)} startFrom={Math.round(seg.voice.from * FPS)} endAt={Math.round(seg.voice.to * FPS) + 2} />
          ) : null}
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
