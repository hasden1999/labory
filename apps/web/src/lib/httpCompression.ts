import zlib from 'node:zlib';
import { NextResponse } from 'next/server';

const DEFAULT_GZIP_MIN_BYTES = 8 * 1024; // Only compress payloads >= 8 KB

export function acceptsGzipEncoding(request?: Request | null): boolean {
  try {
    const raw = request?.headers?.get('accept-encoding') || '';
    if (!raw) return false;
    const parts = raw.toLowerCase().split(',');
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed === 'gzip') return true;
      if (trimmed.startsWith('gzip;')) {
        const qMatch = trimmed.match(/;\s*q\s*=\s*([0-9.]+)/);
        if (!qMatch) return true;
        const q = Number(qMatch[1]);
        return Number.isFinite(q) && q > 0;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function compressJsonPayloadIfLarge(
  jsonBody: string,
  minBytes: number = DEFAULT_GZIP_MIN_BYTES
): Buffer | null {
  if (!jsonBody) return null;
  const rawBuf = Buffer.from(jsonBody, 'utf8');
  if (rawBuf.length < minBytes) return null;
  try {
    const gz = zlib.gzipSync(rawBuf, { level: 6 });
    return gz.length < rawBuf.length ? gz : null;
  } catch {
    return null;
  }
}

export function buildCachedJsonResponse(
  _request: Request | null | undefined,
  options: {
    jsonBody: string;
    gzipBody?: Buffer | null;
    etag?: string;
    status?: number;
    cacheControl?: string;
  }
): NextResponse {
  const status = options.status ?? 200;
  const cacheControl = options.cacheControl ?? 'private, max-age=0, must-revalidate';
  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl,
  };
  if (options.etag) {
    baseHeaders.ETag = options.etag;
  }

  // IMPORTANT (Next.js 15.5.x): `next/dist/server/send-response.js` explicitly strips
  // `content-encoding`, `content-length`, and `transfer-encoding` (FORBIDDEN_HEADERS) from
  // every App Router NextResponse before piping the body to the Node HTTP response.
  // Returning pre-gzipped binary bytes here therefore delivers raw 0x1f 0x8b bytes without a
  // `Content-Encoding: gzip` header, breaking JSON.parse in browsers and Electron.
  // Always send the uncompressed UTF-8 JSON body and rely on ETag/304 + transport compression.
  return new NextResponse(options.jsonBody, {
    status,
    headers: baseHeaders,
  });
}
