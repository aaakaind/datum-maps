// Vercel Function for DATUM sync. Storage: a private Vercel Blob store connected to the project
// (it provides BLOB_READ_WRITE_TOKEN or OIDC). Without one, it answers 503.
import { get, put, del, BlobPreconditionFailedError } from '@vercel/blob';
import { handle, Conflict } from '../lib/sync-server.mjs';

const configured = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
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
};

async function handler(request) {
  try { return await handle(request, configured() ? blobStore : null); }
  catch (e) { console.error('sync', e); return new Response(JSON.stringify({ error: 'Sync server error' }), { status: 500, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } }); }
}

// Vercel runs a Node.js function with the web Request/Response signature only for this shape;
// a plain default function is treated as (req, res) and never answers.
export default { fetch: handler };
