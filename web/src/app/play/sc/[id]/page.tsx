'use client';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { api } from "@/lib/api";
import { Music2 } from "lucide-react";
import { Empty, PageLoader } from '@/components/ui';
import type { Track } from '@/lib/types';

/** A shared catalogue track (from the bot's inline search): becomes a real track, then opens its page. */
export default function PlayCatalogTrack() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<Track>('/api/soundcloud/pick', { body: { sc_id: String(id), save: false } })
      .then((t) => router.replace(`/track/${t.id}`))
      .catch((e) => setErr(e.message ?? 'Трек недоступен'));
  }, [id, router]);
  return err ? <Empty icon={<Music2 className="h-7 w-7" />} title="Трек недоступен" text={err} /> : <PageLoader />;
}
