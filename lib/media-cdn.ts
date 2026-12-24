/**
 * Rewrite stored R2 URLs onto the bucket's CDN hostname.
 *
 * `*.r2.dev` is a development endpoint: Cloudflare does not cache it.
 * A custom domain on the same bucket is served through the CDN and can
 * honor the object's Cache-Control metadata.
 *
 * Set `R2_CDN_URL` (preferred) or point `R2_PUBLIC_URL` at the custom domain.
 * While the public URL is still `r2.dev`, the hero player uses `/media/...`
 * so the file can be cached with long-lived headers.
 */

function trimBase(value: string | undefined): string {
  return (value || '').trim().replace(/\/$/, '');
}

function hostnameOf(base: string): string | null {
  try {
    return new URL(base).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isR2DevHost(hostname: string): boolean {
  return hostname === 'r2.dev' || hostname.endsWith('.r2.dev');
}

/** CDN origin with no trailing slash, or null when media should stay on the stored URL. */
export function mediaCdnBase(): string | null {
  const explicit = trimBase(process.env.R2_CDN_URL);
  if (explicit) return explicit;

  const publicUrl = trimBase(process.env.R2_PUBLIC_URL);
  const host = publicUrl ? hostnameOf(publicUrl) : null;
  if (publicUrl && host && !isR2DevHost(host)) return publicUrl;
  return null;
}

function isRewritableMediaUrl(url: URL, cdnOrigin: string): boolean {
  if (url.protocol !== 'https:') return false;
  if (url.origin === cdnOrigin) return false;

  const host = url.hostname.toLowerCase();
  if (isR2DevHost(host) || host.endsWith('.r2.cloudflarestorage.com')) return true;

  const publicUrl = trimBase(process.env.R2_PUBLIC_URL);
  if (!publicUrl) return false;
  try {
    return url.origin === new URL(publicUrl).origin;
  } catch {
    return false;
  }
}

const MEDIA_KEY = /^(hero|artworks)\/[A-Za-z0-9._-]+$/;

function r2ObjectKey(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    const publicUrl = trimBase(process.env.R2_PUBLIC_URL);
    const publicOrigin = publicUrl ? new URL(publicUrl).origin : null;
    const allowed =
      isR2DevHost(host) ||
      host.endsWith('.r2.cloudflarestorage.com') ||
      (publicOrigin !== null && parsed.origin === publicOrigin);
    if (!allowed) return null;
    const key = parsed.pathname.replace(/^\//, '');
    return MEDIA_KEY.test(key) ? key : null;
  } catch {
    return null;
  }
}

/**
 * Hero playback URL.
 * Prefer the CDN custom domain. Until that is configured, serve R2 hero files
 * from this origin so the response can carry long-lived cache headers.
 */
export function toHeroPlaybackUrl(url: string): string {
  const raw = url.trim();
  if (!raw || raw.startsWith('/') || raw.startsWith('youtube:')) return raw;

  if (mediaCdnBase()) return toMediaCdnUrl(raw);

  const key = r2ObjectKey(raw);
  if (key && trimBase(process.env.R2_PUBLIC_URL)) return `/media/${key}`;
  return raw;
}

/** Map an R2 object URL to the CDN origin. Local paths and other hosts pass through. */
export function toMediaCdnUrl(url: string): string {
  const raw = url.trim();
  const base = mediaCdnBase();
  if (!raw || !base) return raw;

  let cdn: URL;
  try {
    cdn = new URL(base);
  } catch {
    return raw;
  }

  try {
    const parsed = new URL(raw);
    if (!isRewritableMediaUrl(parsed, cdn.origin)) return raw;
    return `${cdn.origin}${parsed.pathname}${parsed.search}`;
  } catch {
    return raw;
  }
}
