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
let editingSub = null;
let editingGoal = null;
let editingDebt = null;
let query = '';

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
  return { entries: c.mergeEntries([], data.entries ?? [], settings.currency).entries, settings, ...lists(data) };
}

// Подписки, копилки и долги: каждый элемент копии проверяется.
function lists(data) {
  const clean = (list, fn) => (Array.isArray(list) ? list : []).map(fn).filter(Boolean);
  return { subs: clean(data?.subs, c.cleanSub), goals: clean(data?.goals, c.cleanGoal), debts: clean(data?.debts, c.cleanDebt) };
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
  syncSoon();
  return true;
}
const saveEntries = (entries) => commit({ ...state, entries });
// Валюты не складываются: экраны показывают расходы только в выбранной.
const shown = () => state.entries.filter((e) => e.currency === state.settings.currency);
const spent = () => c.expenses(shown());
const where = () => c.CURRENCIES.find((x) => x.id === state.settings.currency).where;
const saveSettings = (patch) => commit({ ...state, settings: { ...state.settings, ...patch } });

// ---------- форматы ----------
function money(cents, currency = state.settings.currency) {
  return new Intl.NumberFormat('ru', {
    style: 'currency', currency, currencyDisplay: 'narrowSymbol',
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
  <label class="round cur"><span aria-hidden="true">${symbol(state.settings.currency)}</span><select id="cur" data-currency aria-label="Валюта">${currencyOptions()}</select></label></div>`;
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

// Цвет категории задаёт класс: CSP запрещает атрибут style.
const kc = (cat) => (c.isIncome({ cat }) ? 'k-in' : `k-${cat}`);
// Как в банке: сверху магазин из заметки, под ним категория.
const rows = (entries) => `<div class="group">${entries.map((e) => {
  const cat = c.catOf(e.cat);
  const inc = c.isIncome(e);
  return `<button class="row entry" data-act="op" data-id="${e.id}">
    <span class="badge ${kc(e.cat)}">${icon(cat.icon)}</span>
    <span class="what"><b>${e.note ? esc(e.note) : cat.name}</b>${e.note ? `<small>${cat.name}</small>` : ''}</span>
    <span class="sum${inc ? ' in' : ''}">${inc ? '+' : ''}${money(e.amount)}</span></button>`;
}).join('')}</div>`;

const bar = (share, cls) => `<svg class="${cls}" aria-hidden="true"><rect class="track" width="100%" height="100%" rx="3"/>
  <rect class="fill" width="${Math.min(100, share * 100)}%" height="100%" rx="3"/></svg>`;

function hero(todaySum, spent) {
  const limit = state.settings.limits[state.settings.currency];
  const day = new Date().getDate();
  const left = limit - spent;
  const fore = c.forecast(c.ofMonth(c.expenses(shown()), today().slice(0, 7)), mySubs(), today());
  const perDay = Math.floor(Math.max(0, left + todaySum) / (c.daysInMonth(today().slice(0, 7)) - day + 1));
  const stats = [['Сегодня', money(todaySum)], ...(limit
    ? [left >= 0 ? ['Осталось', money(left)] : ['Сверх лимита', money(-left)], ['Можно в день', whole(perDay)]]
    : [['В среднем в день', whole(spent / day)]])];
  return `<section class="hero" aria-label="Расходы за месяц"><span class="veil"></span>
    <p class="hero-label">Потрачено за месяц</p>
    <p class="big">${money(spent)}</p>
    ${limit ? bar(spent / limit, left < 0 ? 'meter over' : 'meter') : ''}
    ${fore !== null && fore > spent ? `<p class="hero-fore">При таком темпе за месяц: ${whole(fore)}</p>` : ''}
    <dl class="stats">${stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
  </section>`;
}

const balance = (got, out) => (got >= out ? `После расходов осталось ${money(got - out)}` : `Расходы больше доходов на ${money(out - got)}`);

function earnCard(m) {
  const b = c.balance(shown());
  const saved = c.savedIn(state.goals, state.settings.currency);
  const got = c.sum(c.ofMonth(c.incomes(shown()), m));
  const out = c.sum(c.ofMonth(spent(), m));
  return `<section class="hero earn" aria-label="Баланс доходов"><span class="veil"></span>
    <p class="hero-label">${b ? `Баланс доходов с ${dateText(b.from, { day: 'numeric', month: 'long' }).toLowerCase()}` : 'Баланс доходов'}</p>
    ${b ? `<p class="big">${money(b.left - saved)}</p>` : `<p class="hero-note">Запишите доход, и здесь будет видно, сколько осталось после расходов.</p>`}
    <button class="pill" data-act="add" data-kind="income">Добавить доход</button>
    <dl class="stats"><div><dt>Доходы за месяц</dt><dd>+${money(got)}</dd></div><div><dt>Расходы за месяц</dt><dd>${money(out)}</dd></div>${
      saved ? `<div><dt>В копилках</dt><dd>${money(saved)}</dd></div>` : ''}</dl>
  </section>`;
}

function viewToday() {
  const t = today();
  const list = c.sortEntries(shown().filter((e) => e.date === t));
  const week = c.toDate(t); week.setDate(week.getDate() - 6);
  const recent = c.sortEntries(shown().filter((e) => e.date >= c.isoDate(week) && e.date <= t));
  const browserTab = /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone;
  return `${head(monthName(t), dateText(t, { weekday: 'long', day: 'numeric', month: 'long' }))}
  ${browserTab ? `<p class="notice">Сначала добавьте приложение на экран «Домой»: «Поделиться», затем «На экран „Домой“». Записи из Safari туда не перейдут.</p>` : ''}
  <div class="cards" tabindex="0" role="group" aria-label="Карты. Листайте вбок">
    ${hero(c.sum(c.expenses(list)), c.sum(c.ofMonth(spent(), t.slice(0, 7))))}${earnCard(t.slice(0, 7))}
  </div>
  <div class="dots" aria-hidden="true"><i></i><i></i></div>
  <div class="acts">
    <button class="main" data-act="add"><span>${icon('plus')}</span>Добавить</button>
    <button data-act="paste" aria-label="Вставить оплату, скопированную командой"><span>${icon('clipboard-text')}</span>Вставить</button>
    <button data-act="go" data-tab="plans" data-to="goals"><span>${icon('piggy-bank')}</span>Копилки</button>
    <button data-act="go" data-tab="plans" data-to="subs"><span>${icon('arrows-clockwise')}</span>Подписки</button>
  </div>
  ${soonBlock()}
  ${recent.length ? byDays(recent) : `<p class="empty">За неделю записей ${where()} нет. Нажмите «Добавить» или «Вставить».</p>`}`;
}

const byDays = (list) => [...new Set(list.map((e) => e.date))].map((d) => {
  const items = list.filter((e) => e.date === d);
  const got = c.sum(c.incomes(items)), out = c.sum(c.expenses(items));
  const title = d.slice(0, 4) === today().slice(0, 4) ? dayTitle(d) : dateText(d, { day: 'numeric', month: 'long', year: 'numeric' });
  return `<div class="day"><h3>${title}</h3><span>${got ? `<b class="in">+${money(got)}</b>` : ''}${out ? money(out) : ''}</span></div>${rows(items)}`;
}).join('');

// Поиск идёт по всем месяцам выбранной валюты.
function historyList() {
  if (query.trim()) {
    const found = c.sortEntries(c.search(shown(), query));
    return found.length ? `<p class="hint">Найдено: ${found.length}</p>${byDays(found)}` : `<p class="empty">Ничего не найдено ${where()}. Проверьте написание или поищите по сумме.</p>`;
  }
  const list = c.sortEntries(c.ofMonth(shown(), month));
  return list.length ? byDays(list) : `<p class="empty">В этом месяце записей ${where()} нет.</p>`;
}

const viewHistory = () => `${monthHead('История')}
  <input type="search" id="q" class="search" placeholder="Магазин, категория или сумма" value="${esc(query)}" enterkeyhint="search" aria-label="Поиск по записям" aria-controls="hist">
  <div id="hist">${historyList()}</div>`;

const catRows = (list, total, sign = '') => c.byCategory(list).map((x) => `<div class="row entry">
    <span class="badge">${icon(x.icon)}</span>
    <span class="what"><b>${x.name}</b>${bar(x.total / total, 'share')}</span>
    <span class="sum${sign ? ' in' : ''}">${sign}${money(x.total)}<small>${x.total / total < .01 ? 'меньше 1' : Math.round(x.total / total * 100)}%</small></span></div>`).join('');

const catLimits = () => state.settings.catLimits[state.settings.currency];
// Расходные категории: с тратами или с лимитом. С лимитом полоска показывает долю лимита.
function limitRows(list, total) {
  const lims = catLimits();
  return c.CATS.map((x) => ({ ...x, total: c.sum(list.filter((e) => e.cat === x.id)), limit: lims[x.id] ?? 0 }))
    .filter((x) => x.total || x.limit)
    .sort((a, b) => b.total - a.total)
    .map((x) => {
      const over = x.limit && x.total > x.limit;
      const note = x.limit ? (over ? `сверх на ${whole(x.total - x.limit)}` : `из ${whole(x.limit)}`)
        : `${x.total / total < .01 ? 'меньше 1' : Math.round(x.total / total * 100)}%`;
      return `<button class="row entry" data-act="catlimit" data-cat="${x.id}">
      <span class="badge ${kc(x.id)}">${icon(x.icon)}</span>
      <span class="what"><b>${x.name}</b>${bar(x.limit ? x.total / x.limit : x.total / total, over ? 'share over' : 'share')}</span>
      <span class="sum">${money(x.total)}<small${over ? ' class="bad"' : ''}>${note}</small></span></button>`;
    }).join('');
}

function setCatLimit(b) {
  const x = c.catOf(b.dataset.cat);
  const now = catLimits()[x.id];
  const text = prompt(`Лимит на месяц для «${x.name}», ${symbol(state.settings.currency)}. Оставьте пустым, чтобы убрать лимит.`, now ? asInput(now) : '');
  if (text === null) return;
  const limit = text.trim() ? c.parseAmount(text) : 0;
  if (limit === null) return toast('Лимит не сохранён: введите число больше нуля, например 3000');
  const { [x.id]: _, ...rest } = catLimits();
  saveSettings({ catLimits: { ...state.settings.catLimits, [state.settings.currency]: limit ? { ...rest, [x.id]: limit } : rest } });
  toast(limit ? `Лимит для «${x.name}»: ${money(limit)}` : `Лимит для «${x.name}» убран`);
}

function incomeBlock(total) {
  const list = c.ofMonth(c.incomes(shown()), month);
  const got = c.sum(list);
  return got ? `<h2>Доходы</h2><div class="group">${catRows(list, got, '+')}
    <div class="row"><span class="what"><b>Всего доходов: +${money(got)}</b><small>${balance(got, total)}</small></span></div></div>` : '';
}

function viewOverview() {
  const list = c.ofMonth(spent(), month);
  const total = c.sum(list);
  if (!total) return `${monthHead('Обзор')}<p class="empty">Нет расходов ${where()} за этот месяц.</p>${incomeBlock(0)}${
    Object.keys(catLimits()).length ? `<h2>Лимиты по категориям</h2><div class="group">${limitRows([], 0)}</div>` : ''}`;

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

  // Кольцо: доля каждой категории, цвет закреплён за категорией. Названия и суммы в списке ниже.
  const R = 80, L = 2 * Math.PI * R;
  let at = 0;
  const arcs = c.byCategory(list).map((x) => {
    const len = x.total / total * L;
    const arc = `<circle class="${kc(x.id)}" cx="100" cy="100" r="${R}" fill="none" stroke="currentColor" stroke-width="12" stroke-dasharray="${Math.max(len - 3, .5)} ${L}" stroke-dashoffset="${-at}"/>`;
    at += len;
    return arc;
  }).join('');

  return `${monthHead('Обзор')}
  <section class="card donut-card">
    <div class="donut"><svg viewBox="0 0 200 200" aria-hidden="true">${arcs}</svg>
      <div class="c"><p class="label">Всего за месяц</p><b>${whole(total)}</b></div></div>
    <p class="label">В среднем ${whole(total / passed)} в день</p>
    ${compare ? `<p class="label">${compare}</p>` : ''}
  </section>
  ${incomeBlock(total)}
  <h2>По дням</h2>
  <section class="card">
    <p class="label" id="chart-note">Самый дорогой день: ${dateText(`${month}-${String(days.indexOf(max) + 1).padStart(2, '0')}`, { day: 'numeric', month: 'long' })}, ${money(max)}</p>
    <svg id="chart" viewBox="0 0 ${W} ${H + 20}" role="img" aria-label="Расходы по дням. Точные суммы есть на вкладке «История».">
      <line x1="0" x2="${W}" y1="${H + .5}" y2="${H + .5}"/><g>${bars}</g>
      ${[1, 8, 15, 22, last].map((d) => `<text x="${(d - .5) * step}" y="${H + 15}" text-anchor="${d === 1 ? 'start' : d === last ? 'end' : 'middle'}">${d}</text>`).join('')}
    </svg>
  </section>
  <h2>Расходы по категориям</h2>
  <div class="group">${limitRows(list, total)}</div>
  <p class="hint">Нажмите на категорию, чтобы задать ей лимит на месяц.</p>`;
}

// ---------- подписки ----------
const mySubs = () => state.subs.filter((x) => x.currency === state.settings.currency);
function soonText(iso) {
  const t = c.toDate(today()); t.setDate(t.getDate() + 1);
  return iso === c.isoDate(t) ? 'Завтра' : dateText(iso, { day: 'numeric', month: 'long', weekday: 'short' });
}
const subRow = (x, note) => `<button class="row entry" data-act="sub" data-id="${x.id}">
    <span class="badge">${icon(c.catOf(x.cat).icon)}</span>
    <span class="what"><b>${esc(x.name)}</b><small>${note}</small></span>
    <span class="sum">${money(x.amount, x.currency)}</span></button>`;

function soonBlock() {
  const list = c.upcoming(mySubs(), today());
  return list.length ? `<h2>Скоро спишется</h2><div class="group">${list.map((x) => subRow(x, soonText(c.nextCharge(x)))).join('')}</div>` : '';
}

function viewPlans() {
  const list = [...state.subs].sort((a, b) => b.active - a.active || c.nextCharge(a).localeCompare(c.nextCharge(b)));
  const perMonth = c.CURRENCIES.map((x) => [x.id, c.sum(list.filter((s) => s.active && s.currency === x.id))])
    .filter(([, v]) => v).map(([id, v]) => money(v, id));
  return `${head('Планы')}
  <div class="h2" id="subs"><h2>Подписки и платежи</h2><button class="pill" data-act="sub">Добавить</button></div>
  ${list.length ? `<div class="group">${list.map((x) => subRow(x, x.active
    ? `Следующее: ${dateText(c.nextCharge(x), { day: 'numeric', month: 'long' }).toLowerCase()}` : 'На паузе')).join('')}</div>
    <p class="hint">В месяц: ${perMonth.join(', ') || 'ничего, все на паузе'}. Расход записывается сам в день списания.</p>`
    : `<p class="empty">Добавьте Netflix, связь или аренду. Расход будет записываться сам в нужный день, а на главной будет видно, что спишется скоро.</p>`}
  ${goalsBlock()}
  ${debtsBlock()}`;
}

// ---------- копилки ----------
function goalsBlock() {
  const list = state.goals;
  const L = 2 * Math.PI * 19;
  const ring = (share) => `<svg viewBox="0 0 46 46" aria-hidden="true"><circle class="track" cx="23" cy="23" r="19" fill="none" stroke="currentColor" stroke-width="4"/>
    <circle class="k-in" cx="23" cy="23" r="19" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-dasharray="${Math.min(1, share) * L} ${L}"/></svg>`;
  return `<div class="h2" id="goals"><h2>Копилки</h2><button class="pill" data-act="goal">Добавить</button></div>
  ${list.length ? `<div class="jars">${list.map((g) => `<button class="jar entry" data-act="goal" data-id="${g.id}">
    ${ring(g.saved / g.target)}<b>${esc(g.name)}</b>
    <span class="sum">${money(g.saved, g.currency)}</span><small>${g.saved >= g.target ? 'цель достигнута' : `из ${money(g.target, g.currency)}`}</small></button>`).join('')}</div>
    <p class="hint">Отложенное вычитается из баланса доходов на второй карте, но не считается расходом.</p>`
    : `<p class="empty">Например, «Отпуск» на 40 000 ₴. Откладывайте понемногу и смотрите, сколько осталось до цели.</p>`}`;
}

function openGoal(goal) {
  editingGoal = goal;
  const currency = goal?.currency ?? state.settings.currency;
  $('goal-title').textContent = goal ? goal.name : 'Новая копилка';
  $('goal-target').value = goal ? asInput(goal.target) : '';
  $('goal-currency').textContent = symbol(currency);
  $('goal-currencies').innerHTML = c.CURRENCIES.map((x) => `<label><input type="radio" name="currency" class="sr" value="${x.id}" ${x.id === currency ? 'checked' : ''} ${goal?.saved && x.id !== currency ? 'disabled' : ''}><span>${symbol(x.id)} ${x.name}</span></label>`).join('');
  $('goal-name').value = goal?.name ?? '';
  $('goal-saved').hidden = !goal;
  if (goal) $('goal-saved-text').textContent = `Отложено ${money(goal.saved, goal.currency)} из ${money(goal.target, goal.currency)}`;
  $('goal-error').textContent = '';
  $('goal-delete').hidden = !goal;
  $('goal').showModal();
  if (goal) $('goal-title').focus();
  else $('goal-target').focus();
}

$('goal-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const fail = (text, field) => { $('goal-error').textContent = text; field.focus(); };
  const target = c.parseAmount($('goal-target').value);
  if (!target) return fail('Введите цель больше нуля, например 40000', $('goal-target'));
  const name = $('goal-name').value.trim();
  if (!name) return fail('Введите название, например Отпуск', $('goal-name'));
  const was = editingGoal;
  const goal = c.cleanGoal({ id: was?.id ?? crypto.randomUUID(), saved: was?.saved ?? 0, name, target, currency: ev.target.elements.currency.value });
  if (!commit({ ...state, goals: was ? state.goals.map((g) => (g.id === goal.id ? goal : g)) : [...state.goals, goal] })) {
    return fail('Не удалось сохранить: в телефоне не хватает места', $('goal-target'));
  }
  $('goal').close();
  toast(was ? 'Копилка сохранена' : `Копилка «${goal.name}» создана`);
});
$('goal-target').addEventListener('input', () => { $('goal-error').textContent = ''; });
$('goal-currencies').addEventListener('change', (ev) => { $('goal-currency').textContent = symbol(ev.target.value); });

function moveGoal(b) {
  const g = editingGoal;
  const put = b.dataset.dir === 'in';
  const text = prompt(put ? `Сколько отложить в «${g.name}», ${symbol(g.currency)}?` : `Сколько забрать из «${g.name}», ${symbol(g.currency)}? Сейчас там ${money(g.saved, g.currency)}.`);
  if (text === null) return;
  const amount = c.parseAmount(text);
  if (!amount) return toast('Сумма не принята: введите число больше нуля');
  if (!put && amount > g.saved) return toast(`В копилке только ${money(g.saved, g.currency)}`);
  const next = { ...g, saved: g.saved + (put ? amount : -amount) };
  if (!commit({ ...state, goals: state.goals.map((x) => (x.id === g.id ? next : x)) })) return;
  $('goal').close();
  toast(`${put ? 'Отложено' : 'Забрано'}: ${money(amount, g.currency)}. В копилке ${money(next.saved, g.currency)}${next.saved >= next.target ? ', цель достигнута' : ''}`);
}

function removeGoal() {
  const gone = editingGoal;
  if (!commit({ ...state, goals: state.goals.filter((g) => g.id !== gone.id) })) return;
  $('goal').close();
  toast(gone.saved ? `Копилка удалена, ${money(gone.saved, gone.currency)} вернулись в баланс` : 'Копилка удалена', () => commit({ ...state, goals: [...state.goals, gone] }));
}

// ---------- долги ----------
const debtRow = (d) => `<button class="row entry" data-act="debt" data-id="${d.id}">
    <span class="badge">${icon('handshake')}</span>
    <span class="what"><b>${esc(d.who)}</b><small>${d.dir === 'lent' ? 'Я дал' : 'Я взял'}, ${dateText(d.date, { day: 'numeric', month: 'long' }).toLowerCase()}${d.note ? `, ${esc(d.note)}` : ''}</small></span>
    <span class="sum${d.dir === 'lent' && !d.done ? ' in' : ''}">${money(d.amount, d.currency)}${d.done ? '<small>вернули</small>' : ''}</span></button>`;

function debtsBlock() {
  const open = state.debts.filter((d) => !d.done).sort((a, b) => b.date.localeCompare(a.date));
  const closed = state.debts.filter((d) => d.done).sort((a, b) => b.date.localeCompare(a.date));
  const sums = c.CURRENCIES.map((x) => ({ id: x.id, ...c.debtTotals(state.debts, x.id) }));
  const say = (key) => sums.filter((x) => x[key]).map((x) => money(x[key], x.id)).join(', ');
  const lines = [say('lent') && `Вам должны: ${say('lent')}.`, say('borrowed') && `Вы должны: ${say('borrowed')}.`].filter(Boolean).join(' ');
  return `<div class="h2"><h2>Долги</h2><button class="pill" data-act="debt">Добавить</button></div>
  ${open.length ? `<div class="group">${open.map(debtRow).join('')}</div>` : ''}
  ${lines ? `<p class="hint">${lines}</p>` : ''}
  ${closed.length ? `<details class="closed"><summary>Закрытые долги: ${closed.length}</summary><div class="group">${closed.map(debtRow).join('')}</div></details>` : ''}
  ${state.debts.length ? '' : `<p class="empty">Запишите, кому вы дали в долг или у кого взяли, и отметьте, когда вернут.</p>`}`;
}

function openDebt(debt) {
  editingDebt = debt;
  const currency = debt?.currency ?? state.settings.currency;
  const dir = debt?.dir ?? 'lent';
  $('debt-title').textContent = debt ? 'Долг' : 'Новый долг';
  $('debt-dirs').innerHTML = [['lent', 'Я дал'], ['borrowed', 'Я взял']].map(([id, name]) => `<label><input type="radio" name="dir" class="sr" value="${id}" ${id === dir ? 'checked' : ''}><span>${name}</span></label>`).join('');
  $('debt-amount').value = debt ? asInput(debt.amount) : '';
  $('debt-currency').textContent = symbol(currency);
  $('debt-currencies').innerHTML = c.CURRENCIES.map((x) => `<label><input type="radio" name="currency" class="sr" value="${x.id}" ${x.id === currency ? 'checked' : ''}><span>${symbol(x.id)} ${x.name}</span></label>`).join('');
  $('debt-who').value = debt?.who ?? '';
  $('debt-date').max = debt && debt.date > today() ? debt.date : today();
  $('debt-date').value = debt?.date ?? today();
  $('debt-note').value = debt?.note ?? '';
  $('debt-done').checked = debt?.done ?? false;
  $('debt-done-row').hidden = !debt;
  $('debt-error').textContent = '';
  $('debt-delete').hidden = !debt;
  $('debt').showModal();
  if (debt) $('debt-title').focus();
  else $('debt-amount').focus();
}

$('debt-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const fail = (text, field) => { $('debt-error').textContent = text; field.focus(); };
  const amount = c.parseAmount($('debt-amount').value);
  if (!amount) return fail('Введите сумму больше нуля, например 500', $('debt-amount'));
  const who = $('debt-who').value.trim();
  if (!who) return fail('Напишите, кто: например Саша', $('debt-who'));
  if (!$('debt-date').checkValidity()) return fail('Выберите дату не позже сегодняшней', $('debt-date'));
  const was = editingDebt;
  const f = ev.target.elements;
  const debt = c.cleanDebt({ id: was?.id ?? crypto.randomUUID(), dir: f.dir.value, who, amount, currency: f.currency.value,
    date: $('debt-date').value, note: $('debt-note').value, done: was ? $('debt-done').checked : false });
  if (!commit({ ...state, debts: was ? state.debts.map((d) => (d.id === debt.id ? debt : d)) : [...state.debts, debt] })) {
    return fail('Не удалось сохранить: в телефоне не хватает места', $('debt-amount'));
  }
  $('debt').close();
  toast(debt.done && !was?.done ? `Долг закрыт: ${debt.who}` : was ? 'Долг сохранён' : `Записано: ${debt.dir === 'lent' ? 'вы дали' : 'вы взяли'} ${money(amount, debt.currency)}`);
});
$('debt-amount').addEventListener('input', () => { $('debt-error').textContent = ''; });
$('debt-currencies').addEventListener('change', (ev) => { $('debt-currency').textContent = symbol(ev.target.value); });

function removeDebt() {
  const gone = editingDebt;
  if (!commit({ ...state, debts: state.debts.filter((d) => d.id !== gone.id) })) return;
  $('debt').close();
  toast('Долг удалён', () => commit({ ...state, debts: [...state.debts, gone] }));
}

// Пропущенные списания записываются при открытии приложения.
function chargeDue() {
  const r = c.chargeSubs(state.subs, today());
  if (!r.entries.length) return;
  const { entries } = c.mergeEntries(state.entries, r.entries, state.settings.currency);
  if (commit({ ...state, entries, subs: r.subs })) toast(`Записано по подпискам: ${[...new Set(r.entries.map((e) => e.note))].join(', ')}`);
}

function openSub(sub) {
  editingSub = sub;
  const currency = sub?.currency ?? state.settings.currency;
  $('sub-title').textContent = sub ? 'Подписка' : 'Новая подписка';
  $('sub-amount').value = sub ? asInput(sub.amount) : '';
  $('sub-currency').textContent = symbol(currency);
  $('sub-currencies').innerHTML = c.CURRENCIES.map((x) => `<label><input type="radio" name="currency" class="sr" value="${x.id}" ${x.id === currency ? 'checked' : ''}><span>${symbol(x.id)} ${x.name}</span></label>`).join('');
  const cat = sub?.cat ?? 'home';
  $('sub-cats').innerHTML = c.CATS.map((x) => tile(x, 'label', '', `<input type="radio" name="cat" class="sr" value="${x.id}" ${x.id === cat ? 'checked' : ''}>`)).join('');
  $('sub-name').value = sub?.name ?? '';
  $('sub-day').value = sub?.day ?? new Date().getDate();
  $('sub-active').checked = sub?.active ?? true;
  $('sub-active-row').hidden = !sub;
  $('sub-error').textContent = '';
  $('sub-delete').hidden = !sub;
  $('sub').showModal();
  if (sub) $('sub-title').focus();
  else $('sub-amount').focus();
}

$('sub-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const fail = (text, field) => { $('sub-error').textContent = text; field.focus(); };
  const amount = c.parseAmount($('sub-amount').value);
  if (!amount) return fail('Введите сумму больше нуля, например 199 или 9,99', $('sub-amount'));
  const name = $('sub-name').value.trim();
  if (!name) return fail('Введите название, например Netflix или Аренда', $('sub-name'));
  const day = Number($('sub-day').value);
  if (!Number.isInteger(day) || day < 1 || day > 31) return fail('День списания: число от 1 до 31', $('sub-day'));
  const t = today();
  const was = editingSub;
  const active = was ? $('sub-active').checked : true;
  // После паузы пропущенные месяцы не записываются.
  let done = was ? was.done : c.startDone(day, t);
  if (was && active && !was.active) done = [done, c.startDone(day, t)].sort().pop();
  const sub = c.cleanSub({ id: was?.id ?? crypto.randomUUID(), name, amount, day, done, active,
    currency: ev.target.elements.currency.value, cat: ev.target.elements.cat.value });
  if (!commit({ ...state, subs: was ? state.subs.map((x) => (x.id === sub.id ? sub : x)) : [...state.subs, sub] })) {
    return fail('Не удалось сохранить: в телефоне не хватает места', $('sub-amount'));
  }
  $('sub').close();
  toast(!active ? 'Подписка на паузе' : `${was ? 'Сохранено' : 'Подписка добавлена'}. Следующее списание: ${dateText(c.nextCharge(sub), { day: 'numeric', month: 'long' }).toLowerCase()}`);
  chargeDue();
});
$('sub-amount').addEventListener('input', () => { $('sub-error').textContent = ''; });
$('sub-currencies').addEventListener('change', (ev) => { $('sub-currency').textContent = symbol(ev.target.value); });

function removeSub() {
  const gone = editingSub;
  if (!commit({ ...state, subs: state.subs.filter((x) => x.id !== gone.id) })) return;
  $('sub').close();
  toast('Подписка удалена. Записанные расходы остались', () => commit({ ...state, subs: [...state.subs, gone] }));
}

const TABS = [
  { id: 'today', name: 'Главная', icon: 'wallet', draw: viewToday },
  { id: 'history', name: 'История', icon: 'clock-counter-clockwise', draw: viewHistory },
  { id: 'overview', name: 'Обзор', icon: 'chart-donut', draw: viewOverview },
  { id: 'plans', name: 'Планы', icon: 'calendar-check', draw: viewPlans },
  { id: 'profile', name: 'Профиль', icon: 'user', draw: viewProfile },
];

function applyTheme() {
  const t = state.settings.theme;
  if (t === 'dark') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  const light = t === 'light' || (t === 'auto' && matchMedia('(prefers-color-scheme: light)').matches);
  document.querySelector('meta[name="theme-color"]').content = light ? '#eef2ef' : '#030504';
}
matchMedia('(prefers-color-scheme: light)').addEventListener('change', applyTheme);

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
  applyTheme();
  view.innerHTML = TABS.find((t) => t.id === tab).draw();
  const box = view.querySelector('.cards');
  if (box) { box.scrollLeft = cardsX; dots(); }
  if (tab === 'profile') fillProfile();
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
  saveLabel();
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
    ...state,
    entries: editing ? state.entries.map((e) => (e.id === entry.id ? entry : e)) : [...state.entries, entry],
    settings: { ...state.settings, currency: entry.currency },
  });
  if (!saved) return fail('Не удалось сохранить: в телефоне не хватает места', $('f-amount'));
  $('entry').close();
  if (c.isIncome(entry)) view.querySelector('.cards')?.scrollTo({ left: 1e5 }); // показать баланс доходов
  toast(`${editing ? 'Изменено' : 'Записано'}: ${c.isIncome(entry) ? '+' : ''}${money(amount)}`);
});

// Кнопка повторяет сумму, чтобы перед записью было видно, что уйдёт в журнал.
function saveLabel() {
  const cents = c.parseAmount($('f-amount').value);
  const word = editing ? 'Сохранить' : 'Записать';
  $('entry-save').textContent = cents ? `${word} ${money(cents, $('entry-form').elements.currency.value)}` : word;
}
$('f-amount').addEventListener('input', () => { $('entry-error').textContent = ''; saveLabel(); });
$('f-cats').addEventListener('change', () => { $('f-hint').hidden = true; });
$('f-kinds').addEventListener('change', (ev) => drawCats(ev.target.value, editing && c.isIncome(editing) === (ev.target.value === 'income') ? editing.cat : ''));
$('f-currencies').addEventListener('change', (ev) => { $('f-currency').textContent = symbol(ev.target.value); saveLabel(); });

function removeEntry() {
  const gone = editing;
  if (!saveEntries(state.entries.filter((e) => e.id !== gone.id))) return;
  $('entry').close();
  $('op').close();
  toast(c.isIncome(gone) ? 'Доход удалён' : 'Расход удалён', () => saveEntries([...state.entries, gone]));
}

// Цифровые кнопки дописывают сумму: не больше двух знаков после запятой и не длиннее поля.
$('f-pad').addEventListener('click', (ev) => {
  const k = ev.target.closest('[data-key]')?.dataset.key;
  if (!k) return;
  const f = $('f-amount');
  let v = f.value;
  if (k === 'del') v = v.slice(0, -1);
  else if (k === ',') v = /[,.]/.test(v) ? v : `${v || '0'},`;
  else if (!/[,.]\d\d$/.test(v) && v.length < f.maxLength) v = v === '0' ? k : v + k;
  f.value = v;
  f.dispatchEvent(new Event('input'));
});
$('f-pad').querySelector('[data-key="del"]').innerHTML = icon('backspace');

// Карточка операции: что, сколько, когда и сколько уже ушло туда же в этом месяце.
function openOp(entry) {
  editing = entry;
  const cat = c.catOf(entry.cat);
  const inc = c.isIncome(entry);
  $('op-icon').innerHTML = icon(cat.icon);
  $('op-icon').className = `op-icon ${kc(entry.cat)}`;
  $('op-title').textContent = entry.note || cat.name;
  $('op-sum').textContent = `${inc ? '+' : '−'}${money(entry.amount, entry.currency)}`;
  $('op-sum').classList.toggle('in', inc);
  $('op-when').textContent = dateText(entry.date, { weekday: 'long', day: 'numeric', month: 'long', year: entry.date.slice(0, 4) === today().slice(0, 4) ? undefined : 'numeric' });
  $('op-rows').innerHTML = [['Категория', cat.name], ['Валюта', c.CURRENCIES.find((x) => x.id === entry.currency).name]]
    .map(([k, v]) => `<div class="row"><span>${k}</span><span class="val">${v}</span></div>`).join('');
  const m = entry.date.slice(0, 7);
  const same = c.ofMonth(state.entries.filter((e) => e.currency === entry.currency && e.cat === entry.cat), m);
  const lines = [];
  if (entry.note) {
    const key = entry.note.toLowerCase();
    const here = same.filter((e) => e.note.toLowerCase() === key);
    if (here.length > 1) lines.push(`В «${esc(entry.note)}» за ${monthName(m).toLowerCase()}: ${here.length} раз, ${money(c.sum(here), entry.currency)}.`);
  }
  const limit = !inc && state.settings.catLimits[entry.currency]?.[entry.cat];
  if (limit) lines.push(`На «${cat.name}» потрачено ${Math.round(c.sum(same) / limit * 100)}% лимита.`);
  $('op-hint').innerHTML = lines.join('<br>');
  $('op-hint').hidden = !lines.length;
  $('op-delete').textContent = inc ? 'Удалить доход' : 'Удалить расход';
  $('op').showModal();
  $('op-title').focus();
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
// ---------- профиль: тема, деньги, копии ----------
const THEME_NAMES = [['dark', 'Тёмная'], ['light', 'Светлая'], ['auto', 'Как в iPhone']];
function viewProfile() {
  const { limits, currency, backupAt, theme } = state.settings;
  const limit = limits[currency];
  return `<div class="top"><div><h1>Профиль</h1><p>Записей за всё время: ${state.entries.length}</p></div></div>
  <h2>Тема</h2>
  <div class="segment" id="s-theme">${THEME_NAMES.map(([id, name]) => `<label><input type="radio" name="theme" class="sr" value="${id}" ${id === theme ? 'checked' : ''}><span>${name}</span></label>`).join('')}</div>
  <h2>Деньги</h2>
  <div class="group">
    <label class="row"><span>Валюта</span><select id="s-currency" data-currency>${currencyOptions()}</select></label>
    <label class="row"><span>Лимит на месяц, ${symbol(currency)}</span><input id="s-limit" inputmode="decimal" placeholder="Без лимита" maxlength="14" enterkeyhint="done" aria-describedby="s-error" value="${limit ? asInput(limit) : ''}"></label>
  </div>
  <p id="s-error" class="error" role="alert"></p>
  <p class="hint">У каждой валюты свои записи и свой лимит. Суммы не пересчитываются. Лимиты по категориям задаются в «Обзоре».</p>
  <h2>Копия на сервере</h2>
  <div class="group" id="s-server"></div>
  <p class="hint" id="s-server-note"></p>
  <h2>Копия файлом</h2>
  <div class="group">
    <button type="button" class="row link" data-act="backup">Сохранить копию</button>
    <label class="row link">Восстановить из копии<input type="file" id="s-restore" class="sr" accept=".json,application/json"></label>
    <button type="button" class="row link" data-act="csv">Выгрузить таблицу CSV</button>
  </div>
  <p class="hint">${server.key ? 'Копия файлом нужна, только если хотите хранить её у себя.' : 'Записи хранятся только в этом телефоне. Если удалить приложение, они исчезнут.'} Последняя копия файлом: ${
    backupAt ? new Intl.DateTimeFormat('ru', { dateStyle: 'long' }).format(backupAt) : 'ещё не сохранялась.'}</p>
  <button type="button" class="danger" data-act="wipe">Удалить все данные</button>
  <p class="hint version" id="s-version"></p>`;
}
// Части профиля, которые зависят от сервера и кэша, дорисовываются после разметки.
function fillProfile() {
  serverBlock();
  caches.keys().then((keys) => {
    const v = keys.filter((k) => k.startsWith('traty-')).map((k) => Number(k.slice(6))).sort((a, b) => b - a)[0];
    if ($('s-version')) $('s-version').textContent = v ? `MyPay, версия ${v}` : '';
  }).catch(() => {});
}

// Лимит сохраняется по окончании ввода: сохранение перерисовывает экран.
view.addEventListener('change', (ev) => {
  if (ev.target.id === 's-limit') {
    const text = ev.target.value.trim();
    const limit = text ? c.parseAmount(text) : 0;
    if (limit === null) { $('s-error').textContent = 'Лимит не сохранён: введите число больше нуля или оставьте поле пустым'; return; }
    saveSettings({ limits: { ...state.settings.limits, [state.settings.currency]: limit } });
    toast(limit ? `Лимит на месяц: ${money(limit)}` : 'Лимит убран');
  }
  if (ev.target.name === 'theme') saveSettings({ theme: ev.target.value });
});
document.addEventListener('change', (ev) => {
  if (!ev.target.matches('[data-currency]')) return;
  const id = ev.target.id;
  saveSettings({ currency: ev.target.value });
  $(id)?.focus(); // экран перерисован, фокус возвращается на место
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

const snapshot = (space) => JSON.stringify({ app: 'mypay', entries: state.entries, subs: state.subs, goals: state.goals, debts: state.debts, settings: state.settings }, null, space);

async function backup() {
  if (await shareFile(`mypay-${today()}.json`, 'application/json', snapshot(1))) saveSettings({ backupAt: Date.now() });
}

// Копия из файла или с сервера добавляется к тому, что есть: ничего не стирается.
function mergeBackup(data) {
  const fresh = state.entries.length === 0;
  const { entries, added, rejected } = c.mergeEntries(state.entries, data.entries, c.cleanSettings(data.settings).currency);
  // Подписки, копилки и долги добавляются, уже существующие не меняются.
  const got = lists(data);
  const merged = Object.fromEntries(Object.keys(got).map((k) => {
    const ids = new Set(state[k].map((x) => x.id));
    return [k, [...state[k], ...got[k].filter((x) => !ids.has(x.id))]];
  }));
  if (!commit({ entries, ...merged, settings: fresh ? c.cleanSettings(data.settings) : state.settings })) return null;
  return `Добавлено записей: ${added}${rejected ? `, пропущено испорченных: ${rejected}` : ''}`;
}
const isBackup = (data) => ['traty', 'mypay'].includes(data?.app) && Array.isArray(data.entries);

view.addEventListener('change', async (ev) => {
  if (ev.target.id !== 's-restore') return;
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  let data;
  try {
    data = JSON.parse(await file.text());
    if (!isBackup(data)) throw new Error('format');
  } catch {
    $('s-error').textContent = 'Это не копия MyPay. Выберите файл mypay-….json или traty-….json';
    return;
  }
  const text = mergeBackup(data);
  if (text) toast(text);
});

// ---------- сервер: копия и уведомления ----------
// Ключ лежит отдельно от записей и в копию не попадает. Сервер хранит только его хэш.
const API = 'https://mypay-api.mypay-api.workers.dev';
const SERVER = 'mypay.server';
let server = readServer();
function readServer() {
  try { return JSON.parse(localStorage.getItem(SERVER)) ?? {}; } catch { return {}; }
}
function saveServer(patch) {
  server = patch ? { ...server, ...patch } : {};
  if (patch) localStorage.setItem(SERVER, JSON.stringify(server));
  else localStorage.removeItem(SERVER);
  if ($('s-server')) serverBlock();
}
const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (ch) => ch.charCodeAt(0));
const isKey = (k) => /^[A-Za-z0-9_-]{43}$/.test(k);

async function api(method, path, body, key = server.key) {
  const res = await fetch(API + path, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
  });
  if (!res.ok) throw Object.assign(new Error(`api ${res.status}`), { status: res.status });
  return res.json();
}

let syncTimer;
let syncing = false;
function syncSoon() {
  clearTimeout(syncTimer);
  if (server.key) syncTimer = setTimeout(sync, 5000);
}
// Без сети копия уйдёт позже: при следующем изменении, открытии приложения или появлении сети.
async function sync() {
  if (!server.key || syncing || !navigator.onLine) return;
  syncing = true;
  clearTimeout(syncTimer);
  try {
    await pullInbox();
    const { at } = await api('PUT', '/api/backup', snapshot());
    await api('PUT', '/api/schedule', c.reminders(state.subs, Date.now(), money));
    saveServer({ at, failed: false });
  } catch {
    saveServer({ failed: true });
  } finally {
    syncing = false;
  }
}

// Покупки, которые Быстрая команда прислала после оплаты. С сервера стираются только записанные.
async function pullInbox() {
  const { items } = await api('GET', '/api/inbox');
  if (!items.length) return;
  const got = items.map((x) => c.fromInbox(x, state.entries, state.settings.currency)).filter(Boolean);
  const { entries, added } = c.mergeEntries(state.entries, got, state.settings.currency);
  if (added && !commit({ ...state, entries })) return;
  await api('DELETE', `/api/inbox?upto=${items.at(-1).id}`);
  if (added) toast(`Из Apple Pay: ${got.map((e) => `${e.note || c.catOf(e.cat).name} ${money(e.amount, e.currency)}`).join(', ')}`);
}

// Ключ для команды умеет только добавлять покупки. Новый ключ отключает прежний.
async function inboxKey() {
  if (server.addKey && !confirm('Сделать новый ключ? Команда со старым ключом перестанет записывать покупки.')) return;
  const key = b64u(crypto.getRandomValues(new Uint8Array(32)));
  try { await api('PUT', '/api/inbox-key', { key }); } catch { return offline(); }
  saveServer({ addKey: key });
  showKey(key, 'Ключ для команды', 'Вставьте ключ в Быструю команду, в заголовок Authorization после слова Bearer. Этот ключ умеет только добавлять покупки: записи по нему не прочитать.');
}

function serverBlock() {
  const when = (at) => {
    const d = new Date(at);
    const day = c.isoDate(d) === today() ? 'сегодня' : dateText(c.isoDate(d), { day: 'numeric', month: 'long' }).toLowerCase();
    return `${day} ${d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })}`;
  };
  const canPush = 'PushManager' in window && 'Notification' in window;
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  $('s-server').innerHTML = server.key ? `
    <button type="button" class="row link" data-act="srvsync">Отправить копию сейчас</button>
    ${!canPush ? '' : server.push
      ? '<button type="button" class="row link" data-act="srvpushoff">Выключить уведомления</button>'
      : `<button type="button" class="row link" data-act="srvpush" ${installed ? '' : 'disabled'}>Включить уведомления</button>`}
    <button type="button" class="row link" data-act="srvkey">Показать ключ</button>
    <button type="button" class="row link" data-act="srvadd">${server.addKey ? 'Новый ключ для команды Apple Pay' : 'Ключ для команды Apple Pay'}</button>
    <button type="button" class="row link" data-act="srvoff">Отключить на этом телефоне</button>`
    : `<button type="button" class="row link" data-act="srvon">Включить копию на сервере</button>
    <button type="button" class="row link" data-act="srvrestore">Восстановить с сервера по ключу</button>`;
  $('s-server-note').textContent = !server.key
    ? 'Телефон сам отправляет копию после каждого изменения. Понадобится ключ: сохраните его в приложении «Пароли».'
    : `${server.failed ? 'Последняя отправка не удалась, телефон повторит позже. ' : ''}${server.at ? `Копия на сервере: ${when(server.at)}.` : 'Копия ещё не отправлена.'}${
      canPush && !installed && !server.push ? ' Уведомления работают, когда MyPay добавлено на экран «Домой».' : ''}${
      server.push ? ' Уведомления приходят за день до списания подписки.' : ''}`;
}

const KEY_HINT = $('key-hint').textContent;
function showKey(key = server.key, title = 'Ключ копии', hint = KEY_HINT) {
  $('key-text').value = key;
  $('key-title').textContent = title;
  $('key-hint').textContent = hint;
  $('srvkey').showModal();
}
$('key-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('key-text').value); toast('Ключ скопирован'); }
  catch { $('key-text').select(); toast('Не удалось скопировать: выделите ключ и скопируйте вручную'); }
});

const offline = () => toast('Нет связи с сервером. Попробуйте позже');

async function serverOn() {
  const key = b64u(crypto.getRandomValues(new Uint8Array(32)));
  try {
    await api('POST', '/api/register', undefined, key);
  } catch (e) {
    if (e.status === 403) return toast('На сервере уже есть другой ключ. Нажмите «Восстановить с сервера по ключу» и вставьте его');
    return offline();
  }
  saveServer({ key, at: 0, failed: false });
  showKey();
  sync();
}

async function serverRestore() {
  const key = prompt('Вставьте ключ копии')?.trim();
  if (!key) return;
  if (!isKey(key)) return toast('Это не ключ MyPay: ключ состоит из 43 букв и цифр');
  let got;
  try {
    got = await api('GET', '/api/backup', undefined, key);
  } catch (e) {
    return e.status === 401 ? toast('Ключ не подошёл') : offline();
  }
  saveServer({ key, at: got.at ?? 0, failed: false });
  if (!got.at) return toast('На сервере пока нет копии. Ключ сохранён, копия начнёт отправляться');
  if (!isBackup(got.data)) return toast('Копия на сервере повреждена, записи не изменены');
  const text = mergeBackup(got.data);
  if (text) toast(text);
}

async function pushOn() {
  if (await Notification.requestPermission() !== 'granted') {
    return toast('Уведомления запрещены. Разрешите их в Настройках iPhone: Уведомления, MyPay');
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    const { key } = await (await fetch(`${API}/api/vapid`)).json();
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(key) });
    await api('PUT', '/api/push', sub.toJSON());
  } catch {
    return toast('Не удалось включить уведомления. Проверьте связь и попробуйте ещё раз');
  }
  saveServer({ push: true });
  sync();
  toast('Уведомления включены: за день до списания подписки');
}

async function pushOff(quiet) {
  try {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    await sub?.unsubscribe();
    await api('DELETE', '/api/push');
  } catch {
    if (!quiet) return offline();
  }
  if (server.key) saveServer({ push: false });
  if (!quiet) toast('Уведомления выключены');
}

async function serverOff() {
  if (!confirm('Отключить копию на этом телефоне? Копии на сервере останутся, вернуть их можно по ключу.')) return;
  if (server.push) await pushOff(true);
  saveServer(null);
  toast('Копия на сервере отключена на этом телефоне');
}

function wipe() {
  if (!confirm(`Удалить все записи (${state.entries.length}) и настройки? Вернуть их можно будет только из резервной копии.`)) return;
  if (!commit({ entries: [], ...lists(), settings: c.cleanSettings() })) return;
  toast('Все данные удалены');
}

// ---------- события ----------
const ACTS = {
  tab: (b) => { tab = b.dataset.tab; cardsX = 0; query = ''; month = today().slice(0, 7); render(); scrollTo(0, 0); $('tabs').querySelector('[aria-current]').focus(); },
  month: (b) => { month = c.shiftMonth(month, Number(b.dataset.by)); render(); },
  add: (b) => openEntry(null, b.dataset.cat ?? (lastOf(b.dataset.kind) || (b.dataset.kind === 'income' ? c.INCOME : c.CATS)[0].id)),
  edit: (b) => openEntry(state.entries.find((e) => e.id === b.dataset.id)),
  paste: pastePayment,
  delete: removeEntry,
  op: (b) => openOp(state.entries.find((e) => e.id === b.dataset.id)),
  opedit: () => { $('op').close(); openEntry(editing); },
  go: (b) => { ACTS.tab(b); document.getElementById(b.dataset.to)?.scrollIntoView(); },
  close: (b) => b.closest('dialog').close(),
  backup,
  csv: () => shareFile(`mypay-${today()}.csv`, 'text/csv', c.toCsv(state.entries)),
  wipe,
  catlimit: setCatLimit,
  sub: (b) => openSub(state.subs.find((x) => x.id === b.dataset.id) ?? null),
  subdelete: removeSub,
  goal: (b) => openGoal(state.goals.find((g) => g.id === b.dataset.id) ?? null),
  goalmove: moveGoal,
  goaldelete: removeGoal,
  debt: (b) => openDebt(state.debts.find((d) => d.id === b.dataset.id) ?? null),
  debtdelete: removeDebt,
  srvon: serverOn,
  srvrestore: serverRestore,
  srvsync: () => sync().then(() => toast(server.failed ? 'Не удалось отправить копию. Проверьте связь' : 'Копия отправлена')),
  srvkey: () => showKey(),
  srvadd: inboxKey,
  srvpush: pushOn,
  srvpushoff: () => pushOff(false),
  srvoff: serverOff,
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

document.addEventListener('visibilitychange', () => { if (!document.hidden) { chargeDue(); render(); sync(); } }); // после полуночи «Сегодня» меняется
addEventListener('online', sync);
addEventListener('storage', (ev) => { if (ev.key === KEY || ev.key === null) { state = load(); render(); } });

view.addEventListener('input', (ev) => {
  if (ev.target.id !== 'q') return;
  query = ev.target.value;
  $('hist').innerHTML = historyList();
});

chargeDue();
render();
sync();
if (navigator.serviceWorker) {
  // Новая версия показывается сразу, но не посреди ввода расхода.
  if (navigator.serviceWorker.controller) {
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!document.querySelector('dialog[open]')) location.reload(); });
  }
  // Приложение с экрана «Домой» на iOS часто не перезапускается, а возвращается из фона: проверяем обновление при каждом возврате.
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  });
}
