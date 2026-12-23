import { Readable } from 'node:stream';
import { get } from '@vercel/blob';

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', ['GET', 'HEAD']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }

  const pathname = typeof req.query?.pathname === 'string' ? req.query.pathname : '';
  if (!pathname || !pathname.startsWith('evora-wall/')) {
    return res.status(400).json({ error: 'Invalid pathname' });
  }

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(503).json({ error: 'Vercel Blob storage is not configured.' });
  }

  try {
    const result = await get(pathname, { access: 'private' });
    if (!result || result.statusCode !== 200 || !result.stream) {
      return res.status(404).json({ error: 'Not found' });
    }

    res.setHeader('Content-Type', result.blob.contentType || 'application/octet-stream');
    if (result.blob.size) {
      res.setHeader('Content-Length', String(result.blob.size));
    }
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');

    if (req.method === 'HEAD') {
      return res.status(200).end();
    }

    Readable.fromWeb(result.stream).pipe(res);
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Failed to read media' });
  }
}
