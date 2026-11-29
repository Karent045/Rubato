'use client';
import { PageTitle } from '@/components/ui';
import { MusicImport } from '@/components/MusicImport';

export default function ImportPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <PageTitle title="Перенос музыки" subtitle="Плейлисты и треки из Spotify — в вашу медиатеку Rubato" />
      <MusicImport />
    </div>
  );
}
