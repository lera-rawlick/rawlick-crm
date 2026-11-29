// deno test — проверки построения календаря (без сети)
import assert from 'node:assert/strict';
import { buildBirthdayIcs, buildIcs, escapeText, fold } from './ics.ts';

const now = new Date('2026-11-29T10:00:00Z');
const db = {
  clients: [{ id: 'c1', name: 'Анна', source: 'Instagram', ig: 'anna.k' }],
  orders: [
    { id: 'o1', clientId: 'c1', category: 'Love story', date: '2026-12-03', time: '18:00', place: 'Старый город, у фонтана', price: '350' },
    { id: 'o2', clientId: 'c1', category: 'Семейная', date: '2026-12-10', time: '', place: '' },
    { id: 'o3', clientId: 'c1', date: '2024-01-01', time: '10:00' }, // старше года — не попадает
    { id: 'o4', clientId: 'c1', date: '' },                         // без даты — не попадает
  ],
};

Deno.test('buildIcs: событие со временем — UTC, 2 часа, место, одно напоминание в 10:00', () => {
  const ics = buildIcs(db, now);
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
  assert.ok(ics.includes('DTSTART:20261203T140000Z')); // 18:00 Батуми = 14:00 UTC
  assert.ok(ics.includes('DTEND:20261203T160000Z'));
  assert.ok(ics.includes('SUMMARY:📷 Анна · Love story'));
  assert.ok(ics.includes('LOCATION:Старый город\\, у фонтана'));
  assert.ok(ics.includes('TRIGGER;VALUE=DATE-TIME:20261203T060000Z')); // 10:00 Батуми
  assert.ok(!ics.includes('TRIGGER:-PT2H'));
  const ev = ics.split('BEGIN:VEVENT').find(e => e.includes('UID:o1@'))!;
  assert.equal((ev.match(/BEGIN:VALARM/g) || []).length, 1);
});

Deno.test('buildIcs: без времени — событие на весь день, одно утреннее напоминание', () => {
  const ics = buildIcs(db, now);
  const ev = ics.split('BEGIN:VEVENT').find(e => e.includes('UID:o2@'))!;
  assert.ok(ev.includes('DTSTART;VALUE=DATE:20261210'));
  assert.ok(ev.includes('DTEND;VALUE=DATE:20261211'));
  assert.equal((ev.match(/BEGIN:VALARM/g) || []).length, 1);
});

Deno.test('buildIcs: старые и без даты пропускаются, все строки ≤ 75 октетов', () => {
  const ics = buildIcs(db, now);
  assert.ok(!ics.includes('UID:o3@'));
  assert.ok(!ics.includes('UID:o4@'));
  const enc = new TextEncoder();
  for (const line of ics.split('\r\n')) assert.ok(enc.encode(line).length <= 75, line);
});

Deno.test('escapeText и fold', () => {
  assert.equal(escapeText('a;b,c\\d\ne'), 'a\\;b\\,c\\\\d\\ne');
  const long = 'DESCRIPTION:' + 'ж'.repeat(100);
  const folded = fold(long);
  assert.equal(folded.replace(/\r\n /g, ''), long);
  for (const part of folded.split('\r\n')) assert.ok(new TextEncoder().encode(part).length <= 75);
});

Deno.test('buildIcs: пустая база — валидный пустой календарь', () => {
  const ics = buildIcs({}, now);
  assert.ok(ics.includes('BEGIN:VCALENDAR') && ics.includes('END:VCALENDAR') && !ics.includes('VEVENT'));
});

Deno.test('buildIcs: onlyId — только одна съёмка, даже старая', () => {
  const one = buildIcs(db, now, 'o1');
  assert.equal((one.match(/BEGIN:VEVENT/g) || []).length, 1);
  assert.ok(one.includes('UID:o1@'));
  assert.ok(buildIcs(db, now, 'o3').includes('UID:o3@'));
  assert.ok(!buildIcs(db, now, 'нет').includes('VEVENT'));
});

Deno.test('buildBirthdayIcs: ежегодное событие, ближайшая дата, напоминание в 10:00', () => {
  const ics = buildBirthdayIcs({ id: 'c9', name: 'Нино', source: 'Instagram', ig: 'nino', birthday: '1990-03-08' }, now);
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20270308')); // 08.03.2026 уже прошло относительно 29.11.2026
  assert.ok(ics.includes('RRULE:FREQ=YEARLY'));
  assert.ok(ics.includes('TRIGGER:PT10H'));
  assert.ok(ics.includes('SUMMARY:🎂 Нино: день рождения'));
  const soon = buildBirthdayIcs({ id: 'c8', name: 'Ира', birthday: '2001-12-05' }, now);
  assert.ok(soon.includes('DTSTART;VALUE=DATE:20261205'));
  assert.ok(!buildBirthdayIcs({ id: 'x', name: 'Без даты' }, now).includes('VEVENT'));
});
