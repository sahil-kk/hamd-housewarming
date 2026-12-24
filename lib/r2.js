import { S3Client } from '@aws-sdk/client-s3';

export const MEDIA_PREFIX = 'evora-wall/';

export const MIME_BY_EXT = {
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
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.avif': 'image/avif',
};

export function resolveContentType(pathname, rawContentType) {
  if (rawContentType && rawContentType !== 'application/octet-stream') {
    return rawContentType;
  }
  const lower = String(pathname || '').toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot >= 0 && MIME_BY_EXT[lower.slice(dot)]) {
    return MIME_BY_EXT[lower.slice(dot)];
  }
  return rawContentType || 'application/octet-stream';
}

const SAFE_MEDIA_EXT_RE = /\.(mp4|mov|webm|m4v|3gp|jpe?g|png|webp|gif|heic|heif|avif)$/i;

export function isValidMediaPathname(pathname, { requirePrefix = false } = {}) {
  if (!pathname || typeof pathname !== 'string') return false;
  if (pathname.startsWith('/') || pathname.includes('..') || pathname.includes('\\') || pathname.includes('\0')) {
    return false;
  }
  if (requirePrefix && !pathname.startsWith(MEDIA_PREFIX)) return false;
  return SAFE_MEDIA_EXT_RE.test(pathname);
}

export function getR2Config() {
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const rawEndpoint = (process.env.R2_ENDPOINT || '').trim();
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  let bucket = (process.env.R2_BUCKET || '').trim();
  let endpoint = rawEndpoint;

  // Support pasting the full bucket endpoint (e.g. https://<acct>.r2.cloudflarestorage.com/evora)
  if (endpoint) {
    try {
      const parsed = new URL(endpoint);
      const pathBucket = parsed.pathname.replace(/^\/+|\/+$/g, '');
      if (pathBucket && !bucket) {
        bucket = pathBucket;
      }
      endpoint = parsed.origin;
    } catch {
      // Leave raw endpoint as-is so error surfaces cleanly
    }
  } else if (accountId) {
    endpoint = `https://${accountId}.r2.cloudflarestorage.com`;
  }

  if (!bucket) {
    bucket = 'evora';
  }

  const publicUrl = (process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '');

  const missing = [];
  if (!endpoint) missing.push('R2_ENDPOINT (or R2_ACCOUNT_ID)');
  if (!accessKeyId) missing.push('R2_ACCESS_KEY_ID');
  if (!secretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');

  return {
    configured: missing.length === 0,
    missing,
    endpoint,
    bucket,
    accessKeyId,
    secretAccessKey,
    publicUrl: publicUrl || null,
  };
}

let cachedClient = null;
let cachedClientKey = '';

export function getR2Client() {
  const cfg = getR2Config();
  if (!cfg.configured) {
    const err = new Error(`Cloudflare R2 is not configured (missing: ${cfg.missing.join(', ')}).`);
    err.statusCode = 503;
    throw err;
  }

  const cacheKey = `${cfg.endpoint}|${cfg.accessKeyId}|${cfg.secretAccessKey}`;
  if (!cachedClient || cachedClientKey !== cacheKey) {
    cachedClient = new S3Client({
      region: 'auto',
      endpoint: cfg.endpoint,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
      // Avoid CRC32 checksum query params on browser presigned PUT URLs (R2 compatibility).
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
    cachedClientKey = cacheKey;
  }

  return { client: cachedClient, bucket: cfg.bucket, publicUrl: cfg.publicUrl };
}

export function buildPublicObjectUrl(publicUrl, key) {
  const encodedKey = key
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `${publicUrl}/${encodedKey}`;
}
