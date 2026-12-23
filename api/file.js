import { Readable } from 'node:stream';
import { get, head } from '@vercel/blob';

const CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB per range response (under Vercel's 4.5 MB limit)

const MIME_BY_EXT = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.3gp': 'video/3gpp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
};

function resolveContentType(pathname, rawContentType) {
  if (rawContentType && rawContentType !== 'application/octet-stream') {
    return rawContentType;
  }
  const lower = pathname.toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot >= 0 && MIME_BY_EXT[lower.slice(dot)]) {
    return MIME_BY_EXT[lower.slice(dot)];
  }
  return rawContentType || 'application/octet-stream';
}

function parseRangeHeader(rangeHeader) {
  if (!rangeHeader || typeof rangeHeader !== 'string') return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;

  const [, startStr, endStr] = match;
  if (startStr === '' && endStr === '') return null;

  if (startStr === '') {
    const suffix = Number.parseInt(endStr, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return { invalid: true };
    return { type: 'suffix', suffix };
  }

  const start = Number.parseInt(startStr, 10);
  if (!Number.isFinite(start) || start < 0) return { invalid: true };

  if (endStr === '') {
    return { type: 'open', start, end: start + CHUNK_SIZE - 1 };
  }

  const end = Number.parseInt(endStr, 10);
  if (!Number.isFinite(end) || end < start) return { invalid: true };

  return { type: 'bounded', start, end: Math.min(end, start + CHUNK_SIZE - 1) };
}

function isRangeNotSatisfiableError(error) {
  const msg = String(error?.message || '');
  return /\b416\b|range not satisfiable/i.test(msg);
}

function pipeStreamToResponse(webStream, req, res) {
  const nodeStream = Readable.fromWeb(webStream);
  const cleanup = () => {
    if (!nodeStream.destroyed) nodeStream.destroy();
  };
  req.once('aborted', cleanup);
  res.once('close', () => {
    if (!res.writableEnded) cleanup();
  });
  nodeStream.once('error', () => {
    if (!res.headersSent) {
      res.status(502).end();
    } else if (!res.writableEnded) {
      res.end();
    }
  });
  nodeStream.pipe(res);
}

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

  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'HEAD') {
    try {
      const meta = await head(pathname);
      res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      res.setHeader('Content-Type', resolveContentType(pathname, meta.contentType));
      res.setHeader('Accept-Ranges', 'bytes');
      if (Number.isFinite(meta.size)) {
        res.setHeader('Content-Length', String(meta.size));
      }
      if (meta.etag) {
        res.setHeader('ETag', meta.etag);
      }
      return res.status(200).end();
    } catch {
      try {
        const probe = await get(pathname, {
          access: 'private',
          headers: { Range: 'bytes=0-0' },
        });
        if (!probe || probe.statusCode !== 200) {
          return res.status(404).end();
        }
        probe.stream?.cancel?.().catch(() => {});
        res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
        res.setHeader('Content-Type', resolveContentType(pathname, probe.blob.contentType));
        if (probe.blob.etag) res.setHeader('ETag', probe.blob.etag);
        const contentRange = probe.headers.get('content-range');
        const totalMatch = contentRange && /\/(\d+)$/.exec(contentRange);
        if (totalMatch) {
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Content-Length', totalMatch[1]);
        } else if (probe.blob.size) {
          res.setHeader('Accept-Ranges', 'none');
          res.setHeader('Content-Length', String(probe.blob.size));
        }
        return res.status(200).end();
      } catch (error) {
        return res.status(500).json({ error: error.message || 'Failed to inspect media' });
      }
    }
  }

  const parsedRange = parseRangeHeader(req.headers.range);

  try {
    let requestRange = null;

    if (parsedRange?.invalid) {
      let totalSize = '*';
      try {
        const meta = await head(pathname);
        if (Number.isFinite(meta.size)) totalSize = String(meta.size);
      } catch {
        // Leave wildcard
      }
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      return res.status(416).end();
    }

    if (parsedRange?.type === 'suffix') {
      const meta = await head(pathname);
      const totalSize = meta.size;
      if (!Number.isFinite(totalSize) || totalSize <= 0) {
        res.setHeader('Content-Range', 'bytes */0');
        return res.status(416).end();
      }
      const start = Math.max(0, totalSize - Math.min(parsedRange.suffix, CHUNK_SIZE));
      requestRange = `bytes=${start}-${totalSize - 1}`;
    } else if (parsedRange?.type === 'open' || parsedRange?.type === 'bounded') {
      requestRange = `bytes=${parsedRange.start}-${parsedRange.end}`;
    }

    const result = await get(
      pathname,
      requestRange
        ? { access: 'private', headers: { Range: requestRange } }
        : { access: 'private' }
    );

    if (!result || result.statusCode !== 200 || !result.stream) {
      return res.status(404).json({ error: 'Not found' });
    }

    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    res.setHeader('Content-Type', resolveContentType(pathname, result.blob.contentType));
    if (result.blob.etag) {
      res.setHeader('ETag', result.blob.etag);
    }

    const upstreamContentRange = result.headers.get('content-range');
    const upstreamLength = result.headers.get('content-length');

    if (requestRange && upstreamContentRange) {
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Range', upstreamContentRange);
      if (upstreamLength) {
        res.setHeader('Content-Length', upstreamLength);
      }
      res.status(206);
      return pipeStreamToResponse(result.stream, req, res);
    }

    // Either no Range was requested, or upstream ignored Range and returned the full object.
    res.setHeader('Accept-Ranges', requestRange ? 'none' : 'bytes');
    if (upstreamLength || result.blob.size) {
      res.setHeader('Content-Length', upstreamLength || String(result.blob.size));
    }
    res.status(200);
    return pipeStreamToResponse(result.stream, req, res);
  } catch (error) {
    if (isRangeNotSatisfiableError(error)) {
      let totalSize = '*';
      try {
        const meta = await head(pathname);
        if (Number.isFinite(meta.size)) totalSize = String(meta.size);
      } catch {
        // Leave wildcard
      }
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      return res.status(416).end();
    }
    const msg = error?.message || 'Failed to read media';
    const isForbidden = /\b403\b|forbidden/i.test(msg);
    if (isForbidden) {
      let storeAccess = 'unknown';
      try {
        const meta = await head(pathname);
        if (meta?.url?.includes('.public.blob.')) storeAccess = 'public';
        else if (meta?.url?.includes('.private.blob.')) storeAccess = 'private';
      } catch {
        // Ignore diagnostic failure
      }
      return res.status(403).json({
        error: msg,
        storeAccess,
      });
    }
    return res.status(500).json({ error: msg });
  }
}
