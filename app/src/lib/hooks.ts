import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type { AppSettings, StreamerCreate, StreamerUpdate } from "./types";

export const keys = {
  overview: ["overview"] as const,
  streamer: (id: number) => ["streamer", id] as const,
  clips: (id: number) => ["clips", id] as const,
  settings: ["settings"] as const,
  secrets: ["secrets"] as const,
  logs: (p: object) => ["logs", p] as const,
  system: ["system"] as const,
};

export const useOverview = () =>
  useQuery({ queryKey: keys.overview, queryFn: api.overview, refetchInterval: 5000 });

export const useStreamer = (id: number) =>
  useQuery({ queryKey: keys.streamer(id), queryFn: () => api.streamer(id), refetchInterval: 5000 });

export const useClips = (id: number) => useQuery({ queryKey: keys.clips(id), queryFn: () => api.clips(id) });

export const useSettings = () => useQuery({ queryKey: keys.settings, queryFn: api.settings });
export const useSecrets = () => useQuery({ queryKey: keys.secrets, queryFn: api.secrets });

export const useLogs = (p: { streamer_id?: number; min_level?: string; limit?: number }) =>
  useQuery({ queryKey: keys.logs(p), queryFn: () => api.logs(p), refetchInterval: 3000 });

export const useSystem = (enabled: boolean) =>
  useQuery({ queryKey: keys.system, queryFn: api.system, refetchInterval: 2000, enabled });

function useInvalidateStreamers() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: keys.overview });
    qc.invalidateQueries({ queryKey: ["streamer"] });
  };
}

export function useCreateStreamer() {
  const invalidate = useInvalidateStreamers();
  return useMutation({ mutationFn: (d: StreamerCreate) => api.createStreamer(d), onSuccess: invalidate });
}

export function useUpdateStreamer(id: number) {
  const invalidate = useInvalidateStreamers();
  return useMutation({ mutationFn: (d: StreamerUpdate) => api.updateStreamer(id, d), onSuccess: invalidate });
}

export function useDeleteStreamer() {
  const invalidate = useInvalidateStreamers();
  return useMutation({ mutationFn: (id: number) => api.deleteStreamer(id), onSuccess: invalidate });
}

export function useSaveSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (d: AppSettings) => api.saveSettings(d),
    onSuccess: (data) => {
      qc.setQueryData(keys.settings, data);
      qc.invalidateQueries({ queryKey: keys.overview });
    },
  });
}

export function useSecretMutations() {
  const qc = useQueryClient();
  const done = () => {
    qc.invalidateQueries({ queryKey: keys.secrets });
    qc.invalidateQueries({ queryKey: keys.overview });
    qc.invalidateQueries({ queryKey: ["streamer"] });
  };
  return {
    set: useMutation({ mutationFn: (v: { name: string; value: string }) => api.setSecret(v.name, v.value), onSuccess: done }),
    remove: useMutation({ mutationFn: (name: string) => api.deleteSecret(name), onSuccess: done }),
  };
}

export function useKillProcess() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (pid: number) => api.killProcess(pid),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.system }),
  });
}

// ---------- ролики, публикации, аккаунты ----------

function useInvalidateClips() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["clips"] });
    qc.invalidateQueries({ queryKey: ["publications"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
    qc.invalidateQueries({ queryKey: keys.overview });
    qc.invalidateQueries({ queryKey: ["streamer"] });
  };
}

export const useClipsLive = (id: number) =>
  useQuery({ queryKey: keys.clips(id), queryFn: () => api.clips(id), refetchInterval: 4000 });

export function useImportClip(streamerId: number) {
  const inv = useInvalidateClips();
  return useMutation({ mutationFn: (f: File) => api.importClip(streamerId, f), onSuccess: inv });
}

export function useClipActions() {
  const inv = useInvalidateClips();
  return {
    update: useMutation({
      mutationFn: (v: { id: number; data: Parameters<typeof api.updateClip>[1] }) => api.updateClip(v.id, v.data),
      onSuccess: inv,
    }),
    remove: useMutation({ mutationFn: (id: number) => api.deleteClip(id), onSuccess: inv }),
    publish: useMutation({
      mutationFn: (v: { id: number; data: Parameters<typeof api.publishClip>[1] }) => api.publishClip(v.id, v.data),
      onSuccess: inv,
    }),
    unschedule: useMutation({ mutationFn: (id: number) => api.unscheduleClip(id), onSuccess: inv }),
  };
}

export const usePublications = (view: "queue" | "history" | "failed", streamerId?: number) =>
  useQuery({
    queryKey: ["publications", view, streamerId],
    queryFn: () => api.publications(view, streamerId),
    refetchInterval: view === "queue" ? 2500 : 10000,
  });

export function usePublicationActions() {
  const inv = useInvalidateClips();
  return {
    cancel: useMutation({ mutationFn: (id: number) => api.cancelPublication(id), onSuccess: inv }),
    retry: useMutation({ mutationFn: (id: number) => api.retryPublication(id), onSuccess: inv }),
  };
}

export const useDashboard = () => useQuery({ queryKey: ["dashboard"], queryFn: api.dashboard, refetchInterval: 5000 });

export const useAccounts = () => useQuery({ queryKey: ["accounts"], queryFn: api.accounts, refetchInterval: 15000 });
export const useTikTokSetup = () => useQuery({ queryKey: ["tiktok-setup"], queryFn: api.tiktokSetup });

export function useAccountActions() {
  const qc = useQueryClient();
  const inv = () => {
    qc.invalidateQueries({ queryKey: ["accounts"] });
    qc.invalidateQueries({ queryKey: keys.overview });
    qc.invalidateQueries({ queryKey: ["streamer"] });
  };
  return {
    update: useMutation({
      mutationFn: (v: { id: number; settings: Parameters<typeof api.updateAccount>[1] }) => api.updateAccount(v.id, v.settings),
      onSuccess: inv,
    }),
    check: useMutation({ mutationFn: (id: number) => api.checkAccount(id), onSuccess: inv }),
    remove: useMutation({ mutationFn: (id: number) => api.deleteAccount(id), onSuccess: inv }),
  };
}

export function useSetStreamerAccounts(streamerId: number) {
  const inv = useInvalidateStreamers();
  return useMutation({ mutationFn: (ids: number[]) => api.setStreamerAccounts(streamerId, ids), onSuccess: inv });
}
