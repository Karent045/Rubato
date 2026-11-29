export type Visibility = 'private' | 'unlisted' | 'public';
export interface ShareLinks { telegram: string; bot: string; web: string }
export interface Track {
  id: string; title: string; artist: string; album: string | null; genre: string | null; mood: string | null;
  duration_ms: number; format: string | null; size_bytes: number; bitrate: number | null;
  kind: 'audio' | 'embed'; source: string; source_url: string | null; embed: { embed_url?: string; widget_url?: string; provider: string; author_url?: string; is_playlist?: boolean; preview_only?: boolean } | null;
  visibility: Visibility; allow_save: boolean; status: 'processing' | 'ready' | 'failed' | 'removed'; error: string | null;
  rights_confirmed: boolean; peaks: number[] | null; play_count: number; created_at: string;
  cover_url: string | null; stream_url: string | null; has_lyrics: boolean; has_synced_lyrics: boolean;
  owner: { id: number; name: string | null; username: string | null }; is_owner: boolean; is_favorite: boolean; in_library: boolean;
  can_save: boolean; position?: number; entry_id?: number; added_at?: string; share: ShareLinks | null;
  played_at?: string;
  is_catalog?: boolean;
  license?: { name: string; url: string | null; attribution: string | null; provider: string | null } | null;
}
export interface Playlist {
  id: string; title: string; description: string | null; visibility: Visibility; kind: 'playlist' | 'collection'; mood: string | null;
  cover_url: string | null; has_custom_cover: boolean; mini_covers: (string | null)[]; track_count: number; duration_ms: number;
  play_count: number; owner: { id: number; name: string | null }; is_owner: boolean; created_at: string; updated_at: string; share: ShareLinks;
  tracks?: Track[];
}
export interface Mood { id: string; title: string; subtitle: string; colors: [string, string]; emoji?: string; covers?: (string | null)[]; count?: number }
export interface Me {
  subscription?: { required: boolean; subscribed: boolean; channel: string | null; url: string | null };
  id: number; tg_id: number; name: string; first_name: string; username: string | null; bio: string | null; avatar_url: string | null;
  privacy: { profile_public: boolean; show_activity: boolean; show_history: boolean; show_favorites: boolean; links_public?: boolean };
  prefs: { crossfade_sec?: number; radio?: boolean; volume?: number; background?: string; bg_dim?: number; bg_motion?: boolean };
  storage_bytes: number; created_at: string;
  counts: { library: number; uploads: number; playlists: number; favorites: number; listened_ms: number };
  share: ShareLinks;
}
export interface LyricLine { t: number; text: string; words?: { t: number; w: string }[] }
