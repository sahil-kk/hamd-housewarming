import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  buildPublicObjectUrl,
  getR2Client,
  resolveContentType,
} from '../lib/r2.js';
import {
  ALBUMS_PREFIX,
  ALBUM_REFRESH_INTERVAL_MS,
  fetchGooglePhotosAlbum,
  isValidAlbumKey,
  readBodyToString,
} from '../lib/gphotos.js';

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

async function loadAlbumItems(client, bucket, albumKeys) {
  if (!albumKeys.length) return [];

  const results = await Promise.all(
    albumKeys.map(async (key) => {
      try {
        const obj = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        const text = await readBodyToString(obj.Body);
        let album = JSON.parse(text);

        const lastFetched = new Date(album.fetchedAt || 0).getTime();
        if (album.url && (!Number.isFinite(lastFetched) || Date.now() - lastFetched > ALBUM_REFRESH_INTERVAL_MS)) {
          try {
            const refreshed = await fetchGooglePhotosAlbum(album.url);
            album = {
              ...album,
              resolvedUrl: refreshed.resolvedUrl,
              title: album.label || refreshed.title,
              photos: refreshed.photos,
              fetchedAt: refreshed.fetchedAt,
            };
            await client.send(
              new PutObjectCommand({
                Bucket: bucket,
                Key: key,
                Body: JSON.stringify(album),
                ContentType: 'application/json',
                CacheControl: 'no-store',
              })
            );
          } catch {
            // Keep existing cached photos if Google Photos refresh fails transiently
          }
        }

        const photos = Array.isArray(album.photos) ? album.photos : [];
        return photos.map((photo) => ({
          url: photo.url,
          streamUrl: photo.url,
          thumbUrl: photo.thumbUrl || photo.url,
          pathname: `gphotos:${key}:${photo.id}`,
          kind: 'image',
          source: 'gphotos',
          albumKey: key,
          albumTitle: album.label || album.title || 'Google Photos Album',
          uploadedAt: album.uploadedAt || album.fetchedAt,
          name: album.label || album.title || '',
          wish: '',
        }));
      } catch {
        return [];
      }
    })
  );

  return results.flat();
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

    const albumKeys = allObjects
      .map((obj) => obj.Key)
      .filter((key) => key && key.startsWith(ALBUMS_PREFIX) && isValidAlbumKey(key));

    const [directItems, albumItems] = await Promise.all([
      Promise.all(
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
            source: 'r2',
            size: Number.isFinite(obj.Size) ? obj.Size : undefined,
            uploadedAt: obj.LastModified ? new Date(obj.LastModified).toISOString() : undefined,
            name: meta.name,
            wish: meta.wish,
          };
        })
      ),
      loadAlbumItems(client, bucket, albumKeys),
    ]);

    const items = directItems.concat(albumItems);
    return res.status(200).json({ count: items.length, items });
  } catch (error) {
    const status = error?.statusCode === 503 ? 503 : 500;
    return res.status(status).json({ error: error?.message || 'Failed to load media', items: [] });
  }
}
