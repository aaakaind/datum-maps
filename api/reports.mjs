// Vercel Function for DATUM road reports (police, crashes, hazards, jams, construction, closures).
// Storage: the same private Vercel Blob store as sync (BLOB_READ_WRITE_TOKEN or OIDC). Without one,
// it answers 503 and the app shows reports as unavailable. The rules are in lib/reports-server.mjs.
//
// Optional env: REPORTS_SALT (secret for the hashes used for rate limits; without it a salt is
// derived from the Blob token, which is equally secret), CRON_SECRET (Vercel sends it to the daily
// clean-up in vercel.json; when set, only Vercel can start it).
import { createHash } from 'node:crypto';
import { get, put, del, list, BlobPreconditionFailedError } from '@vercel/blob';
import { handle, Conflict } from '../lib/reports-server.mjs';

const configured = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const salt = () => process.env.REPORTS_SALT || createHash('sha256').update('datum-reports:' + (process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID || '')).digest('hex');
const blobStore = {
  async get(path) {
    const r = await get(path, { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return { text: await new Response(r.stream).text(), etag: r.blob.etag };
  },
  async put(path, text, o) {
    try {
      await put(path, text, { access: 'private', contentType: 'application/json', addRandomSuffix: false, cacheControlMaxAge: 60,
        ...(o.create ? { allowOverwrite: false } : { allowOverwrite: true, ifMatch: o.etag }) });
    } catch (e) {
      if (e instanceof BlobPreconditionFailedError || /already exists/i.test(e.message || '')) throw new Conflict();
      throw e;
    }
  },
  async del(path) { await del(path); },
  async list(prefix) {
    const out = []; let cursor;
    do { const r = await list({ prefix, cursor, limit: 1000 }); for (const b of r.blobs) out.push({ path: b.pathname, at: +new Date(b.uploadedAt) }); cursor = r.hasMore ? r.cursor : null; } while (cursor && out.length < 50000);
    return out;
  },
};

async function handler(request) {
  try { return await handle(request, configured() ? blobStore : null, { salt: salt(), cronSecret: process.env.CRON_SECRET || '' }); }
  catch (e) { console.error('reports', e && e.message); return new Response(JSON.stringify({ error: 'Reports server error' }), { status: 500, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } }); }
}

// The web Request/Response shape (see api/sync.mjs).
export default { fetch: handler };
