// The DATUM sync server: keeps one sealed (end-to-end encrypted) copy per sync key.
// It sees only an id, a revision number and ciphertext; see js/sync.js for what devices do.
//
//   GET    /api/sync?id=<64 hex>                        -> {data, rev} | 404
//   PUT    /api/sync?id=…  Bearer <write>  {data, rev}  -> {rev}  (409 {rev} if rev is not the current one)
//   DELETE /api/sync?id=…  Bearer <write>               -> {}     (removes it for good)
//
// The first PUT for an id records SHA-256(write); later writes and deletes must present the
// same write secret. `store` is {get(path) -> {text, etag} | null, put(path, text, {etag|create}), del(path)}.
import { createHash, timingSafeEqual } from 'node:crypto';

export const MAX_BYTES = 256 * 1024;
const ID = /^[0-9a-f]{64}$/, WRITE = /^[0-9a-f]{64}$/, B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, PUT, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '86400' };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...CORS } });
const sha = (s) => createHash('sha256').update(s).digest('hex');
const sameHash = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export class Conflict extends Error {}

export async function handle(request, store) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (!store) return json(503, { error: 'Sync is not set up on this server yet' });
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!ID.test(id)) return json(400, { error: 'Bad sync id' });
  const path = `sync/${id}.json`;
  const auth = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');

  if (request.method === 'GET') {
    const cur = await store.get(path);
    if (!cur) return json(404, { error: 'Nothing synced with this key yet' });
    const d = JSON.parse(cur.text); return json(200, { data: d.data, rev: d.rev });
  }
  if (request.method !== 'PUT' && request.method !== 'DELETE') return json(405, { error: 'Method not allowed' });
  if (!WRITE.test(auth)) return json(401, { error: 'Missing write secret' });
  const cur = await store.get(path), doc = cur && JSON.parse(cur.text);
  if (doc && !sameHash(doc.w, sha(auth))) return json(403, { error: 'Wrong write secret for this id' });

  if (request.method === 'DELETE') { if (cur) await store.del(path); return json(200, {}); }

  const len = +(request.headers.get('content-length') || 0);
  if (len > MAX_BYTES) return json(413, { error: 'Too much data' });
  const text = await request.text();
  if (text.length > MAX_BYTES) return json(413, { error: 'Too much data' });
  let body; try { body = JSON.parse(text); } catch { return json(400, { error: 'Not JSON' }); }
  if (typeof body.data !== 'string' || !body.data || !B64.test(body.data) || !Number.isInteger(body.rev) || body.rev < 0) return json(400, { error: 'Expected {data, rev}' });
  const have = doc ? doc.rev : 0;
  if (body.rev !== have) return json(409, { error: 'Changed by another device', rev: have });
  const next = { v: 1, w: doc ? doc.w : sha(auth), rev: have + 1, data: body.data, at: Date.now() };
  try { await store.put(path, JSON.stringify(next), cur ? { etag: cur.etag } : { create: true }); }
  catch (e) { if (e instanceof Conflict) return json(409, { error: 'Changed by another device', rev: have + 1 }); throw e; }
  return json(200, { rev: next.rev });
}

// An in-memory store with the same rules as the real one (tests and local runs).
export function memoryStore() {
  const m = new Map(); let n = 0;
  return {
    m,
    async get(p) { return m.get(p) || null; },
    async put(p, text, o) { const cur = m.get(p); if (o.create ? cur : (!cur || cur.etag !== o.etag)) throw new Conflict(); m.set(p, { text, etag: 'e' + (++n) }); },
    async del(p) { m.delete(p); },
  };
}
