import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MEDIA_KEY = /^(hero|artworks)\/[A-Za-z0-9._-]+$/;

const CACHE_CONTROL = 'public, max-age=31536000, immutable';

function trimBase(value: string | undefined): string {
  return (value || '').trim().replace(/\/$/, '');
}

function upstreamUrl(key: string): string | null {
  const base = trimBase(process.env.R2_PUBLIC_URL) || trimBase(process.env.R2_CDN_URL);
  if (!base) return null;
  return `${base}/${key}`;
}

function copyHeader(from: Headers, to: Headers, name: string) {
  const value = from.get(name);
  if (value) to.set(name, value);
}

async function proxyMedia(request: NextRequest, keyParts: string[], method: 'GET' | 'HEAD') {
  const key = keyParts.join('/');
  if (!MEDIA_KEY.test(key)) {
    return NextResponse.json(
      { error: 'Not found' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const target = upstreamUrl(key);
  if (!target) {
    return NextResponse.json(
      { error: 'Media origin is not configured' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const headers = new Headers();
  const range = request.headers.get('range');
  if (range) headers.set('Range', range);
  const ifNoneMatch = request.headers.get('if-none-match');
  if (ifNoneMatch) headers.set('If-None-Match', ifNoneMatch);
  const ifRange = request.headers.get('if-range');
  if (ifRange) headers.set('If-Range', ifRange);

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method,
      headers,
      redirect: 'follow',
      cache: 'no-store',
    });
  } catch {
    return NextResponse.json(
      { error: 'Media origin unavailable' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const out = new Headers();
  copyHeader(upstream.headers, out, 'content-type');
  copyHeader(upstream.headers, out, 'content-length');
  copyHeader(upstream.headers, out, 'content-range');
  copyHeader(upstream.headers, out, 'accept-ranges');
  copyHeader(upstream.headers, out, 'etag');
  copyHeader(upstream.headers, out, 'last-modified');
  out.set('Accept-Ranges', 'bytes');
  out.set('Cache-Control', CACHE_CONTROL);
  out.set('CDN-Cache-Control', CACHE_CONTROL);
  out.set('Cloudflare-CDN-Cache-Control', CACHE_CONTROL);
  out.set('X-Content-Type-Options', 'nosniff');

  if (!upstream.ok && upstream.status !== 206) {
    out.set('Cache-Control', 'no-store');
    out.delete('CDN-Cache-Control');
    out.delete('Cloudflare-CDN-Cache-Control');
  }

  return new NextResponse(method === 'HEAD' ? null : upstream.body, {
    status: upstream.status,
    headers: out,
  });
}

export async function GET(
  request: NextRequest,
  { params }: { params: { key: string[] } }
) {
  return proxyMedia(request, params.key, 'GET');
}

export async function HEAD(
  request: NextRequest,
  { params }: { params: { key: string[] } }
) {
  return proxyMedia(request, params.key, 'HEAD');
}
