import sharp from 'sharp';
import { storage } from './storage/index.js';
import { badRequest } from './errors.js';

/** Re-encodes any uploaded image to WebP (strips metadata and any embedded payloads). */
export async function normalizeImage(buf: Buffer, size = 800): Promise<Buffer> {
  try {
    return await sharp(buf, { limitInputPixels: 40_000_000, failOn: 'error' })
      .rotate().resize(size, size, { fit: 'cover', position: 'attention' }).webp({ quality: 84 }).toBuffer();
  } catch {
    throw badRequest('Файл не похож на изображение (поддерживаются JPG, PNG, WebP, GIF, AVIF)');
  }
}

export async function saveImage(key: string, buf: Buffer, size = 800) {
  const out = await normalizeImage(buf, size);
  await storage.putBuffer(key, out, 'image/webp');
  return { key, bytes: out.length };
}

async function load(key: string): Promise<Buffer> {
  const s = await storage.stream(key);
  const chunks: Buffer[] = [];
  for await (const c of s) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks);
}

/** Builds a playlist collage from 1–4 cover keys. */
export async function buildCollage(keys: string[], size = 640): Promise<Buffer> {
  const imgs = await Promise.all(keys.slice(0, 4).map(load));
  const h = size / 2;
  const tile = (b: Buffer, w: number, hh: number) => sharp(b).resize(Math.round(w), Math.round(hh), { fit: 'cover' }).toBuffer();
  let parts: { input: Buffer; left: number; top: number }[];
  if (imgs.length === 1) parts = [{ input: await tile(imgs[0], size, size), left: 0, top: 0 }];
  else if (imgs.length === 2) parts = [
    { input: await tile(imgs[0], h, size), left: 0, top: 0 }, { input: await tile(imgs[1], h, size), left: h, top: 0 }];
  else if (imgs.length === 3) parts = [
    { input: await tile(imgs[0], h, size), left: 0, top: 0 },
    { input: await tile(imgs[1], h, h), left: h, top: 0 }, { input: await tile(imgs[2], h, h), left: h, top: h }];
  else parts = await Promise.all(imgs.map(async (b, i) => ({ input: await tile(b, h, h), left: (i % 2) * h, top: Math.floor(i / 2) * h })));
  return sharp({ create: { width: size, height: size, channels: 3, background: '#120709' } })
    .composite(parts).webp({ quality: 82 }).toBuffer();
}
