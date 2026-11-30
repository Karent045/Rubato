import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { request } from "./api";
import type { Clip } from "./types";

export interface LiveInfo {
  live: { title: string; game: string; viewers: number; started_at: string; stream_id: string } | null;
  session: { recording: boolean; kind: string; since: number; bytes: number; segments: number; url: string; chat_messages: number } | null;
  checked_at: string | null;
  error: string | null;
  avatar_url: string | null;
}

export interface StreamItem {
  stream_id: string;
  kind: "live" | "vod" | "import";
  title: string;
  game: string;
  started_at: string;
  duration_s: number;
  segments: number;
  state: "recording" | "analyzing" | "ready" | "error" | "deleted";
  clips: number;
  messages: number;
  error: string | null;
  size_bytes: number;
}

export interface Timeline {
  stream_id: string;
  title: string;
  game: string;
  kind: string;
  started_at: string;
  duration: number;
  step: number;
  chat: (number | null)[];
  audio: (number | null)[];
  score: (number | null)[];
  segments: { id: number; offset: number; duration: number; status: string; file: boolean; error: string | null }[];
  viewer_clips: { t: number; views: number; title: string; url: string }[];
  clips: { id: number; start: number; end: number; score: number; title: string; status: string; origin: string; render_status: string; has_thumbnail: boolean }[];
}

const j = (b: unknown) => JSON.stringify(b);

export const streamsApi = {
  live: (sid: number) => request<LiveInfo>(`/api/streamers/${sid}/live`),
  checkLive: (sid: number) => request<void>(`/api/streamers/${sid}/check-live`, { method: "POST" }),
  stop: (sid: number) => request<void>(`/api/streamers/${sid}/recording/stop`, { method: "POST" }),
  vod: (sid: number, url: string) => request<{ started: boolean }>(`/api/streamers/${sid}/recordings/vod`, { method: "POST", body: j({ url }) }),
  importFile: (sid: number, f: File) => {
    const fd = new FormData();
    fd.append("file", f);
    return request<{ id: number; stream_id: string }>(`/api/streamers/${sid}/recordings/import`, { method: "POST", body: fd });
  },
  streams: (sid: number) => request<StreamItem[]>(`/api/streamers/${sid}/streams`),
  timeline: (sid: number, stream: string) => request<Timeline>(`/api/streamers/${sid}/streams/${encodeURIComponent(stream)}/timeline`),
  clip: (sid: number, stream: string, body: { start: number; end: number; title: string }) =>
    request<Clip>(`/api/streamers/${sid}/streams/${encodeURIComponent(stream)}/clip`, { method: "POST", body: j(body) }),
  remove: (sid: number, stream: string) => request<void>(`/api/streamers/${sid}/streams/${encodeURIComponent(stream)}`, { method: "DELETE" }),
  reanalyze: (rid: number) => request<void>(`/api/recordings/${rid}/reanalyze`, { method: "POST" }),
};

export const useLive = (sid: number) => useQuery({ queryKey: ["live", sid], queryFn: () => streamsApi.live(sid), refetchInterval: 4000 });
export const useStreams = (sid: number) => useQuery({ queryKey: ["streams", sid], queryFn: () => streamsApi.streams(sid), refetchInterval: 5000 });
export const useTimeline = (sid: number, stream: string) =>
  useQuery({ queryKey: ["timeline", sid, stream], queryFn: () => streamsApi.timeline(sid, stream), refetchInterval: 8000 });

export function useStreamActions(sid: number) {
  const qc = useQueryClient();
  const inv = () => {
    qc.invalidateQueries({ queryKey: ["streams", sid] });
    qc.invalidateQueries({ queryKey: ["live", sid] });
    qc.invalidateQueries({ queryKey: ["timeline", sid] });
    qc.invalidateQueries({ queryKey: ["clips"] });
  };
  return {
    vod: useMutation({ mutationFn: (url: string) => streamsApi.vod(sid, url), onSuccess: inv }),
    importFile: useMutation({ mutationFn: (f: File) => streamsApi.importFile(sid, f), onSuccess: inv }),
    stop: useMutation({ mutationFn: () => streamsApi.stop(sid), onSuccess: inv }),
    remove: useMutation({ mutationFn: (stream: string) => streamsApi.remove(sid, stream), onSuccess: inv }),
    clip: useMutation({ mutationFn: (v: { stream: string; start: number; end: number; title: string }) => streamsApi.clip(sid, v.stream, v), onSuccess: inv }),
    reanalyze: useMutation({ mutationFn: (rid: number) => streamsApi.reanalyze(rid), onSuccess: inv }),
  };
}

export const fmtDur = (s: number) => {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
};
export const fmtBytes = (b: number) => (b > 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} ГБ` : `${Math.round(b / 1024 ** 2)} МБ`);
