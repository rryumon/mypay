// API MyPay: один владелец по ключу, резервные копии, расписание уведомлений.
import { sendPush } from './webpush.js';

const MAX_BACKUP = 1_900_000; // строка D1 не больше 2 МБ
const KEEP = 30;
const DAY = 86_400_000;
const INBOX_MAX = 300; // ящик Быстрой команды, если приложение долго не открывали

async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const str = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

export default {
  async fetch(req, env) {
    const origin = req.headers.get('origin');
    const allowed = env.ORIGINS.split(',').includes(origin);
    const cors = allowed ? {
      'access-control-allow-origin': origin,
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'GET, PUT, POST, DELETE, OPTIONS',
      'access-control-max-age': '86400',
      vary: 'origin',
    } : {};
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...cors } });
    if (req.method === 'OPTIONS') return new Response(null, { status: allowed ? 204 : 403, headers: cors });

    const route = `${req.method} ${new URL(req.url).pathname}`;
    if (route === 'GET /api/vapid') return json({ key: env.VAPID_PUBLIC });

    const key = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
    if (!/^[A-Za-z0-9_-]{43}$/.test(key)) return json({ error: 'key' }, 401);
    const hash = await sha256(key);

    if (route === 'POST /api/add') {
      // Быстрая команда после оплаты. Её ключ умеет только добавлять в ящик: копии он не читает.
      if (!(await env.DB.prepare('SELECT 1 FROM inbox_key WHERE hash = ?').bind(hash).first())) return json({ error: 'key' }, 401);
      const text = await req.text();
      let d;
      try { d = JSON.parse(text); } catch { return json({ error: 'json' }, 400); }
      if (text.length > 1000 || !d || typeof d !== 'object' || Array.isArray(d)) return json({ error: 'json' }, 400);
      const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM inbox').first();
      if (n >= INBOX_MAX) return json({ error: 'full' }, 429);
      const data = JSON.stringify({ amount: String(d.amount ?? '').slice(0, 40), cat: String(d.cat ?? '').slice(0, 40), note: String(d.note ?? '').slice(0, 120) });
      await env.DB.prepare('INSERT INTO inbox (at, data) VALUES (?, ?)').bind(Date.now(), data).run();
      return json({ ok: true }, 201);
    }

    if (route === 'POST /api/register') {
      // Первый ключ становится единственным: чужой не займёт хранилище.
      const r = await env.DB.prepare('INSERT INTO owner (id, hash) SELECT 1, ? WHERE NOT EXISTS (SELECT 1 FROM owner)').bind(hash).run();
      if (r.meta.changes) return json({ ok: true }, 201);
      const same = await env.DB.prepare('SELECT 1 FROM owner WHERE hash = ?').bind(hash).first();
      return same ? json({ ok: true }) : json({ error: 'taken' }, 403);
    }
    if (!(await env.DB.prepare('SELECT 1 FROM owner WHERE hash = ?').bind(hash).first())) return json({ error: 'key' }, 401);

    if (route === 'PUT /api/backup') {
      // Копия хранится как есть: проверка состава делается в телефоне при восстановлении.
      const text = await req.text();
      if (text.length > MAX_BACKUP) return json({ error: 'size' }, 413);
      if (!text.startsWith('{')) return json({ error: 'json' }, 400);
      const at = Date.now();
      await env.DB.batch([
        env.DB.prepare('INSERT INTO backups (at, data) VALUES (?, ?)').bind(at, text),
        env.DB.prepare('DELETE FROM backups WHERE id NOT IN (SELECT id FROM backups ORDER BY id DESC LIMIT ?)').bind(KEEP),
      ]);
      return json({ at });
    }
    if (route === 'GET /api/backup') {
      const row = await env.DB.prepare('SELECT at, data FROM backups ORDER BY id DESC LIMIT 1').first();
      if (!row) return json({ at: null });
      return new Response(`{"at":${row.at},"data":${row.data}}`, { headers: { 'content-type': 'application/json', ...cors } });
    }
    if (route === 'PUT /api/inbox-key') {
      // Новый ключ команды заменяет старый: старая команда перестаёт работать.
      let body;
      try { body = await req.json(); } catch { return json({ error: 'json' }, 400); }
      if (!/^[A-Za-z0-9_-]{43}$/.test(body?.key ?? '') || body.key === key) return json({ error: 'key' }, 400);
      await env.DB.prepare('INSERT OR REPLACE INTO inbox_key (id, hash) VALUES (1, ?)').bind(await sha256(body.key)).run();
      return json({ ok: true });
    }
    if (route === 'GET /api/inbox') {
      const rows = (await env.DB.prepare('SELECT id, at, data FROM inbox ORDER BY id LIMIT ?').bind(INBOX_MAX).all()).results;
      return json({ items: rows.map((r) => ({ id: r.id, at: r.at, data: JSON.parse(r.data) })) });
    }
    if (route === 'DELETE /api/inbox') {
      // Телефон удаляет только то, что уже записал: присланное в это время останется.
      const upto = Number(new URL(req.url).searchParams.get('upto'));
      if (!Number.isSafeInteger(upto)) return json({ error: 'upto' }, 400);
      await env.DB.prepare('DELETE FROM inbox WHERE id <= ?').bind(upto).run();
      return json({ ok: true });
    }
    if (route === 'PUT /api/schedule') {
      let list;
      try { list = await req.json(); } catch { return json({ error: 'json' }, 400); }
      if (!Array.isArray(list) || list.length > 60) return json({ error: 'list' }, 400);
      const items = list.filter((x) => Number.isSafeInteger(x?.at) && str(x.title, 80) && str(x.body, 200) && str(x.tag, 80));
      await env.DB.batch([
        env.DB.prepare('DELETE FROM schedule'),
        ...items.map((x) => env.DB.prepare('INSERT INTO schedule (at, title, body, tag) VALUES (?, ?, ?, ?)').bind(x.at, x.title, x.body, x.tag)),
      ]);
      return json({ count: items.length });
    }
    if (route === 'PUT /api/push') {
      let s;
      try { s = await req.json(); } catch { return json({ error: 'json' }, 400); }
      const https = /^https:\/\//.test(s?.endpoint ?? '') || (env.ALLOW_HTTP === '1' && /^http:\/\/127\.0\.0\.1:/.test(s?.endpoint ?? ''));
      if (!https || !str(s.endpoint, 1000) || !str(s.keys?.p256dh, 200) || !str(s.keys?.auth, 100)) return json({ error: 'subscription' }, 400);
      await env.DB.prepare('INSERT OR REPLACE INTO push (id, endpoint, p256dh, auth) VALUES (1, ?, ?, ?)').bind(s.endpoint, s.keys.p256dh, s.keys.auth).run();
      return json({ ok: true });
    }
    if (route === 'DELETE /api/push') {
      await env.DB.prepare('DELETE FROM push').run();
      return json({ ok: true });
    }
    return json({ error: 'not found' }, 404);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(sendDue(env, event.scheduledTime));
  },
};

// Шлёт наступившие уведомления; опоздавшие больше чем на сутки молча удаляются.
export async function sendDue(env, now = Date.now()) {
  const due = (await env.DB.prepare('SELECT id, at, title, body, tag FROM schedule WHERE at <= ? ORDER BY at LIMIT 20').bind(now).all()).results;
  if (!due.length) return 0;
  const sub = await env.DB.prepare('SELECT endpoint, p256dh, auth FROM push WHERE id = 1').first();
  let sent = 0;
  for (const x of due) {
    if (!sub || now - x.at > DAY) continue;
    const res = await sendPush(sub, JSON.stringify({ title: x.title, body: x.body, tag: x.tag }), env, now);
    if (res.status === 404 || res.status === 410) {
      await env.DB.prepare('DELETE FROM push').run();
      break;
    }
    if (res.ok) sent++;
    else console.log('push failed', res.status, await res.text());
  }
  await env.DB.prepare(`DELETE FROM schedule WHERE id IN (${due.map(() => '?').join(',')})`).bind(...due.map((x) => x.id)).run();
  return sent;
}
