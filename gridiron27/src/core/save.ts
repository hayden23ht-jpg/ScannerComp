/**
 * Persistence: IndexedDB key/value store (localStorage fallback, then memory) with versioned,
 * checksummed envelopes so corrupted or tampered saves are detected instead of crashing the game.
 */
export const SAVE_VERSION = 1;
export interface Envelope<T> { v: number; at: number; sum: string; data: T }

export function checksum(s: string): string {
  // FNV-1a 32 + length, hex
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0') + s.length.toString(16);
}
export function seal<T>(data: T): Envelope<T> { const json = JSON.stringify(data); return { v: SAVE_VERSION, at: Date.now(), sum: checksum(json), data }; }
export function unseal<T>(env: unknown): { ok: true; data: T } | { ok: false; error: string } {
  if (!env || typeof env !== 'object') return { ok: false, error: 'missing' };
  const e = env as Envelope<T>;
  if (typeof e.v !== 'number' || e.v > SAVE_VERSION) return { ok: false, error: `unsupported version ${e.v}` };
  if (checksum(JSON.stringify(e.data)) !== e.sum) return { ok: false, error: 'checksum mismatch (corrupted save)' };
  return { ok: true, data: e.data };
}

export interface Backend { get(k: string): Promise<unknown>; set(k: string, v: unknown): Promise<void>; del(k: string): Promise<void>; keys(): Promise<string[]> }
export class MemoryBackend implements Backend {
  m = new Map<string, string>();
  async get(k: string) { const v = this.m.get(k); return v === undefined ? undefined : JSON.parse(v); }
  async set(k: string, v: unknown) { this.m.set(k, JSON.stringify(v)); }
  async del(k: string) { this.m.delete(k); }
  async keys() { return [...this.m.keys()]; }
}
class IDBBackend implements Backend {
  private db: Promise<IDBDatabase>;
  constructor() {
    this.db = new Promise((res, rej) => {
      const r = indexedDB.open('gridiron27', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  private async tx(mode: IDBTransactionMode) { return (await this.db).transaction('kv', mode).objectStore('kv'); }
  private wrap<T>(r: IDBRequest<T>) { return new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
  async get(k: string) { return this.wrap((await this.tx('readonly')).get(k)); }
  async set(k: string, v: unknown) { await this.wrap((await this.tx('readwrite')).put(v, k)); }
  async del(k: string) { await this.wrap((await this.tx('readwrite')).delete(k)); }
  async keys() { return (await this.wrap((await this.tx('readonly')).getAllKeys())).map(String); }
}
class LSBackend implements Backend {
  async get(k: string) { const v = localStorage.getItem('g27:' + k); return v ? JSON.parse(v) : undefined; }
  async set(k: string, v: unknown) { localStorage.setItem('g27:' + k, JSON.stringify(v)); }
  async del(k: string) { localStorage.removeItem('g27:' + k); }
  async keys() { return Object.keys(localStorage).filter(k => k.startsWith('g27:')).map(k => k.slice(4)); }
}
export class SaveStore {
  constructor(public backend: Backend) {}
  static async open(): Promise<SaveStore> {
    try { if (typeof indexedDB !== 'undefined') { const b = new IDBBackend(); await b.keys(); return new SaveStore(b); } } catch { /* fall through */ }
    try { if (typeof localStorage !== 'undefined') { localStorage.setItem('g27:probe', '1'); return new SaveStore(new LSBackend()); } } catch { /* fall through */ }
    return new SaveStore(new MemoryBackend());
  }
  async save<T>(key: string, data: T) {
    const env = seal(data);
    await this.backend.set(key, env);
    // keep one rolling backup so a corrupted primary can be recovered
    await this.backend.set(key + '.bak', env);
  }
  async load<T>(key: string): Promise<{ data: T | null; error?: string; recovered?: boolean }> {
    const raw = await this.backend.get(key).catch(() => undefined);
    if (raw === undefined) return { data: null };
    const r = unseal<T>(raw);
    if (r.ok) return { data: r.data };
    const bak = unseal<T>(await this.backend.get(key + '.bak').catch(() => undefined));
    if (bak.ok) return { data: bak.data, error: r.error, recovered: true };
    return { data: null, error: r.error };
  }
  async remove(key: string) { await this.backend.del(key); await this.backend.del(key + '.bak'); }
  async list(prefix: string) { return (await this.backend.keys()).filter(k => k.startsWith(prefix) && !k.endsWith('.bak')); }
}
