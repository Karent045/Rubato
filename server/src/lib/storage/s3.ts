import fs from 'node:fs';
import type { Readable } from 'node:stream';
import { S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../../config.js';
import type { Storage } from './index.js';

/** Works with AWS S3, Cloudflare R2, MinIO, Supabase Storage (S3 protocol). Bucket must be PRIVATE. */
export class S3Storage implements Storage {
  private s3 = new S3Client({
    region: config.S3_REGION,
    endpoint: config.S3_ENDPOINT || undefined,
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
    credentials: { accessKeyId: config.S3_ACCESS_KEY, secretAccessKey: config.S3_SECRET_KEY },
  });
  private b = config.S3_BUCKET;
  async put(key: string, filePath: string, contentType: string) {
    const size = (await fs.promises.stat(filePath)).size;
    await this.s3.send(new PutObjectCommand({ Bucket: this.b, Key: key, Body: fs.createReadStream(filePath), ContentType: contentType, ContentLength: size }));
  }
  async putBuffer(key: string, buf: Buffer, contentType: string) {
    await this.s3.send(new PutObjectCommand({ Bucket: this.b, Key: key, Body: buf, ContentType: contentType }));
  }
  async stat(key: string) {
    try {
      const r = await this.s3.send(new HeadObjectCommand({ Bucket: this.b, Key: key }));
      return { size: Number(r.ContentLength ?? 0), contentType: r.ContentType };
    } catch { return null; }
  }
  async stream(key: string, range?: { start: number; end: number }) {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: this.b, Key: key, Range: range ? `bytes=${range.start}-${range.end}` : undefined }));
    return r.Body as Readable;
  }
  async presign(key: string, ttlSec: number) {
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.b, Key: key }), { expiresIn: ttlSec });
  }
  async delete(key: string) { await this.s3.send(new DeleteObjectCommand({ Bucket: this.b, Key: key })); }
  async usage() { return null; } // computed from DB (tracks.size_bytes) for S3
}
