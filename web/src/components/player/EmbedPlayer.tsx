'use client';
import { ExternalLink } from 'lucide-react';
import { usePlayer } from '@/store/player';
import { Sheet } from '../Sheet';

/** TikTok entries play through TikTok's official embed player (no audio extraction). */
export function EmbedPlayer() {
  const t = usePlayer((s) => s.embed);
  const close = usePlayer((s) => s.closeEmbed);
  return (
    <Sheet open={!!t} onClose={close} title={t ? `${t.title}` : ''}>
      {t?.embed?.embed_url && (
        <div className="pb-2">
          <div className="mx-auto aspect-[9/16] max-h-[64dvh] overflow-hidden rounded-3xl bg-black">
            <iframe src={t.embed.embed_url} className="h-full w-full" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowFullScreen title={t.title}
              sandbox="allow-scripts allow-same-origin allow-popups allow-presentation" />
          </div>
          <p className="mt-3 text-center text-xs text-fog">Воспроизведение через официальный плеер TikTok · {t.artist}</p>
          {t.source_url && <a href={t.source_url} target="_blank" rel="noopener noreferrer" className="btn-ghost mt-3 w-full"><ExternalLink className="h-4 w-4" />Открыть в TikTok</a>}
        </div>
      )}
    </Sheet>
  );
}
