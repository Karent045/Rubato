import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Storage } from './index.js';

export class LocalStorage implements Storage {
  constructor(private root: string) { fs.mkdirSync(root, { recursive: true }); }
  private p(key: string) {
    const full = path.resolve(this.root, key);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new Error('invalid key');
    return full;
  }
  async put(key: string, filePath: string) {
    await fsp.mkdir(path.dirname(this.p(key)), { recursive: true });
    await fsp.copyFile(filePath, this.p(key));
  }
  async putBuffer(key: string, buf: Buffer) {
    await fsp.mkdir(path.dirname(this.p(key)), { recursive: true });
    await fsp.writeFile(this.p(key), buf);
  }
  async stat(key: string) {
    try { const s = await fsp.stat(this.p(key)); return { size: s.size }; } catch { return null; }
  }
  async stream(key: string, range?: { start: number; end: number }) {
    await fsp.access(this.p(key)); // missing file -> rejected promise instead of an async stream error
    return fs.createReadStream(this.p(key), range ? { start: range.start, end: range.end } : undefined);
  }
  async delete(key: string) { await fsp.rm(this.p(key), { force: true }); }
  async usage() {
    let bytes = 0, objects = 0;
    const walk = async (d: string) => {
      for (const e of await fsp.readdir(d, { withFileTypes: true })) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) await walk(f); else { bytes += (await fsp.stat(f)).size; objects++; }
      }
    };
    await walk(this.root);
    return { bytes, objects };
  }
}
