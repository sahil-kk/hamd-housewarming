import crypto from 'node:crypto';

export const ALBUMS_PREFIX = 'evora-albums/';
export const ALBUM_REFRESH_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
export const MAX_ALBUM_PHOTOS = 150;

const ALLOWED_GPHOTOS_HOSTS = new Set([
  'photos.app.goo.gl',
  'photos.google.com',
  'goo.gl',
]);

const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 12000;

export function isValidAlbumKey(key) {
  if (!key || typeof key !== 'string') return false;
  if (!key.startsWith(ALBUMS_PREFIX) || !key.endsWith('.json')) return false;
  if (key.includes('..') || key.includes('\\') || key.includes('\0')) return false;
  return true;
}

export function isValidGooglePhotosUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_GPHOTOS_HOSTS.has(host)) return false;
    if (host === 'goo.gl' && !parsed.pathname.startsWith('/photos/')) return false;
    if (host === 'photos.google.com' && !parsed.pathname.startsWith('/share/')) return false;
    return true;
  } catch {
    return false;
  }
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function extractTitle(html) {
  const ogMatch =
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html) ||
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i.exec(html);
  if (ogMatch && ogMatch[1]) {
    const cleaned = decodeHtmlEntities(ogMatch[1])
      .replace(/\s*-\s*Google Photos\s*$/i, '')
      .trim();
    if (cleaned && !/^Google Photos$/i.test(cleaned)) {
      return cleaned.slice(0, 80);
    }
  }
  return 'Google Photos Album';
}

export function extractPhotosFromHtml(html) {
  if (!html || typeof html !== 'string') return [];

  // Unescape JSON-encoded slashes and unicode escapes inside AF_initDataCallback scripts.
  const normalized = html
    .replace(/\\\//g, '/')
    .replace(/\\u003d/gi, '=')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u002f/gi, '/');

  const photoRegex = /https:\/\/lh3\.googleusercontent\.com\/pw\/([A-Za-z0-9_-]{40,})/g;
  const seen = new Set();
  const photos = [];

  let match;
  while ((match = photoRegex.exec(normalized)) !== null) {
    const token = match[1];
    if (seen.has(token)) continue;
    seen.add(token);

    const baseUrl = `https://lh3.googleusercontent.com/pw/${token}`;
    const id = crypto.createHash('sha1').update(token).digest('hex').slice(0, 12);
    photos.push({
      id,
      url: `${baseUrl}=w1920-h1080`,
      thumbUrl: `${baseUrl}=w480-h480-c`,
    });

    if (photos.length >= MAX_ALBUM_PHOTOS) break;
  }

  return photos;
}

async function fetchWithSafeRedirects(startUrl) {
  let currentUrl = startUrl.trim();
  const deadline = Date.now() + FETCH_TIMEOUT_MS;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isValidGooglePhotosUrl(currentUrl)) {
      throw new Error('Link did not resolve to a shared Google Photos album.');
    }

    const remaining = Math.max(1000, deadline - Date.now());
    const response = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(remaining),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error('Google Photos redirect was missing a destination URL.');
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (!response.ok) {
      throw new Error(`Could not load Google Photos album (HTTP ${response.status}).`);
    }

    const html = await response.text();
    return { resolvedUrl: currentUrl, html };
  }

  throw new Error('Too many redirects while opening the Google Photos link.');
}

export async function fetchGooglePhotosAlbum(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!isValidGooglePhotosUrl(trimmed)) {
    throw new Error('Please paste a valid shared Google Photos link (photos.app.goo.gl or photos.google.com/share/...).');
  }

  const { resolvedUrl, html } = await fetchWithSafeRedirects(trimmed);
  const title = extractTitle(html);
  const photos = extractPhotosFromHtml(html);

  if (photos.length === 0) {
    throw new Error(
      'No photos found at that link. Make sure link sharing is enabled on the Google Photos album.'
    );
  }

  return {
    url: trimmed,
    resolvedUrl,
    title,
    photos,
    fetchedAt: new Date().toISOString(),
  };
}

export async function readBodyToString(body) {
  if (!body) return '';
  if (typeof body.transformToString === 'function') {
    return body.transformToString('utf8');
  }
  const chunks = [];
  for await (const chunk of body) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
