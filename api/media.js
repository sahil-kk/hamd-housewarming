import { GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  MEDIA_PREFIX,
  buildPublicObjectUrl,
  getR2Client,
  resolveContentType,
} from '../lib/r2.js';

const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v|3gp)(?:$|\?)/i;
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|heic|heif|avif)(?:$|\?)/i;

const SIGNED_GET_TTL_SECONDS = 6 * 60 * 60; // 6 hours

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

  try {
    const { client, bucket, publicUrl } = getR2Client();

    const allObjects = [];
    let continuationToken;
    do {
      const page = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: MEDIA_PREFIX,
          MaxKeys: 200,
          ContinuationToken: continuationToken,
        })
      );
      if (Array.isArray(page.Contents)) {
        allObjects.push(...page.Contents);
      }
      continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (continuationToken && allObjects.length < 500);

    const mediaObjects = allObjects
      .filter((obj) => obj.Key && (VIDEO_EXT_RE.test(obj.Key) || IMAGE_EXT_RE.test(obj.Key)))
      .sort((a, b) => new Date(b.LastModified || 0).getTime() - new Date(a.LastModified || 0).getTime());

    const items = await Promise.all(
      mediaObjects.map(async (obj) => {
        const key = obj.Key;
        const parts = key.split('--');
        const meta = parts.length >= 3 ? decodeMetaSegment(parts[1]) : { name: '', wish: '' };
        const isVideo = VIDEO_EXT_RE.test(key);
        const proxyUrl = `/api/file?pathname=${encodeURIComponent(key)}`;

        let streamUrl = null;
        if (publicUrl) {
          streamUrl = buildPublicObjectUrl(publicUrl, key);
        } else {
          const cmd = new GetObjectCommand({
            Bucket: bucket,
            Key: key,
            ResponseContentType: resolveContentType(key),
          });
          streamUrl = await getSignedUrl(client, cmd, { expiresIn: SIGNED_GET_TTL_SECONDS });
        }

        return {
          url: proxyUrl,
          streamUrl,
          pathname: key,
          kind: isVideo ? 'video' : 'image',
          size: Number.isFinite(obj.Size) ? obj.Size : undefined,
          uploadedAt: obj.LastModified ? new Date(obj.LastModified).toISOString() : undefined,
          name: meta.name,
          wish: meta.wish,
        };
      })
    );

    return res.status(200).json({ count: items.length, items });
  } catch (error) {
    const status = error?.statusCode === 503 ? 503 : 500;
    return res.status(status).json({ error: error?.message || 'Failed to load media', items: [] });
  }
}
