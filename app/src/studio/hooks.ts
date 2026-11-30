import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { request } from "../lib/api";
import type { Clip } from "../lib/types";
import type { Banner, FontInfo, Style } from "./types";

const json = (b: unknown) => JSON.stringify(b);

export const studioApi = {
  styles: () => request<Style[]>("/api/studio/styles"),
  createStyle: (s: Omit<Style, "id"> & { id?: string }) => request<Style>("/api/studio/styles", { method: "POST", body: json(s) }),
  updateStyle: (s: Style) => request<Style>(`/api/studio/styles/${s.id}`, { method: "PUT", body: json(s) }),
  deleteStyle: (id: string) => request<void>(`/api/studio/styles/${id}`, { method: "DELETE" }),
  fonts: () => request<FontInfo[]>("/api/studio/fonts"),
  uploadFont: (f: File) => {
    const fd = new FormData();
    fd.append("file", f);
    return request<FontInfo>("/api/studio/fonts", { method: "POST", body: fd });
  },
  banners: () => request<Banner[]>("/api/studio/banners"),
  uploadBanner: (f: File) => {
    const fd = new FormData();
    fd.append("file", f);
    return request<Banner>("/api/studio/banners", { method: "POST", body: fd });
  },
  deleteBanner: (id: number) => request<void>(`/api/studio/banners/${id}`, { method: "DELETE" }),
  caps: () => request<{ ffmpeg: boolean; whisper: boolean }>("/api/studio/capabilities"),
  detectWebcam: (sid: number) =>
    request<{ found: boolean; rect: { x: number; y: number; w: number; h: number } | null; clip_id: number }>(
      `/api/streamers/${sid}/detect-webcam`,
      { method: "POST" },
    ),
  renderClip: (id: number) => request<Clip>(`/api/clips/${id}/render`, { method: "POST" }),
  cancelRender: (id: number) => request<void>(`/api/clips/${id}/render/cancel`, { method: "POST" }),
  renderAll: (sid: number) => request<{ queued: number }>(`/api/streamers/${sid}/render-all`, { method: "POST" }),
};

export const useStyles = () => useQuery({ queryKey: ["studio", "styles"], queryFn: studioApi.styles });
export const useFonts = () => useQuery({ queryKey: ["studio", "fonts"], queryFn: studioApi.fonts });
export const useBanners = () => useQuery({ queryKey: ["studio", "banners"], queryFn: studioApi.banners });
export const useCaps = () => useQuery({ queryKey: ["studio", "caps"], queryFn: studioApi.caps, staleTime: 60_000 });

export function useStudioInvalidate() {
  const qc = useQueryClient();
  return (what: "styles" | "fonts" | "banners") => qc.invalidateQueries({ queryKey: ["studio", what] });
}

export function useRenderActions() {
  const qc = useQueryClient();
  const inv = () => qc.invalidateQueries({ queryKey: ["clips"] });
  return {
    render: useMutation({ mutationFn: studioApi.renderClip, onSuccess: inv }),
    cancel: useMutation({ mutationFn: studioApi.cancelRender, onSuccess: inv }),
    renderAll: useMutation({ mutationFn: studioApi.renderAll, onSuccess: inv }),
    subtitles: useMutation({
      mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) =>
        request<unknown>(`/api/clips/${id}/subtitles`, { method: "POST", body: JSON.stringify({ enabled }) }),
      onSuccess: inv,
    }),
  };
}
