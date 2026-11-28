'use client';
import type { ComponentType } from 'react';
import { useApi } from '@/lib/api';
import { AuroraBg, CoverBg, EmberBg, MediaBg, PulseBg, RainBg, SilkBg, StardustBg, StillBg, VinylBg, SakuraBg, StarTrailsBg, AshBg, FilmBg, RedMoonBg, GlitchBg } from './builtins';
import type { BgProps } from './useLoop';

export interface BgDef { id: string; title: string; hint: string; reactive?: boolean; Component: ComponentType<BgProps> }

export const BUILTIN: BgDef[] = [
  { id: 'ember', title: 'Тлеющие угли', hint: 'Мягкое бордовое свечение', Component: EmberBg },
  { id: 'cover', title: 'Под обложку', hint: 'Цвета играющего трека', reactive: true, Component: CoverBg },
  { id: 'aurora', title: 'Северное сияние', hint: 'Ленты света, дышат с музыкой', reactive: true, Component: AuroraBg },
  { id: 'pulse', title: 'Пульс', hint: 'Кольца на каждый бит', reactive: true, Component: PulseBg },
  { id: 'stardust', title: 'Звёздная пыль', hint: 'Искры растут под басы', reactive: true, Component: StardustBg },
  { id: 'rain', title: 'Неоновый дождь', hint: 'Ускоряется в такт', reactive: true, Component: RainBg },
  { id: 'vinyl', title: 'Винил', hint: 'Пластинка крутится, пока играет', reactive: true, Component: VinylBg },
  { id: 'sakura', title: 'Сакура ночью', hint: 'Лепестки падают в темноте', reactive: true, Component: SakuraBg },
  { id: 'startrails', title: 'Звёздные треки', hint: 'Небо вращается над травой', reactive: true, Component: StarTrailsBg },
  { id: 'redmoon', title: 'Красная луна', hint: 'Силуэт под кровавой луной', reactive: true, Component: RedMoonBg },
  { id: 'glitch', title: 'Глитч', hint: 'Помехи с красным сдвигом', reactive: true, Component: GlitchBg },
  { id: 'ash', title: 'Пепел', hint: 'Медленный серый снег и зерно', Component: AshBg },
  { id: 'film', title: 'Старая плёнка', hint: 'Царапины, мерцание, виньетка', Component: FilmBg },
  { id: 'silk', title: 'Шёлк', hint: 'Медленный жидкий градиент', Component: SilkBg },
  { id: 'still', title: 'Тихий', hint: 'Без анимации, бережёт батарею', Component: StillBg },
];

export interface CustomBg { id: string; title: string; kind: 'video' | 'image'; url: string; poster?: string | null; personal?: boolean }

/**
 * Custom backgrounds come from two places:
 *  - uploaded by an admin in /admin → «Фоны» (stored in object storage);
 *  - files placed in web/public/backgrounds/ and listed in manifest.json (shipped with the app).
 */
export function useCustomBackgrounds(): CustomBg[] {
  const { data: fromApi } = useApi<CustomBg[]>('/api/backgrounds');
  const { data: mine } = useApi<CustomBg[]>('/api/me/backgrounds');
  const { data: fromFiles } = useApi<CustomBg[]>('/backgrounds/manifest.json');
  const files = (Array.isArray(fromFiles) ? fromFiles : []).map((b) => ({ ...b, id: `file:${b.id}`, url: `/backgrounds/${b.url}`, poster: b.poster ? `/backgrounds/${b.poster}` : null }));
  return [...(Array.isArray(mine) ? mine : []), ...files, ...(fromApi ?? [])];
}

export function renderBackground(id: string, custom: CustomBg[], props: BgProps) {
  const c = custom.find((b) => b.id === id);
  if (c) return <MediaBg kind={c.kind} url={c.url} poster={c.poster} {...props} />;
  const def = BUILTIN.find((b) => b.id === id) ?? BUILTIN[0];
  return <def.Component {...props} />;
}
