import { issueSignedToken, list, presignUrl } from '@vercel/blob';

const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v|3gp)(?:$|\?)/i;
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|heic|heif|avif)(?:$|\?)/i;

const TOKEN_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const URL_TTL_MS = 5 * 60 * 60 * 1000; // 5 hours
const REFRESH_BUFFER_MS = 10 * 60 * 1000; // Refresh token 10 min before expiry
const signedTokenCache = new Map();

async function getSignedVideoUrl(pathname) {
  const now = Date.now();
  let token = signedTokenCache.get(pathname);

  if (!token || !Number.isFinite(token.validUntil) || token.validUntil - now < REFRESH_BUFFER_MS) {
    token = await issueSignedToken({
      pathname,
      operations: ['get'],
      validUntil: now + TOKEN_TTL_MS,
    });
    signedTokenCache.set(pathname, token);
  }

  const { presignedUrl } = await presignUrl(token, {
    operation: 'get',
    pathname,
    access: 'private',
    validUntil: Math.min(token.validUntil, now + URL_TTL_MS),
  });
  return presignedUrl;
}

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

    const mediaBlobs = allBlobs
      .filter((b) => VIDEO_EXT_RE.test(b.pathname) || IMAGE_EXT_RE.test(b.pathname))
      .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());

    const activePaths = new Set(mediaBlobs.map((b) => b.pathname));
    for (const cachedPath of signedTokenCache.keys()) {
      if (!activePaths.has(cachedPath)) signedTokenCache.delete(cachedPath);
    }

    const items = await Promise.all(
      mediaBlobs.map(async (b) => {
        const parts = b.pathname.split('--');
        const meta = parts.length >= 3 ? decodeMetaSegment(parts[1]) : { name: '', wish: '' };
        const isVideo = VIDEO_EXT_RE.test(b.pathname);
        const proxyUrl = `/api/file?pathname=${encodeURIComponent(b.pathname)}`;
        const storeAccess = b.url?.includes('.public.blob.')
          ? 'public'
          : b.url?.includes('.private.blob.')
            ? 'private'
            : 'unknown';
        let streamUrl = null;
        let streamStatus = null;
        if (isVideo) {
          if (storeAccess === 'public') {
            streamUrl = b.url;
          } else {
            try {
              streamUrl = await getSignedVideoUrl(b.pathname);
            } catch (err) {
              streamUrl = null;
              const statusMatch = /\b(400|401|402|403|404|429|500|502|503)\b/.exec(String(err?.message || ''));
              streamStatus = statusMatch ? Number(statusMatch[1]) : 'sign_error';
            }
          }
        }
        return {
          url: proxyUrl,
          streamUrl,
          ...(streamStatus ? { streamStatus } : {}),
          storeAccess,
          pathname: b.pathname,
          kind: isVideo ? 'video' : 'image',
          size: Number.isFinite(b.size) ? b.size : undefined,
          uploadedAt: b.uploadedAt,
          name: meta.name,
          wish: meta.wish,
        };
      })
    );

    return res.status(200).json({ count: items.length, items });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Failed to load media', items: [] });
  }
}
