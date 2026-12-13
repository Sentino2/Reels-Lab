import React from 'react';
import { AbsoluteFill, Img, OffthreadVideo, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { MediaItem, Segment } from '../../shared/types';

/** Cuts between the segment's media every `cutEvery` frames. Photos get a slow Ken Burns push. */
export const MediaLayer: React.FC<{ seg: Segment; media: Map<string, MediaItem>; punch: boolean; split?: 'left' | 'right' }> = ({ seg, media, punch, split }) => {
  const frame = useCurrentFrame();
  const shot = Math.min(seg.media.length - 1, Math.floor(frame / seg.cutEvery));
  const local = frame - shot * seg.cutEvery;
  const item = media.get(seg.media[shot]);
  if (!item) return <AbsoluteFill style={{ background: '#111' }} />;

  const shotLen = Math.min(seg.cutEvery, seg.duration - shot * seg.cutEvery);
  const dir = shot % 2 === 0 ? 1 : -1;
  const kb = interpolate(local, [0, shotLen], [1.06, 1.16], { extrapolateRight: 'clamp' });
  const pan = interpolate(local, [0, shotLen], [0, 30 * dir], { extrapolateRight: 'clamp' });
  // motion-punch: the first frame is already moving (a fast push-in), never a static face
  const p = punch && shot === 0 ? interpolate(frame, [0, 9], [1.35, 1], { extrapolateRight: 'clamp' }) : 1;
  const scale = (item.kind === 'image' ? kb : 1.02) * p;

  const style: React.CSSProperties = {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    transform: `scale(${scale}) translateX(${item.kind === 'image' ? pan : 0}px)`,
  };
  const startFrom = item.kind === 'video' && item.duration ? Math.floor(((shot * 7.3) % Math.max(1, item.duration - shotLen / 30)) * 30) : 0;

  return (
    <AbsoluteFill style={{ overflow: 'hidden', background: '#000', clipPath: split === 'left' ? 'inset(0 50% 0 0)' : split === 'right' ? 'inset(0 0 0 50%)' : undefined }}>
      {item.kind === 'image' ? (
        <Img src={staticFile(item.src)} style={style} />
      ) : (
        <OffthreadVideo src={staticFile(item.src)} startFrom={startFrom} muted style={style} />
      )}
      {/* legibility scrim behind text */}
      <AbsoluteFill style={{ background: 'linear-gradient(180deg, rgba(0,0,0,.35) 0%, rgba(0,0,0,0) 30%, rgba(0,0,0,0) 55%, rgba(0,0,0,.45) 100%)' }} />
    </AbsoluteFill>
  );
};
