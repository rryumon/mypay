// Чистая логика без DOM: суммы в копейках (целые числа), даты строками ГГГГ-ММ-ДД по местному времени.
export const CATS = [
  { id: 'food', name: 'Продукты', icon: 'shopping-cart' },
  { id: 'cafe', name: 'Кафе', icon: 'fork-knife' },
  { id: 'move', name: 'Транспорт', icon: 'bus' },
  { id: 'home', name: 'Дом', icon: 'house' },
  { id: 'health', name: 'Здоровье', icon: 'heartbeat' },
  { id: 'shop', name: 'Покупки', icon: 'handbag' },
  { id: 'fun', name: 'Досуг', icon: 'ticket' },
  { id: 'other', name: 'Другое', icon: 'dots-three-circle' },
];
// Доход отличается от расхода только категорией, поэтому старые записи и копии читаются без изменений.
export const INCOME = [
  { id: 'salary', name: 'Зарплата', icon: 'briefcase' },
  { id: 'side', name: 'Подработка', icon: 'laptop' },
  { id: 'gift', name: 'Подарки', icon: 'gift' },
  { id: 'income', name: 'Другое', icon: 'hand-coins' },
];
const ALL = [...CATS, ...INCOME];
export const catOf = (id) => ALL.find((c) => c.id === id);
export const isIncome = (e) => INCOME.some((c) => c.id === e.cat);
export const expenses = (entries) => entries.filter((e) => !isIncome(e));
export const incomes = (entries) => entries.filter(isIncome);
// Остаток доходов: все доходы минус расходы с даты первого дохода (более ранние расходы оплачены не из них).
export function balance(entries) {
  const got = incomes(entries);
  if (!got.length) return null;
  const from = got.reduce((m, e) => (e.date < m ? e.date : m), got[0].date);
  return { from, left: sum(got) - sum(expenses(entries).filter((e) => e.date >= from)) };
}
export const THEMES = ['dark', 'light', 'auto'];
export const CURRENCIES = [
  { id: 'UAH', name: 'Гривна', where: 'в гривнах' },
  { id: 'USD', name: 'Доллар', where: 'в долларах' },
  { id: 'EUR', name: 'Евро', where: 'в евро' },
];
const isCurrency = (id) => CURRENCIES.some((x) => x.id === id);

const pad = (n) => String(n).padStart(2, '0');
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const toDate = (iso) => { const [y, m, d = 1] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
export const shiftMonth = (month, by) => { const d = toDate(month); d.setMonth(d.getMonth() + by); return isoDate(d).slice(0, 7); };
export const daysInMonth = (month) => { const [y, m] = month.split('-').map(Number); return new Date(y, m, 0).getDate(); };

export function parseAmount(text) {
  const t = String(text).replace(/\s/g, '').replace(',', '.');
  if (!/^\d{1,9}(\.\d{0,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100) || null;
}

// Текст из «Команд» iPhone: первая строка «12,34 €» (вид зависит от региона), вторая: магазин.
const SIGNS = { '': null, '€': 'EUR', EUR: 'EUR', $: 'USD', US$: 'USD', USD: 'USD', '₴': 'UAH', UAH: 'UAH', ГРН: 'UAH', 'ГРН.': 'UAH' };
export function parsePayment(text) {
  const [first = '', second = ''] = String(text).trim().split(/\r?\n/, 2);
  const m = /^([^\d]*)(\d[\d\s.,'’]*)([^\d]*)$/.exec(first.slice(0, 40));
  if (!m) return null;
  const sign = (m[1] + m[3]).replace(/[\s\u2212-]/g, '').toUpperCase();
  if (!Object.hasOwn(SIGNS, sign)) return { unknown: sign };
  const digits = m[2].replace(/[\s'’]/g, '');
  const cents = /[.,](\d{1,2})$/.exec(digits); // «1.234» это тысяча, «1,23» это копейки
  const amount = parseAmount(digits.slice(0, cents ? cents.index : undefined).replace(/[.,]/g, '') + (cents ? `.${cents[1]}` : ''));
  return amount && { amount, currency: SIGNS[sign], note: second.trim().slice(0, 120) };
}

// Запись из ящика на сервере, её прислала Быстрая команда после оплаты.
// amount: текст как в Wallet («₴320,00», «4,20 €») или число; cat: название или id категории.
// Пустая или неизвестная категория берётся по прошлой трате в этом магазине.
export function fromInbox(item, entries, currency = 'UAH') {
  const d = item?.data;
  if (!Number.isSafeInteger(item?.id) || !Number.isSafeInteger(item?.at) || !d || typeof d !== 'object') return null;
  const note = typeof d.note === 'string' ? d.note.trim().slice(0, 120) : '';
  const pay = parsePayment(String(d.amount ?? '').trim());
  if (!pay || pay.unknown !== undefined) return null;
  const want = String(d.cat ?? '').trim().toLowerCase();
  const found = CATS.find((x) => x.id === want || x.name.toLowerCase() === want);
  const at = new Date(item.at);
  return {
    id: `inbox-${item.id}`, ts: item.at, amount: pay.amount, note,
    currency: pay.currency ?? currency,
    cat: found?.id ?? (rememberCat(entries, note) || 'other'),
    date: isoDate(at),
  };
}

// Слова магазина без номеров и знаков: «SILPO 123, KYIV» даёт silpo kyiv.
const words = (s) => String(s).toLowerCase().match(/\p{L}{2,}/gu) ?? [];
// Категория прошлой траты в этом магазине: больше совпавших первых слов, при равенстве самая свежая.
export function rememberCat(entries, note) {
  const want = words(note);
  let best = { n: 0, ts: -1, cat: '' };
  for (const e of expenses(entries)) {
    const have = words(e.note);
    let n = 0;
    while (n < want.length && want[n] === have[n]) n++;
    if (n > best.n || (n && n === best.n && e.ts > best.ts)) best = { n, ts: e.ts, cat: e.cat };
  }
  return best.cat;
}

export const sum = (entries) => entries.reduce((s, e) => s + e.amount, 0);
export const sortEntries = (entries) => [...entries].sort((a, b) => b.date.localeCompare(a.date) || b.ts - a.ts);
export const ofMonth = (entries, month, uptoDay = 31) =>
  entries.filter((e) => e.date.startsWith(month) && Number(e.date.slice(8)) <= uptoDay);

export function byDay(entries, month) {
  const days = Array(daysInMonth(month)).fill(0);
  for (const e of ofMonth(entries, month)) days[Number(e.date.slice(8)) - 1] += e.amount;
  return days;
}

export function byCategory(entries) {
  return ALL.map((c) => ({ ...c, total: sum(entries.filter((e) => e.cat === c.id)) }))
    .filter((c) => c.total > 0)
    .sort((a, b) => b.total - a.total);
}

// Файл копии мог быть изменён, поэтому каждая запись проверяется.
// В старых записях валюты нет: для них берётся валюта из настроек того же файла.
export function cleanEntry(raw, currency = 'UAH') {
  if (!raw || typeof raw !== 'object') return null;
  const { id, amount, cat, date, note, ts } = raw;
  if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id)) return null;
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || isoDate(toDate(date)) !== date) return null;
  return {
    id, amount, date,
    currency: isCurrency(raw.currency) ? raw.currency : currency,
    cat: catOf(cat) ? cat : 'other',
    note: typeof note === 'string' ? note.slice(0, 120) : '',
    ts: Number.isFinite(ts) ? ts : 0,
  };
}

const cents = (v) => (Number.isSafeInteger(v) && v > 0 ? v : 0);

export function cleanSettings(raw) {
  const currency = isCurrency(raw?.currency) ? raw.currency : 'UAH';
  const limits = raw?.limits ?? { [currency]: raw?.limit }; // раньше лимит был один
  const catLimits = raw?.catLimits ?? {};
  return {
    currency,
    limits: Object.fromEntries(CURRENCIES.map(({ id }) => [id, cents(limits[id])])),
    // Лимиты категорий: { UAH: { cafe: 300000 } }, только для расходных категорий.
    catLimits: Object.fromEntries(CURRENCIES.map(({ id }) => [id, Object.fromEntries(CATS
      .map((x) => [x.id, cents(catLimits[id]?.[x.id])]).filter(([, v]) => v))])),
    backupAt: Number.isFinite(raw?.backupAt) ? raw.backupAt : 0,
    // Тема: тёмная, светлая или как в iPhone. theme.js читает её до загрузки стилей.
    theme: THEMES.includes(raw?.theme) ? raw.theme : 'dark',
  };
}

const isId = (id) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id);
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// ---------- копилки и долги ----------
// Копилка: { id, name, target, saved, currency }. Отложенное уменьшает баланс доходов, но не считается расходом.
export function cleanGoal(raw) {
  if (!raw || !isId(raw.id) || !cents(raw.target)) return null;
  return {
    id: raw.id, target: raw.target,
    name: text(raw.name, 60) || 'Копилка',
    saved: Number.isSafeInteger(raw.saved) && raw.saved > 0 ? raw.saved : 0,
    currency: isCurrency(raw.currency) ? raw.currency : 'UAH',
  };
}
export const savedIn = (goals, currency) => sum(goals.filter((g) => g.currency === currency).map((g) => ({ amount: g.saved })));

// Долг: { id, dir: 'lent' я дал | 'borrowed' я взял, who, amount, currency, date, note, done }. На баланс не влияет.
export function cleanDebt(raw) {
  if (!raw || !isId(raw.id) || !cents(raw.amount) || !['lent', 'borrowed'].includes(raw.dir)) return null;
  const who = text(raw.who, 60);
  const { date } = raw;
  if (!who || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || isoDate(toDate(date)) !== date) return null;
  return { id: raw.id, dir: raw.dir, who, amount: raw.amount, date, note: text(raw.note, 120),
    currency: isCurrency(raw.currency) ? raw.currency : 'UAH', done: raw.done === true };
}
// Открытые долги по валютам: сколько должны мне и сколько я.
export const debtTotals = (debts, currency) => {
  const open = debts.filter((d) => !d.done && d.currency === currency);
  return { lent: sum(open.filter((d) => d.dir === 'lent')), borrowed: sum(open.filter((d) => d.dir === 'borrowed')) };
};

// ---------- подписки ----------
// Подписка: { id, name, amount, currency, cat, day 1-31, active, done: 'ГГГГ-ММ' последний месяц, за который расход уже создан }.
export const chargeDate = (month, day) => `${month}-${pad(Math.min(day, daysInMonth(month)))}`;
// С какого месяца считать: прошедшее в этом месяце списание пропускается, сегодняшнее и будущие создаются.
export const startDone = (day, todayIso) => {
  const m = todayIso.slice(0, 7);
  return chargeDate(m, day) < todayIso ? m : shiftMonth(m, -1);
};

export function cleanSub(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { id, name, amount, cat, day, done } = raw;
  if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id)) return null;
  if (!cents(amount) || !Number.isInteger(day) || day < 1 || day > 31) return null;
  if (typeof done !== 'string' || !/^\d{4}-\d{2}$/.test(done)) return null;
  return {
    id, amount, day, done,
    name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 60) : 'Подписка',
    currency: isCurrency(raw.currency) ? raw.currency : 'UAH',
    cat: CATS.some((x) => x.id === cat) ? cat : 'other',
    active: raw.active !== false,
  };
}

// Расходы за пропущенные списания по сегодняшний день. id записи стабилен: подписка-месяц.
export function chargeSubs(subs, todayIso, now = Date.now()) {
  const made = [];
  const next = subs.map((s) => {
    if (!s.active) return s;
    let done = s.done;
    for (let m = shiftMonth(done, 1); chargeDate(m, s.day) <= todayIso; m = shiftMonth(m, 1)) {
      made.push({ id: `${s.id}-${m}`, amount: s.amount, currency: s.currency, cat: s.cat, date: chargeDate(m, s.day), note: s.name, ts: now });
      done = m;
    }
    return done === s.done ? s : { ...s, done };
  });
  return { subs: next, entries: made };
}

export const nextCharge = (s) => chargeDate(shiftMonth(s.done, 1), s.day);
const addDays = (iso, n) => { const d = toDate(iso); d.setDate(d.getDate() + n); return isoDate(d); };
// Списания в ближайшие days дней, по дате.
export const upcoming = (subs, todayIso, days = 7) => subs
  .filter((s) => s.active && nextCharge(s) > todayIso && nextCharge(s) <= addDays(todayIso, days))
  .sort((a, b) => nextCharge(a).localeCompare(nextCharge(b)));

// Напоминания для сервера: в 10:00 по времени телефона за день до списания, на два списания вперёд.
export function reminders(subs, nowMs, fmt) {
  const out = [];
  for (const s of subs.filter((x) => x.active)) {
    for (const date of [nextCharge(s), chargeDate(shiftMonth(s.done, 2), s.day)]) {
      const d = toDate(date);
      d.setDate(d.getDate() - 1);
      d.setHours(10, 0, 0, 0);
      if (d.getTime() > nowMs) out.push({ at: d.getTime(), title: `Завтра спишется ${s.name}`, body: `${fmt(s.amount, s.currency)}. Расход запишется сам.`, tag: `${s.id}-${date.slice(0, 7)}` });
    }
  }
  return out.sort((a, b) => a.at - b.at).slice(0, 60);
}

// Прогноз трат за месяц: темп обычных расходов плюс подписки месяца точно. С 3-го числа, раньше темп шумный.
export function forecast(monthExpenses, subs, todayIso) {
  const day = Number(todayIso.slice(8));
  if (day < 3) return null;
  const month = todayIso.slice(0, 7);
  const fromSub = (e) => subs.some((s) => e.id === `${s.id}-${month}`);
  const plain = sum(monthExpenses.filter((e) => !fromSub(e)));
  const charged = sum(monthExpenses.filter(fromSub));
  const pending = sum(subs.filter((s) => s.active && nextCharge(s) > todayIso && nextCharge(s).startsWith(month)));
  return Math.round(plain / day * daysInMonth(month)) + charged + pending;
}

// Поиск по заметке, категории и сумме: «250» находит 250 и 250,50, «250,5» только 250,50.
export function search(entries, query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const num = /^\d{1,9}([.,]\d{1,2})?$/.test(q) ? parseAmount(q) : null;
  const exact = /[.,]/.test(q);
  return entries.filter((e) => e.note.toLowerCase().includes(q) || catOf(e.cat).name.toLowerCase().includes(q)
    || (num !== null && (exact ? e.amount === num : Math.floor(e.amount / 100) === num / 100)));
}

// Восстановление только добавляет: записи, которые уже есть в телефоне, не меняются.
export function mergeEntries(current, incoming, currency) {
  const ids = new Set(current.map((e) => e.id));
  const added = [];
  let rejected = 0;
  for (const raw of incoming) {
    const e = cleanEntry(raw, currency);
    if (!e) rejected++;
    else if (!ids.has(e.id)) { ids.add(e.id); added.push(e); }
  }
  return { entries: [...current, ...added], added: added.length, rejected };
}

export function toCsv(entries) {
  const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
  const rows = sortEntries(entries).map((e) => [
    e.date, isIncome(e) ? 'Доход' : 'Расход', (e.amount / 100).toFixed(2).replace('.', ','), e.currency,
    q(catOf(e.cat).name), q(e.note),
  ].join(';'));
  return '﻿' + ['Дата;Тип;Сумма;Валюта;Категория;Заметка', ...rows].join('\r\n');
}
