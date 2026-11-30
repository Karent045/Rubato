// Типы Rubato (перенесены из Karent045/Rubato web/src/lib/types.ts, без админских/игровых полей).

export type Visibility = "private" | "unlisted" | "public";

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  genre: string | null;
  mood: string | null;
  duration_ms: number;
  kind: "audio" | "embed";
  source: string;
  status: "processing" | "ready" | "failed" | "removed";
  peaks: number[] | null;
  play_count: number;
  created_at: string;
  cover_url: string | null;
  stream_url: string | null;
  has_lyrics: boolean;
  has_synced_lyrics: boolean;
  owner: { id: number; name: string | null; username: string | null };
  is_owner: boolean;
  is_favorite: boolean;
  in_library: boolean;
  can_save: boolean;
  played_at?: string;
  is_catalog?: boolean;
  license?: { name: string; url: string | null; attribution: string | null; provider: string | null } | null;
}

export interface Playlist {
  id: string;
  title: string;
  description: string | null;
  visibility: Visibility;
  kind: "playlist" | "collection";
  cover_url: string | null;
  mini_covers: (string | null)[];
  track_count: number;
  duration_ms: number;
  owner: { id: number; name: string | null };
  is_owner: boolean;
  tracks?: Track[];
}

export interface Mood {
  id: string;
  title: string;
  subtitle: string;
  colors: [string, string];
  emoji?: string;
  count?: number;
}

export interface Home {
  user: { name: string; avatar_url: string | null };
  continue: { track: Track; position_ms: number; context: { type: string; id: string | null } } | null;
  recent: Track[];
  popular: Track[];
  fresh: Track[];
  recently_added: Track[];
  recommendations: Track[];
  playlists: Playlist[];
  moods: Mood[];
  catalog?: Track[];
}

export interface LyricLine {
  t: number; // мс
  text: string;
}

export interface MusicStatus {
  server_url: string;
  connected: boolean;
  user: {
    name: string | null;
    username: string | null;
    avatar_url: string | null;
    counts?: { library: number; uploads: number; playlists: number; favorites: number; listened_ms: number };
    prefs?: { crossfade_sec?: number; radio?: boolean; volume?: number };
  } | null;
  error?: string;
}
