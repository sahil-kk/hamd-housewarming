import { list } from '@vercel/blob';

const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v|3gp)(?:$|\?)/i;
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|heic|heif|avif)(?:$|\?)/i;

function decodeMetaSegment(b64url) {
  if (!b64url || b64url === 'e30') return { name: '', wish: '' };
  try {
    const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(b64, 'base64').toString('utf8');
    const parsed = JSON.parse(json);
    return {
      name: typeof parsed.n === 'string' ? parsed.n.slice(0, 48) : '',
      wish: typeof parsed.m === 'string' ? parsed.m.slice(0, 140) : '',
    };
  } catch {
    return { name: '', wish: '' };
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }

  res.setHeader('Cache-Control', 'no-store, max-age=0');

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(503).json({
      error: 'Vercel Blob storage is not connected yet (missing BLOB_READ_WRITE_TOKEN).',
      items: [],
    });
  }

  try {
    const allBlobs = [];
    let cursor;
    do {
      const page = await list({ prefix: 'evora-wall/', limit: 200, cursor });
      allBlobs.push(...page.blobs);
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor && allBlobs.length < 500);

    const items = allBlobs
      .filter((b) => VIDEO_EXT_RE.test(b.pathname) || IMAGE_EXT_RE.test(b.pathname))
      .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime())
      .map((b) => {
        const parts = b.pathname.split('--');
        const meta = parts.length >= 3 ? decodeMetaSegment(parts[1]) : { name: '', wish: '' };
        return {
          url: `/api/file?pathname=${encodeURIComponent(b.pathname)}`,
          pathname: b.pathname,
          kind: VIDEO_EXT_RE.test(b.pathname) ? 'video' : 'image',
          uploadedAt: b.uploadedAt,
          name: meta.name,
          wish: meta.wish,
        };
      });

    return res.status(200).json({ count: items.length, items });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Failed to load media', items: [] });
  }
}
