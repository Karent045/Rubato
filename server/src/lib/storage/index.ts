import type { Readable } from 'node:stream';
import { config } from '../../config.js';
import { LocalStorage } from './local.js';
import { S3Storage } from './s3.js';

export interface StoredObject { size: number; contentType?: string }
export interface Storage {
  put(key: string, filePath: string, contentType: string): Promise<void>;
  putBuffer(key: string, buf: Buffer, contentType: string): Promise<void>;
  stat(key: string): Promise<StoredObject | null>;
  stream(key: string, range?: { start: number; end: number }): Promise<Readable>;
  /** If the driver can serve directly (presigned URL), returns it. */
  presign?(key: string, ttlSec: number): Promise<string>;
  delete(key: string): Promise<void>;
  usage(): Promise<{ bytes: number; objects: number } | null>;
}

export const storage: Storage = config.STORAGE_DRIVER === 's3' ? new S3Storage() : new LocalStorage(config.STORAGE_DIR);
