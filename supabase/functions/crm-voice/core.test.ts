// deno test — проверки чистой логики голосовой заявки (без сети)
import assert from 'node:assert/strict';
import { applyLead, buildMessages, LEAD_SCHEMA, nickFrom, normalize, STAGES, summary, todayTbilisi, type DB } from './core.ts';

Deno.test('nickFrom: ссылки на профиль, @ник и не-профили', () => {
  assert.equal(nickFrom('https://www.instagram.com/anna.k?igsh=MWx0eXZ5'), 'anna.k');
  assert.equal(nickFrom('https://instagram.com/fregat.batumi/'), 'fregat.batumi');
  assert.equal(nickFrom('Посмотрите профиль @olga_s.'), 'olga_s');
  assert.equal(nickFrom('https://www.instagram.com/p/C1abcDEF/'), '');
  assert.equal(nickFrom('https://www.instagram.com/reel/C1abc/'), '');
  assert.equal(nickFrom(''), '');
});

Deno.test('todayTbilisi: дата по Батуми, а не по UTC', () => {
  // 22:30 UTC 28.11 — в Батуми (UTC+4) уже 29.11
  const t = todayTbilisi(new Date('2026-11-28T22:30:00Z'));
  assert.equal(t.date, '2026-11-29');
  assert.equal(t.weekday, 'воскресенье');
});

Deno.test('buildMessages: дата, ник и известные клиенты попадают в промпт', () => {
  const [sys, user] = buildMessages('Анна, портрет завтра', 'anna.k', [{ id: 'c1', name: 'Анна', ig: 'anna.k' }], { date: '2026-11-29', weekday: 'воскресенье' });
  assert.match(sys.content, /2026-11-29, воскресенье/);
  assert.match(sys.content, /@anna\.k/);
  assert.match(sys.content, /"id":"c1"/);
  assert.equal(user.content, 'Анна, портрет завтра');
  assert.deepEqual(LEAD_SCHEMA.schema.required.sort(), Object.keys(LEAD_SCHEMA.schema.properties).sort());
});

Deno.test('normalize: мусор от модели приводится к допустимым значениям', () => {
  const l = normalize({ name: '  ', category: 'Бар', source: 'TikTok', date: '3 декабря', time: '25:00', price: '350', paid: 900, stage: 'Готово', wa: '+995 555-00-01-11', tg: '@nino' }, 'anna.k');
  assert.equal(l.name, '@anna.k');
  assert.equal(l.category, '');
  assert.equal(normalize({ cert: '0007' }, '').category, 'Сертификат');
  assert.equal(l.source, 'Instagram');
  assert.equal(l.date, '');
  assert.equal(l.time, '');
  assert.equal(l.price, 350);
  assert.equal(l.paid, 350); // оплачено не больше цены
  assert.equal(l.stage, 'Предоплата');
  assert.equal(l.wa, '+995555000111');
  assert.equal(l.tg, 'nino');
  assert.ok(STAGES.includes(normalize({}, '').stage));
  assert.equal(normalize({}, '').source, 'Другое');
});

const lead = (over = {}) => normalize({ name: 'Анна', category: 'Love story', source: 'Сарафан', referrer: 'Нино', date: '2026-12-03', time: '18:00', place: 'Старый город', price: 350, paid: 100, stage: 'Предоплата', ...over }, 'anna.k');
let n = 0;
const id = () => 'id' + ++n;

Deno.test('applyLead: новый клиент и съёмка, исходная база не меняется', () => {
  const db: DB = { clients: [], orders: [], certs: [] };
  const r = applyLead(db, lead(), 'anna.k', 'Анна лав стори', '2026-11-29', id);
  assert.equal(db.clients.length, 0);
  assert.equal(r.isNew, true);
  assert.equal(r.db.clients[0].ig, 'anna.k');
  assert.equal(r.db.orders[0].clientId, r.client.id);
  assert.equal(r.db.orders[0].price, '350');
  assert.match(String(r.db.orders[0].notes), /🎙 Анна лав стори/);
});

Deno.test('applyLead: повторный по нику — без дубля, заполненное не перезаписывается', () => {
  const db: DB = { clients: [{ id: 'c1', name: 'Анна Ковальчук', ig: 'Anna.K', wa: '+111', tg: '' }], orders: [], certs: [] };
  const r = applyLead(db, lead({ wa: '+222', tg: 'anna_tg' }), 'anna.k', 'ещё съёмка', '2026-11-29', id);
  assert.equal(r.isNew, false);
  assert.equal(r.db.clients.length, 1);
  assert.equal(r.client.name, 'Анна Ковальчук');
  assert.equal(r.client.wa, '+111');
  assert.equal(r.client.tg, 'anna_tg');
  assert.equal(r.db.orders.length, 1);
});

Deno.test('applyLead: id от модели не перебивает другой ник', () => {
  const db: DB = { clients: [{ id: 'c1', name: 'Анна', ig: 'other.anna' }], orders: [], certs: [] };
  const r = applyLead(db, lead({ existing_client_id: 'c1' }), 'anna.k', 'x', '2026-11-29', id);
  assert.equal(r.isNew, true);
  assert.equal(r.db.clients.length, 2);
  // без ника доверяем id модели
  const r2 = applyLead(db, normalize({ existing_client_id: 'c1', name: 'Анна' }, ''), '', 'x', '2026-11-29', id);
  assert.equal(r2.isNew, false);
});

Deno.test('summary: короткая сводка для экрана iPhone', () => {
  const r = applyLead({ clients: [], orders: [], certs: [] }, lead(), 'anna.k', 'x', '2026-11-29', id);
  assert.equal(summary(r.client, r.order, r.isNew), '✅ Новый клиент: Анна (@anna.k)\nLove story · 03.12 18:00 · Старый город\n350 ₾, оплачено 100 · Предоплата · Сарафан');
  const empty = applyLead({ clients: [], orders: [], certs: [] }, normalize({}, ''), '', 'x', '2026-11-29', id);
  assert.match(summary(empty.client, empty.order, true), /дата не названа/);
});
