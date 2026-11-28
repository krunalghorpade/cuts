export const ORIGINAL = 'b177888d75a1ba8eae56bd9e7f04c7eddef281e5';
const REPOSITORY = 'krunalghorpade/cuts';
const CACHE = 'public, max-age=31536000, immutable';
const sha = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const manifestKey = rev => 'deployment/manifests/' + rev + '.json';
let cachedRelease;

function safePath(path) {
  return typeof path === 'string' && /^(art|models)\//.test(path) && path.length <= 1000 &&
    !/[\\\u0000-\u001f\u007f]/.test(path) && path.split('/').every(p => p && !p.startsWith('.'));
}

function objectKey(hash, path) {
  const ext = path.match(/\.([A-Za-z0-9]{1,12})$/)?.[1].toLowerCase() || 'bin';
  return 'media/sha256/' + hash + '.' + ext;
}

async function manifest(bucket, rev) {
  if (cachedRelease?.rev === rev) return cachedRelease.files;
  const object = await bucket.get(manifestKey(rev));
  if (!object) return null;
  const { files } = await object.json();
  cachedRelease = { rev, files };
  return files;
}

export async function resolveMedia(bucket, rev, path) {
  if (!safePath(path)) return null;
  if (rev === ORIGINAL) return 'releases/' + ORIGINAL + '/' + path;
  const files = await manifest(bucket, rev);
  if (!files) return null;
  if (!Object.hasOwn(files, path)) return 'releases/' + ORIGINAL + '/' + path;
  return files[path] === null ? null : objectKey(files[path], path);
}

export async function ready(bucket, rev) {
  if (!sha.test(rev) || !await bucket.head(manifestKey(rev))) return json({ ready: false }, 404);
  return json({ ready: true, commit: rev });
}

async function importMedia(bucket, data) {
  const { commit, path, hash, size, lfs, type } = data;
  if (!sha.test(commit) || !safePath(path) || !digest.test(hash) ||
      !Number.isSafeInteger(size) || size < 0 || typeof lfs !== 'boolean' ||
      typeof type !== 'string' || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(type)) return json({ error: 'Invalid asset' }, 400);
  const key = objectKey(hash, path);
  const current = await bucket.head(key);
  if (current && current.size === size) return json({ hash, size, stored: false });

  // Fetch from the public commit, never from a caller-supplied URL. Streaming
  // keeps large LFS models out of the Function's request body and memory.
  const host = lfs ? 'https://media.githubusercontent.com/media/' : 'https://raw.githubusercontent.com/';
  const source = host + REPOSITORY + '/' + commit + '/dist/' + path.split('/').map(encodeURIComponent).join('/');
  const upstream = await fetch(source, { headers: { 'Accept-Encoding': 'identity' } });
  if (!upstream.ok) return json({ error: 'GitHub media returned ' + upstream.status }, 502);
  const stream = new FixedLengthStream(size);
  const [written] = await Promise.all([
    bucket.put(key, stream.readable, { sha256: hash, httpMetadata: { contentType: type, cacheControl: CACHE } }),
    upstream.body.pipeTo(stream.writable),
  ]);
  if (written.size !== size) return json({ error: 'Size mismatch' }, 502);
  return json({ hash, size, stored: true });
}

async function verifyLive(commit) {
  if (!sha.test(commit)) return json({ error: 'Invalid revision' }, 400);
  const site = 'https://cuts.kratex.in';
  const media = 'https://kratex-cuts-assets.pages.dev/releases/' + commit + '/';
  const paths = ['art/shelves/index.json', 'models/rooms/architecture.glb'];
  const options = { redirect: 'manual', cache: 'no-store', headers: {
    'User-Agent': 'Cuts-Release-Verification/1.0 (+https://github.com/krunalghorpade/cuts)',
  } };
  const query = '?cuts_probe=' + Date.now();
  const [marker, ...routes] = await Promise.all([
    fetch(site + '/.well-known/cuts-release.json' + query, { ...options, signal: AbortSignal.timeout(10000) }),
    ...paths.map(path => fetch(site + '/' + path + query, { ...options, method: 'HEAD', signal: AbortSignal.timeout(10000) })),
  ]);
  const observed = marker.ok ? (await marker.json()).commit : null;
  const redirects = routes.map((response, index) =>
    response.status === 302 && response.headers.get('Location')?.split('?')[0] === media + paths[index]);
  return json({ live: observed === commit && redirects.every(Boolean), observed, redirects });
}

export async function publish(request, env, operation) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const supplied = request.headers.get('Authorization') || '';
  const expected = 'Bearer ' + env.PUBLISH_SECRET;
  if (!env.PUBLISH_SECRET || supplied.length !== expected.length ||
      !crypto.subtle.timingSafeEqual(new TextEncoder().encode(supplied), new TextEncoder().encode(expected))) {
    return json({ error: 'Forbidden' }, 403);
  }
  const data = await request.json();
  if (operation === 'live') return verifyLive(data.commit);
  if (operation === 'import') return importMedia(env.MEDIA, data);
  if (operation !== 'release' || !sha.test(data.commit) || !data.files || Array.isArray(data.files) ||
      typeof data.files !== 'object' || Object.entries(data.files).some(([p, h]) => !safePath(p) || (h !== null && !digest.test(h)))) {
    return json({ error: 'Invalid release' }, 400);
  }
  const body = JSON.stringify({ files: Object.fromEntries(Object.entries(data.files).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)) });
  const key = manifestKey(data.commit);
  const written = await env.MEDIA.put(key, body, { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
  if (!written && await (await env.MEDIA.get(key)).text() !== body) return json({ error: 'Release already differs' }, 409);
  return ready(env.MEDIA, data.commit);
}
