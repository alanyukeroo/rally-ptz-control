import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

interface Props {
  stream: MediaStream | null;
  overlay?: ReactNode;
  children?: ReactNode;
}

export function VideoPreview({ stream, overlay, children }: Props) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.srcObject = stream;
    if (stream) void video.play().catch(() => {});
  }, [stream]);

  return (
    <div className="video-wrap">
      <video ref={ref} autoPlay playsInline muted />
      {!stream && <div className="video-overlay">{overlay}</div>}
      {children}
    </div>
  );
}
