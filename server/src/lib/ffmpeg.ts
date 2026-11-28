import { spawn } from 'node:child_process';
import { config } from '../config.js';

function run(bin: string, args: string[], timeoutMs = 10 * 60_000): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = []; let err = '';
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`${bin} timeout`)); }, timeoutMs);
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => { err += d; if (err.length > 20000) err = err.slice(-10000); });
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (code) => {
      clearTimeout(t);
      if (code === 0) resolve({ stdout: Buffer.concat(out), stderr: err });
      else reject(new Error(`${bin} exited ${code}: ${err.split('\n').filter(Boolean).slice(-3).join(' | ')}`));
    });
  });
}

export interface ProbeResult {
  durationMs: number; formatName: string; bitrate?: number;
  audio?: { codec: string; sampleRate?: number; channels?: number };
  hasVideo: boolean; hasCoverArt: boolean; tags: Record<string, string>;
}

export async function probe(file: string): Promise<ProbeResult> {
  const { stdout } = await run(config.FFPROBE_PATH, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], 60_000);
  const j = JSON.parse(stdout.toString());
  const streams: any[] = j.streams ?? [];
  const audio = streams.find((s) => s.codec_type === 'audio');
  const vids = streams.filter((s) => s.codec_type === 'video');
  const cover = vids.find((s) => s.disposition?.attached_pic === 1);
  const realVideo = vids.find((s) => s.disposition?.attached_pic !== 1);
  const tags: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...(audio?.tags ?? {}), ...(j.format?.tags ?? {}) })) tags[k.toLowerCase()] = String(v);
  return {
    durationMs: Math.round(Number(j.format?.duration ?? audio?.duration ?? 0) * 1000),
    formatName: String(j.format?.format_name ?? ''),
    bitrate: j.format?.bit_rate ? Number(j.format.bit_rate) : undefined,
    audio: audio ? { codec: audio.codec_name, sampleRate: Number(audio.sample_rate), channels: audio.channels } : undefined,
    hasVideo: !!realVideo, hasCoverArt: !!cover, tags,
  };
}

/**
 * Produces a playback-ready file. Re-muxing/re-encoding through FFmpeg also strips foreign
 * metadata/payloads, so we never serve the user's original bytes.
 */
export async function toPlayable(input: string, outBase: string, p: ProbeResult): Promise<{ file: string; format: 'mp3' | 'm4a'; mime: string }> {
  const codec = p.audio?.codec;
  const common = ['-y', '-hide_banner', '-i', input, '-map', '0:a:0', '-vn', '-sn', '-dn', '-map_metadata', '-1'];
  if (codec === 'mp3') {
    const file = `${outBase}.mp3`;
    await run(config.FFMPEG_PATH, [...common, '-c:a', 'copy', file]);
    return { file, format: 'mp3', mime: 'audio/mpeg' };
  }
  const file = `${outBase}.m4a`;
  if (codec === 'aac') {
    try {
      await run(config.FFMPEG_PATH, [...common, '-c:a', 'copy', '-movflags', '+faststart', file]);
      return { file, format: 'm4a', mime: 'audio/mp4' };
    } catch { /* fall through to re-encode */ }
  }
  await run(config.FFMPEG_PATH, [...common, '-c:a', 'aac', '-b:a', '256k', '-ac', '2', '-movflags', '+faststart', file]);
  return { file, format: 'm4a', mime: 'audio/mp4' };
}

export async function extractCover(input: string, out: string): Promise<boolean> {
  try {
    await run(config.FFMPEG_PATH, ['-y', '-hide_banner', '-i', input, '-map', '0:v:0', '-frames:v', '1', out], 60_000);
    return true;
  } catch { return false; }
}

/** Grabs a frame from a video (used as a cover when a user uploads their own video). */
export async function videoFrame(input: string, out: string, atSec: number): Promise<boolean> {
  try {
    await run(config.FFMPEG_PATH, ['-y', '-hide_banner', '-ss', String(atSec), '-i', input, '-frames:v', '1', out], 60_000);
    return true;
  } catch { return false; }
}

/** Computes N normalized peaks (0..1) for the waveform seekbar. */
export async function computePeaks(input: string, count = 120): Promise<number[]> {
  const rate = 4000;
  const { stdout } = await run(config.FFMPEG_PATH, ['-hide_banner', '-v', 'error', '-i', input, '-ac', '1', '-ar', String(rate), '-f', 's16le', '-'], 5 * 60_000);
  const samples = new Int16Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 2));
  if (!samples.length) return Array(count).fill(0);
  const bucket = Math.max(1, Math.floor(samples.length / count));
  const peaks: number[] = [];
  for (let i = 0; i < count; i++) {
    let sum = 0; const s = i * bucket; const e = Math.min(samples.length, s + bucket);
    for (let j = s; j < e; j++) sum += samples[j] * samples[j];
    peaks.push(Math.sqrt(sum / Math.max(1, e - s)) / 32768);
  }
  const max = Math.max(...peaks, 1e-6);
  return peaks.map((v) => Math.round((v / max) * 1000) / 1000);
}

/** Animated background: muted, ≤30 s, ≤1280 px, H.264 (plays inline everywhere incl. iOS) + poster frame. */
export async function transcodeBackground(input: string, outMp4: string, posterPng: string) {
  await run(config.FFMPEG_PATH, ['-y', '-hide_banner', '-i', input, '-t', '30', '-an', '-sn',
    // light for phones: longest side ≤ 960 px, easy-to-decode H.264 (Main profile, fastdecode), keyframe every 2 s
    '-vf', "scale='if(gt(iw,ih),min(960,iw),-2)':'if(gt(iw,ih),-2,min(960,ih))':flags=lanczos,fps=30,format=yuv420p",
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-profile:v', 'main', '-tune', 'fastdecode', '-g', '60',
    '-movflags', '+faststart', '-map_metadata', '-1', outMp4], 5 * 60_000);
  await run(config.FFMPEG_PATH, ['-y', '-hide_banner', '-i', outMp4, '-frames:v', '1', posterPng], 60_000);
}
