// Проверка API на локальном wrangler dev: ключ, копии, расписание, отправка уведомления.
// Запуск: node test-api.mjs (сам поднимает wrangler dev и поддельный push-сервис).
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { writeFileSync, rmSync } from 'node:fs';
import { b64u } from './src/webpush.js';

const API = 'http://127.0.0.1:8788', ORIGIN = 'https://rryumon.github.io';
const cfg = { ...process.env, XDG_CONFIG_HOME: new URL('./.wrangler/cfg', import.meta.url).pathname, WRANGLER_SEND_METRICS: 'false' };
const ec = { name: 'ECDH', namedCurve: 'P-256' };

// VAPID для теста
const vp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const vapidPublic = b64u.enc(await crypto.subtle.exportKey('raw', vp.publicKey));
writeFileSync('.dev.vars', `VAPID_PRIVATE='${JSON.stringify(await crypto.subtle.exportKey('jwk', vp.privateKey))}'\nVAPID_PUBLIC=${vapidPublic}\nALLOW_HTTP=1\nORIGINS=${ORIGIN},http://localhost:4200\n`);
rmSync('.wrangler/state', { recursive: true, force: true });
execFileSync('npx', ['wrangler', 'd1', 'execute', 'mypay', '--local', '--file', 'schema.sql'], { env: cfg, stdio: 'ignore' });

// поддельный push-сервис
const got = [];
let reply = 201;
const push = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c)).on('end', () => { got.push({ headers: req.headers, body: Buffer.concat(chunks) }); res.writeHead(reply).end(); });
}).listen(8799, '127.0.0.1');

const dev = spawn('npx', ['wrangler', 'dev', '--local', '--test-scheduled', '--port', '8788', '--ip', '127.0.0.1'], { env: cfg, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
dev.stdout.on('data', (d) => { log += d; }); dev.stderr.on('data', (d) => { log += d; });
for (let i = 0; i < 60 && !/Ready on/.test(log); i++) await new Promise((r) => setTimeout(r, 500));

const call = (method, path, { key, body, origin = ORIGIN } = {}) => fetch(API + path, {
  method, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  headers: { origin, ...(key ? { authorization: `Bearer ${key}` } : {}) },
});
const newKey = () => b64u.enc(crypto.getRandomValues(new Uint8Array(32)));

try {
  // CORS
  let r = await call('OPTIONS', '/api/backup');
  assert.equal(r.status, 204); assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN);
  r = await call('OPTIONS', '/api/backup', { origin: 'https://evil.example' });
  assert.equal(r.status, 403); assert.equal(r.headers.get('access-control-allow-origin'), null);
  assert.equal((await (await call('GET', '/api/vapid')).json()).key, vapidPublic);

  // ключ
  const key = newKey(), other = newKey();
  assert.equal((await call('PUT', '/api/backup', { key, body: '{}' })).status, 401);
  assert.equal((await call('POST', '/api/register', { key: 'short' })).status, 401);
  assert.equal((await call('POST', '/api/register', { key })).status, 201);
  assert.equal((await call('POST', '/api/register', { key })).status, 200);
  assert.equal((await call('POST', '/api/register', { key: other })).status, 403);
  assert.equal((await call('GET', '/api/backup', { key: other })).status, 401);

  // копии
  assert.deepEqual(await (await call('GET', '/api/backup', { key })).json(), { at: null });
  assert.equal((await call('PUT', '/api/backup', { key, body: 'nope' })).status, 400);
  assert.equal((await call('PUT', '/api/backup', { key, body: '{' + ' '.repeat(1_900_001) })).status, 413);
  for (let i = 1; i <= 32; i++) assert.equal((await call('PUT', '/api/backup', { key, body: { app: 'mypay', n: i } })).status, 200);
  const last = await (await call('GET', '/api/backup', { key })).json();
  assert.deepEqual(last.data, { app: 'mypay', n: 32 }); assert.equal(typeof last.at, 'number');
  const count = execFileSync('npx', ['wrangler', 'd1', 'execute', 'mypay', '--local', '--json', '--command', 'SELECT count(*) AS n, min(json_extract(data, "$.n")) AS lo FROM backups'], { env: cfg }).toString();
  assert.deepEqual(JSON.parse(count)[0].results[0], { n: 30, lo: 3 });

  // расписание и подписка
  const ua = await crypto.subtle.generateKey(ec, true, ['deriveBits']);
  const uaPublic = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  assert.equal((await call('PUT', '/api/push', { key, body: { endpoint: 'http://evil.example/x', keys: { p256dh: 'a', auth: 'b' } } })).status, 400);
  assert.equal((await call('PUT', '/api/push', { key, body: { endpoint: 'http://127.0.0.1:8799/sub', keys: { p256dh: b64u.enc(uaPublic), auth: b64u.enc(auth) } } })).status, 200);
  const now = Date.now();
  r = await call('PUT', '/api/schedule', { key, body: [
    { at: now - 1000, title: 'Завтра спишется', body: 'Netflix, 300 ₴', tag: 'sub-1' },
    { at: now - 2 * 86_400_000, title: 'Старое', body: 'не слать', tag: 'old' },
    { at: now + 3_600_000, title: 'Позже', body: 'через час', tag: 'later' },
    { at: 'x', title: 'плохое', body: 'x', tag: 'x' },
  ] });
  assert.deepEqual(await r.json(), { count: 3 });

  await fetch(`${API}/__scheduled?cron=0+*+*+*+*`);
  await new Promise((res) => setTimeout(res, 1500));
  assert.equal(got.length, 1, log.slice(-2000));
  const { headers, body } = got[0];
  assert.equal(headers['content-encoding'], 'aes128gcm'); assert.equal(headers.ttl, '86400');
  const [, jwt, k] = headers.authorization.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, vapidPublic);
  const [h, c, sig] = jwt.split('.');
  assert.equal(JSON.parse(Buffer.from(b64u.dec(c)).toString()).aud, 'http://127.0.0.1:8799');
  assert.equal(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, vp.publicKey, b64u.dec(sig), new TextEncoder().encode(`${h}.${c}`)), true);

  // расшифровка как в браузере (RFC 8291)
  const salt = body.subarray(0, 16), asPublic = body.subarray(21, 86), sealed = body.subarray(86);
  const asKey = await crypto.subtle.importKey('raw', asPublic, ec, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, ua.privateKey, 256));
  const hk = async (s, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info },
    await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  const te = (s) => new TextEncoder().encode(s);
  const ikm = await hk(auth, ecdh, Buffer.concat([te('WebPush: info\0'), uaPublic, asPublic]), 32);
  const cek = await crypto.subtle.importKey('raw', await hk(salt, ikm, te('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: await hk(salt, ikm, te('Content-Encoding: nonce\0'), 12) }, cek, sealed));
  assert.equal(plain.at(-1), 2);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(plain.subarray(0, -1))), { title: 'Завтра спишется', body: 'Netflix, 300 ₴', tag: 'sub-1' });

  const left = execFileSync('npx', ['wrangler', 'd1', 'execute', 'mypay', '--local', '--json', '--command', 'SELECT tag FROM schedule'], { env: cfg }).toString();
  assert.deepEqual(JSON.parse(left)[0].results, [{ tag: 'later' }]);

  // устаревшая подписка (410) удаляется
  reply = 410;
  await call('PUT', '/api/schedule', { key, body: [{ at: Date.now() - 1000, title: 'a', body: 'b', tag: 'c' }] });
  await fetch(`${API}/__scheduled?cron=0+*+*+*+*`); await new Promise((res) => setTimeout(res, 1500));
  const subs = execFileSync('npx', ['wrangler', 'd1', 'execute', 'mypay', '--local', '--json', '--command', 'SELECT count(*) AS n FROM push'], { env: cfg }).toString();
  assert.equal(JSON.parse(subs)[0].results[0].n, 0);
  // ящик Быстрой команды: отдельный ключ только добавляет
  const add = newKey();
  assert.equal((await call('POST', '/api/add', { key: add, body: { amount: '₴1' } })).status, 401);
  assert.equal((await call('PUT', '/api/inbox-key', { key: other, body: { key: add } })).status, 401);
  assert.equal((await call('PUT', '/api/inbox-key', { key, body: { key } })).status, 400);
  assert.equal((await call('PUT', '/api/inbox-key', { key, body: { key: add } })).status, 200);
  assert.equal((await call('POST', '/api/add', { key: add, body: { amount: '₴320,50', cat: 'Кафе', note: 'Aroma', extra: 'x' } })).status, 201);
  assert.equal((await call('POST', '/api/add', { key: add, body: 'not json' })).status, 400);
  assert.equal((await call('POST', '/api/add', { key: add, body: [1] })).status, 400);
  assert.equal((await call('GET', '/api/inbox', { key: add })).status, 401);
  assert.equal((await call('GET', '/api/backup', { key: add })).status, 401);
  await call('POST', '/api/add', { key: add, body: { amount: 99 } });
  let box = await (await call('GET', '/api/inbox', { key })).json();
  assert.equal(box.items.length, 2);
  assert.deepEqual(box.items[0].data, { amount: '₴320,50', cat: 'Кафе', note: 'Aroma' });
  assert.equal(box.items[1].data.amount, '99');
  assert.equal((await call('DELETE', '/api/inbox?upto=' + box.items[0].id, { key })).status, 200);
  box = await (await call('GET', '/api/inbox', { key })).json();
  assert.equal(box.items.length, 1);
  const add2 = newKey();
  await call('PUT', '/api/inbox-key', { key, body: { key: add2 } });
  assert.equal((await call('POST', '/api/add', { key: add, body: { amount: '1' } })).status, 401, 'старый ключ команды отключён');
  assert.equal((await call('POST', '/api/add', { key: add2, body: { amount: '1' } })).status, 201);
  console.log('API ok');
} catch (e) {
  console.error('FAIL', e, '\n', log.slice(-3000)); process.exitCode = 1;
} finally {
  dev.kill(); push.close();
}
