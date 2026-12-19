import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from './core.js';

const e = (id, amount, date, cat = 'food', note = '') => ({ id, amount, date, cat, note, ts: 1 });

test('сумма: запятая, точка, пробелы, мусор', () => {
  assert.equal(c.parseAmount('12,50'), 1250);
  assert.equal(c.parseAmount('1 200.5'), 120050);
  assert.equal(c.parseAmount('0,29'), 29);
  for (const bad of ['', '0', '-5', '1,234', 'abc', '1.2.3']) assert.equal(c.parseAmount(bad), null, bad);
});
test('месяцы: переход через год и високосный февраль', () => {
  assert.equal(c.shiftMonth('2026-12', 1), '2027-01');
  assert.equal(c.shiftMonth('2026-01', -1), '2025-12');
  assert.equal(c.daysInMonth('2028-02'), 29);
});
test('итоги по дням, месяцу и категориям', () => {
  const list = [e('a', 100, '2026-12-01'), e('b', 250, '2026-12-01', 'cafe'), e('c', 900, '2026-11-30')];
  assert.equal(c.byDay(list, '2026-12')[0], 350);
  assert.equal(c.byDay(list, '2026-12').length, 31);
  assert.equal(c.sum(c.ofMonth(list, '2026-11', 29)), 0);
  assert.deepEqual(c.byCategory(c.ofMonth(list, '2026-12')).map((x) => x.id), ['cafe', 'food']);
});
test('восстановление не меняет существующие записи и отбрасывает испорченные', () => {
  const r = c.mergeEntries([e('a', 100, '2026-12-01')], [
    e('a', 999, '2026-12-01'), e('b', 5, '2026-12-02', 'нет такой'), e('c', -1, '2026-12-02'),
    e('d', 5, '2026-02-31'), e('"><img>', 5, '2026-12-02'), null,
  ]);
  assert.equal(r.added, 1); assert.equal(r.rejected, 4);
  assert.equal(r.entries[0].amount, 100); assert.equal(r.entries[1].cat, 'other');
});
test('CSV экранирует кавычки и переводы строк', () => {
  assert.match(c.toCsv([{ ...e('a', 1250, '2026-12-01', 'cafe', 'кофе; "два"'), currency: 'UAH' }]), /12,50;UAH;"Кафе";"кофе; ""два"""$/);
});
test('валюта: старые данные сохраняют свою, новая запись хранит собственную', () => {
  const s = c.cleanSettings({ currency: 'EUR', limit: 5000 });
  assert.deepEqual(s.limits, { UAH: 0, USD: 0, EUR: 5000 });
  assert.deepEqual(c.cleanSettings(s), s);
  const r = c.mergeEntries([], [e('a', 1, '2026-12-01'), { ...e('b', 1, '2026-12-01'), currency: 'USD' }, { ...e('c', 1, '2026-12-01'), currency: '<b>' }], s.currency);
  assert.deepEqual(r.entries.map((x) => x.currency), ['EUR', 'USD', 'EUR']);
});
test('оплата из «Команд»: разные записи суммы, чужая валюта, мусор', () => {
  const p = (t) => { const r = c.parsePayment(t); return r && (r.unknown ?? [r.amount, r.currency]); };
  for (const [t, want] of [
    ['12,34 €', [1234, 'EUR']], ['€12.34', [1234, 'EUR']], ['€ 1.234,56', [123456, 'EUR']], ['$1,234.56', [123456, 'USD']],
    ['1\u00a0234,50\u00a0₴', [123450, 'UAH']], ['€1.234', [123400, 'EUR']], ['-5,00 EUR', [500, 'EUR']], ['7', [700, null]], ['€ 12,5', [1250, 'EUR']],
    ['12,00 zł', 'ZŁ'], ['CA$5.00', 'CA$'], ['', null], ['привет', null], ['€0,00', null], ['12 34 a 5', null], ['1 constructor', 'CONSTRUCTOR'],
  ]) assert.deepEqual(p(t), want, t);
  assert.equal(c.parsePayment('€4,20\r\n Albert Heijn \nлишнее').note, 'Albert Heijn');
});

test('доходы: отдельно от расходов, сохраняются в копии и CSV', () => {
  const list = [e('a', 100, '2026-12-01'), e('b', 5000, '2026-12-01', 'salary'), e('c', 7, '2026-12-01', 'gift')];
  assert.deepEqual(c.expenses(list).map((x) => x.id), ['a']);
  assert.equal(c.sum(c.incomes(list)), 5007);
  assert.equal(c.byDay(c.expenses(list), '2026-12')[0], 100);
  assert.equal(c.mergeEntries([], list).entries[1].cat, 'salary');
  assert.match(c.toCsv([{ ...list[1], currency: 'EUR' }]), /2026-12-01;Доход;50,00;EUR;"Зарплата";""$/);
});

test('баланс доходов: расходы уменьшают его только с даты первого дохода', () => {
  assert.equal(c.balance([e('a', 100, '2026-12-01')]), null);
  const list = [e('a', 900, '2026-11-01'), e('b', 5000, '2026-11-10', 'salary'), e('c', 300, '2026-11-10'), e('d', 6000, '2026-12-01'), e('f', 200, '2026-12-02', 'gift')];
  assert.deepEqual(c.balance(list), { from: '2026-11-10', left: 5200 - 6300 });
});
test('память магазинов: номера и города не мешают, свежее важнее', () => {
  const t = (id, cat, note, ts) => ({ ...e(id, 100, '2026-12-01', cat, note), ts });
  const list = [t('a', 'food', 'SILPO 123 KYIV', 1), t('b', 'fun', 'Apple Music', 2), t('c', 'tech', 'Apple Store', 3), t('d', 'cafe', 'Silpo 9, Lviv', 4)];
  assert.equal(c.rememberCat(list, 'Silpo 456 Kyiv'), 'food');
  assert.equal(c.rememberCat(list, 'SILPO 77'), 'cafe');
  assert.equal(c.rememberCat(list, 'APPLE STORE 5'), 'tech');
  assert.equal(c.rememberCat(list, 'Новус'), '');
  assert.equal(c.rememberCat(list, ''), '');
  assert.equal(c.rememberCat([t('i', 'salary', 'Silpo', 9)], 'Silpo'), '');
});
test('подписки: пропущенные месяцы, короткий февраль, без повторов, пауза', () => {
  const s = c.cleanSub({ id: 'nf', name: ' Netflix ', amount: 999, currency: 'EUR', cat: 'fun', day: 31, done: '2026-12' });
  assert.equal(s.name, 'Netflix');
  const r = c.chargeSubs([s], '2027-03-01', 5);
  assert.deepEqual(r.entries.map((e) => [e.id, e.date]), [['nf-2027-01', '2027-01-31'], ['nf-2027-02', '2027-02-28']]);
  assert.equal(r.subs[0].done, '2027-02');
  assert.equal(c.chargeSubs(r.subs, '2027-03-01').entries.length, 0);
  assert.equal(c.chargeSubs([{ ...s, active: false }], '2027-05-01').entries.length, 0);
  assert.equal(c.cleanSub({ ...s, day: 32 }), null);
  assert.equal(c.cleanSub({ ...s, cat: 'salary' }).cat, 'other');
});
test('подписки: старт, ближайшие списания', () => {
  assert.equal(c.startDone(14, '2026-12-14'), '2026-11'); // сегодняшнее списание создаётся
  assert.equal(c.startDone(20, '2026-12-14'), '2026-11'); // спишется 20 декабря
  assert.equal(c.startDone(10, '2026-12-14'), '2026-12'); // 10 декабря прошло, ждём января
  const subs = [
    { id: 'a', name: 'A', amount: 1, day: 16, done: '2026-11', active: true },
    { id: 'b', name: 'B', amount: 1, day: 2, done: '2026-12', active: true },
    { id: 'c', name: 'C', amount: 1, day: 30, done: '2026-11', active: true },
    { id: 'd', name: 'D', amount: 1, day: 15, done: '2026-11', active: false },
  ];
  assert.deepEqual(c.upcoming(subs, '2026-12-28').map((s) => s.id), ['c', 'b']);
  assert.deepEqual(c.upcoming(subs, '2026-12-14').map((s) => s.id), ['a']);
});
test('прогноз: темп плюс подписки точно, до 3-го числа нет', () => {
  const subs = [{ id: 'nf', amount: 1000, day: 20, done: '2026-11', active: true }, { id: 'rent', amount: 5000, day: 1, done: '2026-12', active: true }];
  const list = [e('x', 3000, '2026-12-02'), e('rent-2026-12', 5000, '2026-12-01')];
  assert.equal(c.forecast(list, subs, '2026-12-10'), 3000 / 10 * 31 + 5000 + 1000);
  assert.equal(c.forecast(list, subs, '2026-12-02'), null);
});
test('поиск: заметка, категория, сумма', () => {
  const list = [e('a', 25000, '2026-12-01', 'food', 'Сильпо'), e('b', 25050, '2026-12-01', 'cafe'), e('c', 1250, '2026-12-01')];
  assert.deepEqual(c.search(list, 'сИль').map((x) => x.id), ['a']);
  assert.deepEqual(c.search(list, 'кафе').map((x) => x.id), ['b']);
  assert.deepEqual(c.search(list, '250').map((x) => x.id), ['a', 'b']);
  assert.deepEqual(c.search(list, '250,5').map((x) => x.id), ['b']);
  assert.deepEqual(c.search(list, '  '), []);
});
test('лимиты категорий: чистятся, доходные категории выкидываются', () => {
  const s = c.cleanSettings({ currency: 'EUR', catLimits: { EUR: { cafe: 30000, salary: 5, food: -1 }, XXX: { cafe: 1 } } });
  assert.deepEqual(s.catLimits, { UAH: {}, USD: {}, EUR: { cafe: 30000 } });
  assert.deepEqual(c.cleanSettings().catLimits, { UAH: {}, USD: {}, EUR: {} });
});
test('копилки: проверка, сумма по валюте', () => {
  const g = c.cleanGoal({ id: 'g1', name: '  Отпуск ', target: 4000000, saved: 1200000, currency: 'UAH' });
  assert.deepEqual(g, { id: 'g1', name: 'Отпуск', target: 4000000, saved: 1200000, currency: 'UAH' });
  assert.equal(c.cleanGoal({ ...g, target: 0 }), null);
  assert.equal(c.cleanGoal({ ...g, saved: -5 }).saved, 0);
  assert.equal(c.savedIn([g, { ...g, id: 'g2', saved: 500, currency: 'EUR' }, { ...g, id: 'g3', saved: 100 }], 'UAH'), 1200100);
});
test('долги: проверка, открытые суммы', () => {
  const d = { id: 'd1', dir: 'lent', who: 'Саша', amount: 50000, currency: 'UAH', date: '2026-12-10', note: '', done: false };
  assert.deepEqual(c.cleanDebt(d), d);
  assert.equal(c.cleanDebt({ ...d, who: ' ' }), null);
  assert.equal(c.cleanDebt({ ...d, dir: 'x' }), null);
  assert.equal(c.cleanDebt({ ...d, date: '2026-02-30' }), null);
  const list = [d, { ...d, id: 'd2', dir: 'borrowed', amount: 2000 }, { ...d, id: 'd3', done: true }, { ...d, id: 'd4', currency: 'EUR' }];
  assert.deepEqual(c.debtTotals(list, 'UAH'), { lent: 50000, borrowed: 2000 });
});
test('напоминания: за день до списания в 10:00, только будущие и активные', () => {
  const sub = { id: 's1', name: 'Netflix', amount: 30000, currency: 'UAH', cat: 'fun', day: 16, done: '2026-11', active: true };
  const now = new Date(2026, 11, 15, 9, 0).getTime();
  const fmt = (a, cur) => `${a / 100} ${cur}`;
  const r = c.reminders([sub, { ...sub, id: 's2', active: false }], now, fmt);
  assert.deepEqual(r.map((x) => [new Date(x.at).toString().slice(4, 21), x.tag]), [['Dec 15 2026 10:00', 's1-2026-12'], ['Jan 15 2027 10:00', 's1-2027-01']]);
  assert.equal(r[0].title, 'Завтра спишется Netflix');
  assert.equal(r[0].body, '300 UAH. Расход запишется сам.');
  assert.equal(c.reminders([sub], new Date(2026, 11, 15, 11, 0).getTime(), fmt).length, 1);
  assert.equal(c.reminders([{ ...sub, day: 31, done: '2027-01' }], now, fmt)[0].tag, 's1-2027-02');
  assert.equal(new Date(c.reminders([{ ...sub, day: 31, done: '2027-01' }], now, fmt)[0].at).getDate(), 27);
});

test('запись из Быстрой команды: сумма из Wallet, категория по названию или по магазину', () => {
  const at = new Date(2026, 11, 19, 14, 30).getTime();
  const one = (data, list = []) => c.fromInbox({ id: 7, at, data }, list, 'UAH');
  assert.deepEqual(one({ amount: '₴320,50', cat: 'Кафе', note: ' Aroma Kava ' }),
    { id: 'inbox-7', ts: at, amount: 32050, note: 'Aroma Kava', currency: 'UAH', cat: 'cafe', date: '2026-12-19' });
  assert.equal(one({ amount: '4,20 €', cat: 'food' }).currency, 'EUR');
  assert.equal(one({ amount: 99 }).amount, 9900);
  assert.equal(one({ amount: '100', cat: '', note: 'SILPO 12' }, [e('a', 1, '2026-12-01', 'home', 'Silpo Kyiv')]).cat, 'home');
  assert.equal(one({ amount: '100', cat: 'Зарплата' }).cat, 'other'); // доход командой не пишется
  for (const bad of [{ amount: '' }, { amount: 'abc' }, { amount: '5 ¥' }, null]) assert.equal(one(bad), null, JSON.stringify(bad));
  assert.equal(c.fromInbox({ id: 'x', at, data: { amount: '1' } }, []), null);
  // запись проходит ту же проверку, что и копия
  assert.equal(c.mergeEntries([], [one({ amount: '₴1' })], 'UAH').added, 1);
});
