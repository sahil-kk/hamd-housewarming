import { del } from '@vercel/blob';

export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'DELETE') {
    res.setHeader('Allow', ['POST', 'DELETE']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(503).json({ error: 'Vercel Blob storage is not configured.' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const pathname = typeof body?.pathname === 'string' ? body.pathname : '';

    if (!pathname || !pathname.startsWith('evora-wall/')) {
      return res.status(400).json({ error: 'Invalid pathname' });
    }

    await del(pathname);
    return res.status(200).json({ ok: true, pathname });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Delete failed' });
  }
}
