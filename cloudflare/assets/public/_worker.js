import { publish, ready, resolveMedia } from '../release.js';

const allowedMethods = 'GET, HEAD, OPTIONS';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Range, ETag',
};

function error(status, headers = {}) {
  return new Response(null, { status, headers: { ...cors, ...headers } });
}

function requestedRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header || '');
  if (!match || (!match[1] && !match[2])) return null;
  const first = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const last = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (first >= size || first > last) return { invalid: true };
  return { offset: first, length: last - first + 1 };
}

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/_publish/')) return publish(request, env, url.pathname.slice(10));
    if (url.pathname.startsWith('/_ready/') && request.method === 'GET') return ready(env.MEDIA, url.pathname.slice(8));
    if (request.method === 'OPTIONS') {
      return error(204, {
        'Access-Control-Allow-Methods': allowedMethods,
        'Access-Control-Allow-Headers': 'Range, If-None-Match, If-Range',
        'Access-Control-Max-Age': '86400',
      });
    }
    if (!['GET', 'HEAD'].includes(request.method)) return error(405, { Allow: allowedMethods });

    let key;
    try {
      key = decodeURIComponent(new URL(request.url).pathname.slice(1));
    } catch {
      return error(400);
    }
    if (!/^releases\/[a-f0-9]{40}\/(?:art|models)\/.+/.test(key) ||
        key.split('/').some(part => !part || part === '.' || part === '..')) return error(404);

    const [, revision, ...parts] = key.split('/');
    key = await resolveMedia(env.MEDIA, revision, parts.join('/'));
    if (!key) return error(404);

    const rangeHeader = request.headers.get('Range');
    const validator = request.headers.get('If-None-Match');
    const cacheUrl = new URL(request.url);
    cacheUrl.search = '';
    const cacheKey = new Request(cacheUrl);
    const plainGet = request.method === 'GET' && !rangeHeader && !validator;
    if (plainGet) {
      const hit = await caches.default.match(cacheKey);
      if (hit) return hit;
    }

    const needsMetadata = request.method === 'HEAD' || rangeHeader || validator;
    let object = needsMetadata ? await env.MEDIA.head(key) : await env.MEDIA.get(key);
    if (!object) return error(404);
    const headers = new Headers(cors);
    object.writeHttpMetadata(headers);
    headers.set('ETag', object.httpEtag);
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Content-Length', String(object.size));
    if (validator && validator.split(',').some(value => {
      const tag = value.trim().replace(/^W\//, '');
      return tag === '*' || tag === object.httpEtag;
    })) {
      headers.delete('Content-Length');
      return new Response(null, { status: 304, headers });
    }
    if (request.method === 'HEAD') return new Response(null, { headers });

    const ifRange = request.headers.get('If-Range');
    const range = !ifRange || ifRange === object.httpEtag ? requestedRange(rangeHeader, object.size) : null;
    if (range?.invalid) return error(416, { 'Content-Range': 'bytes */' + object.size });
    if (range) {
      headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`);
      headers.set('Content-Length', String(range.length));
    }
    if (needsMetadata) object = await env.MEDIA.get(key, range ? { range } : {});
    if (!object) return error(404);
    const response = new Response(object.body, { status: range ? 206 : 200, headers });
    if (plainGet) context.waitUntil(caches.default.put(cacheKey, response.clone()));
    return response;
  },
};
