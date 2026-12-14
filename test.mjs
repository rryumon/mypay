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
