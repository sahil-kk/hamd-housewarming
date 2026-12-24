import crypto from 'node:crypto';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  getR2Client,
  isValidMediaPathname,
  resolveContentType,
} from '../lib/r2.js';

const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024; // 1 GB max per file

function addRandomSuffix(pathname) {
  const suffix = crypto.randomBytes(6).toString('hex');
  const slash = pathname.lastIndexOf('/');
  const dir = slash >= 0 ? pathname.slice(0, slash + 1) : '';
  const file = slash >= 0 ? pathname.slice(slash + 1) : pathname;
  const dot = file.lastIndexOf('.');
  if (dot > 0) {
    return `${dir}${file.slice(0, dot)}-${suffix}${file.slice(dot)}`;
  }
  return `${dir}${file}-${suffix}`;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }

  try {
    const { client, bucket } = getR2Client();
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};

    const requestedPath = typeof body.pathname === 'string' ? body.pathname : '';
    if (!isValidMediaPathname(requestedPath, { requirePrefix: true })) {
      return res.status(400).json({ error: 'Invalid upload path.' });
    }

    const size = Number(body.size);
    if (Number.isFinite(size) && size > MAX_UPLOAD_BYTES) {
      return res.status(413).json({ error: 'File exceeds the 1 GB upload limit.' });
    }

    const contentType = resolveContentType(
      requestedPath,
      typeof body.contentType === 'string' ? body.contentType : ''
    );
    if (!contentType.startsWith('image/') && !contentType.startsWith('video/')) {
      return res.status(400).json({ error: 'Only image and video uploads are allowed.' });
    }

    const pathname = addRandomSuffix(requestedPath);

    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: pathname,
      ContentType: contentType,
      CacheControl: 'public, max-age=31536000, immutable',
    });

    const uploadUrl = await getSignedUrl(client, command, { expiresIn: 3600 });

    return res.status(200).json({
      uploadUrl,
      pathname,
      contentType,
    });
  } catch (error) {
    const status = error?.statusCode === 503 ? 503 : 500;
    return res.status(status).json({ error: error?.message || 'Failed to prepare upload.' });
  }
}
