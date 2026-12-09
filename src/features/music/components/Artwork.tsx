import { useState } from 'react';
import { Disc3 } from 'lucide-react';
import type { BackendTrack, MusicTrack } from '../types';
import { useTrackArtwork } from '../state/MusicContext';

export function Artwork({
  track,
  size = 'md',
  playing = false,
  className = '',
  eager = false,
}: {
  track?: MusicTrack | BackendTrack | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'hero';
  playing?: boolean;
  className?: string;
  eager?: boolean;
}) {
  const url = useTrackArtwork(track);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(url && failedUrl !== url);
  return (
    <div className={`artwork artwork-${size} ${playing ? 'is-playing' : ''} ${className}`} aria-hidden="true">
      {showImage ? (
        <img
          src={url!}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onError={() => setFailedUrl(url)}
        />
      ) : (
        <span className="artwork-fallback">
          <Disc3 size={size === 'hero' ? 62 : size === 'lg' ? 38 : 20} strokeWidth={1.45} />
          {(size === 'lg' || size === 'hero') && <small>STB AUDIO</small>}
        </span>
      )}
      {playing && (
        <span className="mini-bars">
          <i /><i /><i />
        </span>
      )}
    </div>
  );
}
