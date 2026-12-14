import * as c from './core.js';
import { icon } from './icons.js';

const KEY = 'traty.v1';
const $ = (id) => document.getElementById(id);
const view = $('view');
const esc = (s) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const today = () => c.isoDate(new Date());

let state = load();
let tab = 'today';
let month = today().slice(0, 7);
let editing = null;

// ---------- хранение ----------
function load() {
  const raw = localStorage.getItem(KEY);
  let data = {};
  try {
    data = JSON.parse(raw) ?? {};
    if (!Array.isArray(data.entries ?? [])) throw new Error('entries');
  } catch {
    // Нечитаемые данные откладываются, чтобы следующая запись их не затёрла.
    localStorage.setItem(`${KEY}.broken.${Date.now()}`, raw);
    data = {};
  }
  const settings = c.cleanSettings(data.settings);
  return { entries: c.mergeEntries([], data.entries ?? [], settings.currency).entries, settings };
}

// shortcut: весь журнал лежит в localStorage (около 5 МБ, десятки тысяч записей), при большем объёме нужен IndexedDB
function commit(next) {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    toast('Не удалось сохранить: в телефоне не хватает места');
    return false;
  }
  state = next;
  navigator.storage?.persist?.();
  render();
  return true;
}
const saveEntries = (entries) => commit({ ...state, entries });
// Валюты не складываются: экраны показывают расходы только в выбранной.
const shown = () => state.entries.filter((e) => e.currency === state.settings.currency);
const spent = () => c.expenses(shown());
const where = () => c.CURRENCIES.find((x) => x.id === state.settings.currency).where;
const saveSettings = (patch) => commit({ ...state, settings: { ...state.settings, ...patch } });

// ---------- форматы ----------
function money(cents) {
  return new Intl.NumberFormat('ru', {
    style: 'currency', currency: state.settings.currency, currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2,
  }).format(cents / 100);
}
const symbol = (currency) => new Intl.NumberFormat('ru', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
  .formatToParts(0).find((p) => p.type === 'currency').value;
const currencyOptions = () => c.CURRENCIES.map((x) => `<option value="${x.id}" ${x.id === state.settings.currency ? 'selected' : ''}>${symbol(x.id)} ${x.name}</option>`).join('');
const whole = (cents) => money(Math.round(cents / 100) * 100);
const asInput = (cents) => (cents / 100).toFixed(cents % 100 ? 2 : 0).replace('.', ',');
const dateText = (iso, opts) => toUpperFirst(new Intl.DateTimeFormat('ru', opts).format(c.toDate(iso)));
const toUpperFirst = (s) => s[0].toUpperCase() + s.slice(1);
const monthName = (m) => toUpperFirst(new Intl.DateTimeFormat('ru', { month: 'long' }).format(c.toDate(m)));
function dayTitle(iso) {
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (iso === today()) return 'Сегодня';
  if (iso === c.isoDate(y)) return 'Вчера';
  return dateText(iso, { day: 'numeric', month: 'long', weekday: 'short' });
}

// ---------- экраны ----------
const head = (title, sub = '') => `
  <div class="top"><div><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div>
  <label class="round cur"><span aria-hidden="true">${symbol(state.settings.currency)}</span><select id="cur" data-currency aria-label="Валюта">${currencyOptions()}</select></label>
  <button class="round" data-act="settings" aria-label="Настройки">${icon('gear')}</button></div>`;
const tile = (x, tag, attrs, inner = '') => `<${tag} class="tile" ${attrs}>${inner}<span class="disc">${icon(x.icon)}</span><span>${x.name}</span></${tag}>`;

const monthHead = (title) => {
  const isNow = month === today().slice(0, 7);
  return `${head(title)}
  <div class="months">
    <button class="round" data-act="month" data-by="-1" aria-label="Предыдущий месяц">${icon('caret-left')}</button>
    <strong>${monthName(month)} ${month.slice(0, 4)}</strong>
    <button class="round" data-act="month" data-by="1" aria-label="Следующий месяц" ${isNow ? 'disabled' : ''}>${icon('caret-right')}</button>
  </div>`;
};

const rows = (entries) => `<div class="group">${entries.map((e) => {
  const cat = c.catOf(e.cat);
  const inc = c.isIncome(e);
  return `<button class="row entry" data-act="edit" data-id="${e.id}">
    <span class="badge">${icon(cat.icon)}</span>
    <span class="what"><b>${cat.name}</b>${e.note ? `<small>${esc(e.note)}</small>` : ''}</span>
    <span class="sum${inc ? ' in' : ''}">${inc ? '+' : ''}${money(e.amount)}</span></button>`;
}).join('')}</div>`;

const bar = (share, cls) => `<svg class="${cls}" aria-hidden="true"><rect class="track" width="100%" height="100%" rx="3"/>
  <rect class="fill" width="${Math.min(100, share * 100)}%" height="100%" rx="3"/></svg>`;

function hero(todaySum, spent) {
  const limit = state.settings.limits[state.settings.currency];
  const day = new Date().getDate();
  const left = limit - spent;
  const perDay = Math.floor(Math.max(0, left + todaySum) / (c.daysInMonth(today().slice(0, 7)) - day + 1));
  const stats = [['Сегодня', money(todaySum)], ...(limit
    ? [left >= 0 ? ['Осталось', money(left)] : ['Сверх лимита', money(-left)], ['Можно в день', whole(perDay)]]
    : [['В среднем в день', whole(spent / day)]])];
  return `<section class="hero" aria-label="Расходы за месяц"><span class="veil"></span>
    <p class="hero-label">Потрачено за месяц</p>
    <p class="big">${money(spent)}</p>
    ${limit ? bar(spent / limit, left < 0 ? 'meter over' : 'meter') : ''}
    <dl class="stats">${stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
  </section>`;
}

const balance = (got, out) => (got >= out ? `После расходов осталось ${money(got - out)}` : `Расходы больше доходов на ${money(out - got)}`);

function earnCard(m) {
  const b = c.balance(shown());
  const got = c.sum(c.ofMonth(c.incomes(shown()), m));
  const out = c.sum(c.ofMonth(spent(), m));
  return `<section class="hero earn" aria-label="Баланс доходов"><span class="veil"></span>
    <p class="hero-label">${b ? `Баланс доходов с ${dateText(b.from, { day: 'numeric', month: 'long' }).toLowerCase()}` : 'Баланс доходов'}</p>
    ${b ? `<p class="big">${money(b.left)}</p>` : `<p class="hero-note">Запишите доход, и здесь будет видно, сколько осталось после расходов.</p>`}
    <button class="pill" data-act="add" data-kind="income">Добавить доход</button>
    <dl class="stats"><div><dt>Доходы за месяц</dt><dd>+${money(got)}</dd></div><div><dt>Расходы за месяц</dt><dd>${money(out)}</dd></div></dl>
  </section>`;
}

function viewToday() {
  const t = today();
  const list = c.sortEntries(shown().filter((e) => e.date === t));
  const browserTab = /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone;
  return `${head(monthName(t), dateText(t, { weekday: 'long', day: 'numeric', month: 'long' }))}
  ${browserTab ? `<p class="notice">Сначала добавьте приложение на экран «Домой»: «Поделиться», затем «На экран „Домой“». Записи из Safari туда не перейдут.</p>` : ''}
  <div class="cards" tabindex="0" role="group" aria-label="Карты. Листайте вбок">
    ${hero(c.sum(c.expenses(list)), c.sum(c.ofMonth(spent(), t.slice(0, 7))))}${earnCard(t.slice(0, 7))}
  </div>
  <div class="dots" aria-hidden="true"><i></i><i></i></div>
  <div class="h2"><h2>Добавить расход</h2><button class="pill" data-act="paste" aria-label="Вставить оплату, скопированную командой">Вставить</button></div>
  <div class="tiles">${c.CATS.map((x) => tile(x, 'button', `data-act="add" data-cat="${x.id}"`)).join('')}</div>
  <h2>Сегодня</h2>
  ${list.length ? rows(list) : `<p class="empty">Сегодня записей ${where()} нет. Выберите категорию, чтобы записать расход.</p>`}`;
}

function viewHistory() {
  const list = c.sortEntries(c.ofMonth(shown(), month));
  const days = [...new Set(list.map((e) => e.date))];
  return monthHead('История') + (days.length ? days.map((d) => {
    const items = list.filter((e) => e.date === d);
    const got = c.sum(c.incomes(items)), out = c.sum(c.expenses(items));
    return `<div class="day"><h3>${dayTitle(d)}</h3><span>${got ? `<b class="in">+${money(got)}</b>` : ''}${out ? money(out) : ''}</span></div>${rows(items)}`;
  }).join('') : `<p class="empty">В этом месяце записей ${where()} нет.</p>`);
}

const catRows = (list, total, sign = '') => c.byCategory(list).map((x) => `<div class="row entry">
    <span class="badge">${icon(x.icon)}</span>
    <span class="what"><b>${x.name}</b>${bar(x.total / total, 'share')}</span>
    <span class="sum${sign ? ' in' : ''}">${sign}${money(x.total)}<small>${x.total / total < .01 ? 'меньше 1' : Math.round(x.total / total * 100)}%</small></span></div>`).join('');

function incomeBlock(total) {
  const list = c.ofMonth(c.incomes(shown()), month);
  const got = c.sum(list);
  return got ? `<h2>Доходы</h2><div class="group">${catRows(list, got, '+')}
    <div class="row"><span class="what"><b>Всего доходов: +${money(got)}</b><small>${balance(got, total)}</small></span></div></div>` : '';
}

function viewOverview() {
  const list = c.ofMonth(spent(), month);
  const total = c.sum(list);
  if (!total) return `${monthHead('Обзор')}<p class="empty">Нет расходов ${where()} за этот месяц.</p>${incomeBlock(0)}`;

  const isNow = month === today().slice(0, 7);
  const passed = isNow ? new Date().getDate() : c.daysInMonth(month);
  const prev = c.shiftMonth(month, -1);
  const before = c.sum(c.ofMonth(spent(), prev, isNow ? passed : 31));
  const diff = total - before;
  const period = isNow ? `чем за те же дни прошлого месяца` : `чем за прошлый месяц`;
  const compare = !before ? '' : diff === 0 ? 'Столько же, сколько в прошлом месяце'
    : `На ${money(Math.abs(diff))} ${diff > 0 ? 'больше' : 'меньше'}, ${period}`;

  const days = c.byDay(spent(), month);
  const max = Math.max(...days);
  const W = 310, H = 120, step = W / days.length;
  const bars = days.map((v, i) => v ? `<rect data-i="${i}" x="${i * step + 1}" width="${step - 2}" y="${H - Math.max(3, v / max * H)}" height="${Math.max(3, v / max * H)}" rx="2"/>` : '').join('');
  const last = days.length;

  return `${monthHead('Обзор')}
  <section class="card">
    <p class="label">Всего за месяц</p><p class="big">${money(total)}</p>
    <p class="label">В среднем ${whole(total / passed)} в день</p>
    ${compare ? `<p class="label">${compare}</p>` : ''}
  </section>
  ${incomeBlock(total)}
  <h2>По дням</h2>
  <section class="card">
    <p class="label" id="chart-note">Самый дорогой день: ${dateText(`${month}-${String(days.indexOf(max) + 1).padStart(2, '0')}`, { day: 'numeric', month: 'long' })}, ${money(max)}</p>
    <svg id="chart" viewBox="0 0 ${W} ${H + 20}" role="img" aria-label="Расходы по дням. Точные суммы есть на вкладке «История».">
      <line x1="0" x2="${W}" y1="${H + .5}" y2="${H + .5}"/><g fill="url(#depth)">${bars}</g>
      <defs><linearGradient id="depth" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${H}"><stop offset="0" stop-color="#1c9069"/><stop offset=".5" stop-color="#128460"/><stop offset="1" stop-color="#0a4a37"/></linearGradient></defs>
      ${[1, 8, 15, 22, last].map((d) => `<text x="${(d - .5) * step}" y="${H + 15}" text-anchor="${d === 1 ? 'start' : d === last ? 'end' : 'middle'}">${d}</text>`).join('')}
    </svg>
  </section>
  <h2>Расходы по категориям</h2>
  <div class="group">${catRows(list, total)}</div>`;
}

const TABS = [
  { id: 'today', name: 'Главная', icon: 'wallet', draw: viewToday },
  { id: 'history', name: 'История', icon: 'clock-counter-clockwise', draw: viewHistory },
  { id: 'overview', name: 'Обзор', icon: 'chart-bar', draw: viewOverview },
];

// Карта, которую листал пользователь, остаётся на месте после записи.
let cardsX = 0;
function dots() {
  const box = view.querySelector('.cards');
  if (!box) return;
  cardsX = box.scrollLeft;
  const n = Math.round(box.scrollLeft / (box.scrollWidth - box.clientWidth || 1));
  view.querySelectorAll('.dots i').forEach((d, i) => d.classList.toggle('on', i === n));
}

function render() {
  view.innerHTML = TABS.find((t) => t.id === tab).draw();
  const box = view.querySelector('.cards');
  if (box) { box.scrollLeft = cardsX; dots(); }
  $('tabs').innerHTML = TABS.map((t) =>
    `<button data-act="tab" data-tab="${t.id}" ${t.id === tab ? 'aria-current="page"' : ''}>${icon(t.icon)}<span>${t.name}</span></button>`).join('');
}

// ---------- расход ----------
function openEntry(entry, cat, draft) {
  editing = entry;
  const from = entry ?? draft;
  $('f-amount').value = from ? asInput(from.amount) : '';
  const currency = from?.currency ?? state.settings.currency;
  $('f-currency').textContent = symbol(currency);
  $('f-currencies').innerHTML = c.CURRENCIES.map((x) => `<label><input type="radio" name="currency" class="sr" value="${x.id}" ${x.id === currency ? 'checked' : ''}><span>${symbol(x.id)} ${x.name}</span></label>`).join('');
  const kind = c.isIncome({ cat: entry?.cat ?? cat }) ? 'income' : 'expense';
  $('f-kinds').innerHTML = [['expense', 'Расход'], ['income', 'Доход']].map(([id, name]) => `<label><input type="radio" name="kind" class="sr" value="${id}" ${id === kind ? 'checked' : ''}><span>${name}</span></label>`).join('');
  drawCats(kind, entry?.cat ?? cat);
  $('f-date').max = entry && entry.date > today() ? entry.date : today();
  $('f-date').value = entry?.date ?? today();
  $('f-note').value = from?.note ?? '';
  $('entry-error').textContent = '';
  $('f-hint').hidden = true;
  $('entry-delete').hidden = !entry;
  $('entry').showModal();
  if (from) $('entry-title').focus();
  else $('f-amount').focus(); // внутри касания, иначе iOS не покажет клавиатуру
}

const lastCat = (entries) => entries.reduce((a, e) => (e.ts > a.ts ? e : a), { ts: -1, cat: '' }).cat;
const lastOf = (kind) => lastCat(state.entries.filter((e) => c.isIncome(e) === (kind === 'income')));

function drawCats(kind, cat) {
  const income = kind === 'income';
  const list = income ? c.INCOME : c.CATS;
  if (!list.some((x) => x.id === cat)) cat = lastOf(kind) || list[0].id;
  $('entry-title').textContent = editing ? (income ? 'Доход' : 'Расход') : (income ? 'Новый доход' : 'Новый расход');
  $('entry-delete').textContent = income ? 'Удалить доход' : 'Удалить расход';
  $('f-cats').innerHTML = list.map((x) => tile(x, 'label', '', `<input type="radio" name="cat" class="sr" value="${x.id}" ${x.id === cat ? 'checked' : ''}>`)).join('');
}

// Оплату кладёт в буфер команда iPhone. Читать буфер можно только по нажатию, запись подтверждает пользователь.
async function pastePayment() {
  let text;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    return toast('Буфер не прочитан. Нажмите ещё раз и выберите «Вставить» во всплывшей подсказке');
  }
  const pay = c.parsePayment(text);
  if (!pay) return toast('В буфере нет оплаты. Запишите расход вручную');
  if (pay.unknown) return toast(`Валюты ${pay.unknown.slice(0, 8)} в приложении нет. Запишите расход вручную`);
  const cat = c.rememberCat(state.entries, pay.note);
  openEntry(null, cat || 'other', pay);
  if (cat) {
    $('f-hint').textContent = `Категория как в прошлый раз в «${pay.note}». Можно выбрать другую.`;
    $('f-hint').hidden = false;
  }
}

$('entry-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const fail = (text, field) => { $('entry-error').textContent = text; field.focus(); };
  const amount = c.parseAmount($('f-amount').value);
  if (!amount) return fail('Введите сумму больше нуля, например 120 или 99,50', $('f-amount'));
  if (!$('f-date').checkValidity()) return fail('Выберите дату не позже сегодняшней', $('f-date'));
  const entry = {
    id: editing?.id ?? crypto.randomUUID(),
    ts: editing?.ts ?? Date.now(),
    amount,
    currency: ev.target.elements.currency.value,
    cat: ev.target.elements.cat.value,
    date: $('f-date').value,
    note: $('f-note').value.trim(),
  };
  // Экран переходит на валюту записи, иначе она пропала бы из виду.
  const saved = commit({
    entries: editing ? state.entries.map((e) => (e.id === entry.id ? entry : e)) : [...state.entries, entry],
    settings: { ...state.settings, currency: entry.currency },
  });
  if (!saved) return fail('Не удалось сохранить: в телефоне не хватает места', $('f-amount'));
  $('entry').close();
  if (c.isIncome(entry)) view.querySelector('.cards')?.scrollTo({ left: 1e5 }); // показать баланс доходов
  toast(`${editing ? 'Изменено' : 'Записано'}: ${c.isIncome(entry) ? '+' : ''}${money(amount)}`);
});

$('f-amount').addEventListener('input', () => { $('entry-error').textContent = ''; });
$('f-cats').addEventListener('change', () => { $('f-hint').hidden = true; });
$('f-kinds').addEventListener('change', (ev) => drawCats(ev.target.value, editing && c.isIncome(editing) === (ev.target.value === 'income') ? editing.cat : ''));
$('f-currencies').addEventListener('change', (ev) => { $('f-currency').textContent = symbol(ev.target.value); });

function removeEntry() {
  const gone = editing;
  if (!saveEntries(state.entries.filter((e) => e.id !== gone.id))) return;
  $('entry').close();
  toast(c.isIncome(gone) ? 'Доход удалён' : 'Расход удалён', () => saveEntries([...state.entries, gone]));
}

let toastTimer;
function toast(text, undo) {
  const el = $('toast');
  clearTimeout(toastTimer);
  el.innerHTML = `<span>${esc(text)}</span>${undo ? '<button>Вернуть</button>' : ''}`;
  if (undo) el.querySelector('button').onclick = () => { el.hidden = true; undo(); };
  el.hidden = false;
  toastTimer = setTimeout(() => { el.hidden = true; }, undo ? 7000 : Math.max(2500, text.length * 70));
}

// ---------- настройки и копия ----------
function openSettings() {
  const { limits, currency, backupAt } = state.settings;
  const limit = limits[currency];
  $('s-limit-name').textContent = `Лимит на месяц, ${symbol(currency)}`;
  $('s-limit').value = limit ? asInput(limit) : '';
  $('s-currency').innerHTML = currencyOptions();
  $('s-error').textContent = '';
  $('s-backup').textContent = `Записи хранятся только в этом телефоне. Если удалить приложение, они исчезнут. Последняя копия: ${
    backupAt ? new Intl.DateTimeFormat('ru', { dateStyle: 'long' }).format(backupAt) : 'ещё не сохранялась.'}`;
  if (!$('settings').open) $('settings').showModal();
}

$('s-limit').addEventListener('input', (ev) => {
  const text = ev.target.value.trim();
  const limit = text ? c.parseAmount(text) : 0;
  $('s-error').textContent = limit === null ? 'Лимит не сохранён: введите число больше нуля или оставьте поле пустым' : '';
  if (limit !== null) saveSettings({ limits: { ...state.settings.limits, [state.settings.currency]: limit } });
});
document.addEventListener('change', (ev) => {
  if (!ev.target.matches('[data-currency]')) return;
  saveSettings({ currency: ev.target.value });
  if ($('settings').open) openSettings();
  else $('cur').focus(); // экран перерисован, фокус возвращается на место
});

async function shareFile(name, type, text) {
  const file = new File([text], name, { type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}

async function backup() {
  const text = JSON.stringify({ app: 'mypay', entries: state.entries, settings: state.settings }, null, 1);
  if (await shareFile(`mypay-${today()}.json`, 'application/json', text)) { saveSettings({ backupAt: Date.now() }); openSettings(); }
}

$('s-restore').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  let data;
  try {
    data = JSON.parse(await file.text());
    if (!['traty', 'mypay'].includes(data.app) || !Array.isArray(data.entries)) throw new Error('format');
  } catch {
    $('s-error').textContent = 'Это не копия MyPay. Выберите файл mypay-….json или traty-….json';
    return;
  }
  const fresh = state.entries.length === 0;
  const { entries, added, rejected } = c.mergeEntries(state.entries, data.entries, c.cleanSettings(data.settings).currency);
  if (!commit({ entries, settings: fresh ? c.cleanSettings(data.settings) : state.settings })) return;
  $('settings').close();
  toast(`Добавлено записей: ${added}${rejected ? `, пропущено испорченных: ${rejected}` : ''}`);
});

function wipe() {
  if (!confirm(`Удалить все записи (${state.entries.length}) и настройки? Вернуть их можно будет только из резервной копии.`)) return;
  if (!commit({ entries: [], settings: c.cleanSettings() })) return;
  $('settings').close();
  toast('Все данные удалены');
}

// ---------- события ----------
const ACTS = {
  tab: (b) => { tab = b.dataset.tab; cardsX = 0; month = today().slice(0, 7); render(); scrollTo(0, 0); $('tabs').querySelector('[aria-current]').focus(); },
  month: (b) => { month = c.shiftMonth(month, Number(b.dataset.by)); render(); },
  add: (b) => openEntry(null, b.dataset.cat ?? (lastOf(b.dataset.kind) || (b.dataset.kind === 'income' ? c.INCOME : c.CATS)[0].id)),
  edit: (b) => openEntry(state.entries.find((e) => e.id === b.dataset.id)),
  paste: pastePayment,
  delete: removeEntry,
  settings: openSettings,
  close: (b) => b.closest('dialog').close(),
  backup,
  csv: () => shareFile(`mypay-${today()}.csv`, 'text/csv', c.toCsv(state.entries)),
  wipe,
};
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-act]');
  if (b) ACTS[b.dataset.act](b);
});

// Палец или курсор на графике показывает сумму за день.
function scrub(ev) {
  const chart = ev.target.closest?.('#chart');
  if (!chart) return;
  const box = chart.getBoundingClientRect();
  const days = c.byDay(spent(), month);
  const i = Math.max(0, Math.min(days.length - 1, Math.floor((ev.clientX - box.left) / box.width * days.length)));
  $('chart-note').textContent = `${dateText(`${month}-${String(i + 1).padStart(2, '0')}`, { day: 'numeric', month: 'long' })}: ${money(days[i])}`;
  chart.querySelectorAll('[data-i]').forEach((r) => r.classList.toggle('dim', Number(r.dataset.i) !== i));
}
view.addEventListener('pointerdown', scrub);
view.addEventListener('scroll', dots, { capture: true, passive: true });
view.addEventListener('pointermove', scrub);

document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); }); // после полуночи «Сегодня» меняется
addEventListener('storage', (ev) => { if (ev.key === KEY || ev.key === null) { state = load(); render(); } });

$('plus').innerHTML = icon('plus');
render();
if (navigator.serviceWorker) {
  // Новая версия показывается сразу, но не посреди ввода расхода.
  if (navigator.serviceWorker.controller) {
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!document.querySelector('dialog[open]')) location.reload(); });
  }
  navigator.serviceWorker.register('./sw.js');
}
