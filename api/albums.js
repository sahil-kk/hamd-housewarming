import crypto from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getR2Client } from '../lib/r2.js';
import {
  ALBUMS_PREFIX,
  fetchGooglePhotosAlbum,
  isValidAlbumKey,
  readBodyToString,
} from '../lib/gphotos.js';

function toSummary(key, album) {
  const photos = Array.isArray(album.photos) ? album.photos : [];
  return {
    key,
    url: album.url,
    title: album.label || album.title || 'Google Photos Album',
    photoCount: photos.length,
    coverUrl: photos[0]?.thumbUrl || photos[0]?.url || null,
    uploadedAt: album.uploadedAt || album.fetchedAt,
    fetchedAt: album.fetchedAt,
  };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'DELETE') {
    res.setHeader('Allow', ['GET', 'POST', 'DELETE']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }

  let r2;
  try {
    r2 = getR2Client();
  } catch (error) {
    return res.status(503).json({ error: error.message });
  }

  const { client, bucket } = r2;

  if (req.method === 'GET') {
    try {
      const page = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: ALBUMS_PREFIX,
          MaxKeys: 100,
        })
      );

      const keys = (page.Contents || [])
        .map((obj) => obj.Key)
        .filter((k) => isValidAlbumKey(k));

      const albums = (
        await Promise.all(
          keys.map(async (key) => {
            try {
              const obj = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
              const text = await readBodyToString(obj.Body);
              const parsed = JSON.parse(text);
              return toSummary(key, parsed);
            } catch {
              return null;
            }
          })
        )
      )
        .filter(Boolean)
        .sort((a, b) => new Date(b.uploadedAt || 0).getTime() - new Date(a.uploadedAt || 0).getTime());

      return res.status(200).json({ count: albums.length, albums });
    } catch (error) {
      return res.status(500).json({ error: error?.message || 'Failed to load albums.', albums: [] });
    }
  }

  if (req.method === 'POST') {
    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
      const rawLabel = typeof body.label === 'string' ? body.label.trim().slice(0, 60) : '';

      const fetched = await fetchGooglePhotosAlbum(rawUrl);
      const uploadedAt = new Date().toISOString();
      const key = `${ALBUMS_PREFIX}${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`;

      const record = {
        url: fetched.url,
        resolvedUrl: fetched.resolvedUrl,
        title: rawLabel || fetched.title,
        label: rawLabel || '',
        photos: fetched.photos,
        uploadedAt,
        fetchedAt: fetched.fetchedAt,
      };

      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: JSON.stringify(record),
          ContentType: 'application/json',
          CacheControl: 'no-store',
        })
      );

      return res.status(200).json({ ok: true, album: toSummary(key, record) });
    } catch (error) {
      const msg = error?.message || 'Could not add Google Photos album.';
      const isClientErr = /valid shared Google Photos|No photos found|did not resolve/i.test(msg);
      return res.status(isClientErr ? 400 : 500).json({ error: msg });
    }
  }

  // DELETE
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const key = typeof body.key === 'string' ? body.key : '';
    if (!isValidAlbumKey(key)) {
      return res.status(400).json({ error: 'Invalid album key.' });
    }
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    return res.status(200).json({ ok: true, key });
  } catch (error) {
    return res.status(500).json({ error: error?.message || 'Failed to delete album.' });
  }
}
