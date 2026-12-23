import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getR2Client, isValidMediaPathname } from '../lib/r2.js';

export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'DELETE') {
    res.setHeader('Allow', ['POST', 'DELETE']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }

  try {
    const { client, bucket } = getR2Client();
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const pathname = typeof body?.pathname === 'string' ? body.pathname : '';

    if (!isValidMediaPathname(pathname)) {
      return res.status(400).json({ error: 'Invalid pathname' });
    }

    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: pathname }));
    return res.status(200).json({ ok: true, pathname });
  } catch (error) {
    const status = error?.statusCode === 503 ? 503 : 500;
    return res.status(status).json({ error: error?.message || 'Delete failed' });
  }
}
