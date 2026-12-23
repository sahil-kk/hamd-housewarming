import { Readable } from 'node:stream';
import { GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import {
  getR2Client,
  isValidMediaPathname,
  resolveContentType,
} from '../lib/r2.js';

const CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB per range response (under Vercel's 4.5 MB limit)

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

function getErrorStatus(error) {
  return error?.$metadata?.httpStatusCode || error?.statusCode || 500;
}

function pipeNodeBody(body, req, res) {
  const nodeStream =
    body && typeof body.pipe === 'function' ? body : Readable.fromWeb(body.transformToWebStream());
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
  if (!isValidMediaPathname(pathname)) {
    return res.status(400).json({ error: 'Invalid pathname' });
  }

  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  let r2;
  try {
    r2 = getR2Client();
  } catch (error) {
    return res.status(503).json({ error: error.message });
  }

  const { client, bucket } = r2;

  if (req.method === 'HEAD') {
    try {
      const meta = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: pathname }));
      res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      res.setHeader('Content-Type', resolveContentType(pathname, meta.ContentType));
      res.setHeader('Accept-Ranges', 'bytes');
      if (Number.isFinite(meta.ContentLength)) {
        res.setHeader('Content-Length', String(meta.ContentLength));
      }
      if (meta.ETag) {
        res.setHeader('ETag', meta.ETag);
      }
      return res.status(200).end();
    } catch (error) {
      const status = getErrorStatus(error);
      if (status === 404) return res.status(404).end();
      return res.status(status >= 400 && status < 600 ? status : 500).json({
        error: error?.message || 'Failed to inspect media',
      });
    }
  }

  const parsedRange = parseRangeHeader(req.headers.range);

  try {
    let requestRange;
    if (parsedRange?.invalid) {
      let totalSize = '*';
      try {
        const meta = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: pathname }));
        if (Number.isFinite(meta.ContentLength)) totalSize = String(meta.ContentLength);
      } catch {
        // Leave wildcard
      }
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      return res.status(416).end();
    }

    if (parsedRange?.type === 'suffix') {
      const meta = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: pathname }));
      const totalSize = meta.ContentLength;
      if (!Number.isFinite(totalSize) || totalSize <= 0) {
        res.setHeader('Content-Range', 'bytes */0');
        return res.status(416).end();
      }
      const start = Math.max(0, totalSize - Math.min(parsedRange.suffix, CHUNK_SIZE));
      requestRange = `bytes=${start}-${totalSize - 1}`;
    } else if (parsedRange?.type === 'open' || parsedRange?.type === 'bounded') {
      requestRange = `bytes=${parsedRange.start}-${parsedRange.end}`;
    }

    const result = await client.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: pathname,
        ...(requestRange ? { Range: requestRange } : {}),
      })
    );

    if (!result?.Body) {
      return res.status(404).json({ error: 'Not found' });
    }

    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    res.setHeader('Content-Type', resolveContentType(pathname, result.ContentType));
    res.setHeader('Accept-Ranges', 'bytes');
    if (result.ETag) {
      res.setHeader('ETag', result.ETag);
    }

    if (requestRange && result.ContentRange) {
      res.setHeader('Content-Range', result.ContentRange);
      if (Number.isFinite(result.ContentLength)) {
        res.setHeader('Content-Length', String(result.ContentLength));
      }
      res.status(206);
      return pipeNodeBody(result.Body, req, res);
    }

    if (Number.isFinite(result.ContentLength)) {
      res.setHeader('Content-Length', String(result.ContentLength));
    }
    res.status(200);
    return pipeNodeBody(result.Body, req, res);
  } catch (error) {
    const status = getErrorStatus(error);
    if (status === 416) {
      let totalSize = '*';
      try {
        const meta = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: pathname }));
        if (Number.isFinite(meta.ContentLength)) totalSize = String(meta.ContentLength);
      } catch {
        // Leave wildcard
      }
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      return res.status(416).end();
    }
    if (status === 404) {
      return res.status(404).json({ error: 'Not found' });
    }
    return res.status(status >= 400 && status < 600 ? status : 500).json({
      error: error?.message || 'Failed to read media',
    });
  }
}
