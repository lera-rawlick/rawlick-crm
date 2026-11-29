// Построение календаря (iCalendar, RFC 5545) из базы CRM — чистая логика без сети, проверяется `deno test`.
// Каждая съёмка с датой — событие; одно напоминание в 10:00 в день съёмки.

type Client = { id: string; name?: string; source?: string; ig?: string; tg?: string; wa?: string; birthday?: string };
type Order = { id: string; clientId: string; category?: string; kind?: string; date?: string; time?: string; place?: string; price?: string | number };
export type DB = { clients?: Client[]; orders?: Order[] };

const TZ_OFFSET_H = 4;    // Батуми: UTC+4 круглый год, перехода на летнее время нет
const SHOOT_HOURS = 2;    // длительность события по умолчанию
const MORNING_HOUR = 10;  // единственное напоминание: в 10:00 в день съёмки
const KEEP_DAYS = 365;    // прошедшие съёмки старше года в календарь не отдаём
const CH_FIELD: Record<string, keyof Client> = { Instagram: 'ig', Telegram: 'tg', WhatsApp: 'wa' };

// Местное время Батуми → UTC в формате 20261203T140000Z
function utc(date: string, hh: number, mm: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh - TZ_OFFSET_H, mm)).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}
const ymd = (date: string) => date.replace(/-/g, '');
function nextDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10).replace(/-/g, '');
}

// Экранирование текста по RFC 5545
export const escapeText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

// Перенос длинных строк: не больше 75 октетов UTF-8, продолжение начинается с пробела
export function fold(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '', size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; size = 0; }
    cur += ch; size += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const stampOf = (now: Date) => now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
function calendarHead() {
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//RAWLICK CRM//RU', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:Съёмки RAWLICK', 'X-WR-TIMEZONE:Asia/Tbilisi',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H',
  ];
}

// День рождения клиента: событие на весь день, повторяется каждый год, напоминание в 10:00 этого дня.
// Год в дате рождения не важен — берём ближайшую будущую дату.
export function buildBirthdayIcs(c: Client, now: Date): string {
  const lines = calendarHead();
  const md = /^\d{4}-(\d{2}-\d{2})$/.exec(c.birthday ?? '')?.[1];
  if (md) {
    const today = new Date(now.getTime() + TZ_OFFSET_H * 36e5).toISOString().slice(0, 10);
    let year = +today.slice(0, 4);
    if (`${year}-${md}` < today) year++;
    const date = `${year}-${md}`;
    const contact = c.source ? `${c.source}: ${c[CH_FIELD[c.source]] ?? ''}` : '';
    lines.push('BEGIN:VEVENT', `UID:bday-${c.id}@rawlick-crm`, `DTSTAMP:${stampOf(now)}`,
      `DTSTART;VALUE=DATE:${ymd(date)}`, `DTEND;VALUE=DATE:${nextDay(date)}`, 'RRULE:FREQ=YEARLY',
      `SUMMARY:${escapeText(`🎂 ${c.name ?? 'Клиент'}: день рождения`)}`, `DESCRIPTION:${escapeText(['Поздравить в CRM', contact].filter(Boolean).join('\n'))}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(`Сегодня день рождения: ${c.name ?? ''}`)}`, `TRIGGER:PT${MORNING_HOUR}H`, 'END:VALARM',
      'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

// onlyId — отдать одну съёмку (кнопка «В календарь» в CRM), без него — все съёмки
export function buildIcs(db: DB, now: Date, onlyId?: string): string {
  const stamp = stampOf(now);
  const oldest = new Date(now.getTime() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  const clients = new Map((db.clients ?? []).map(c => [c.id, c]));
  const lines = calendarHead();
  for (const o of db.orders ?? []) {
    if (onlyId && o.id !== onlyId) continue;
    if (!o.date || !/^\d{4}-\d{2}-\d{2}$/.test(o.date) || (!onlyId && o.date < oldest)) continue;
    const c = clients.get(o.clientId) ?? { id: '', name: 'Клиент' };
    const kind = o.category || o.kind || 'съёмка';
    const contact = c.source ? `${c.source}: ${c[CH_FIELD[c.source]] ?? ''}` : '';
    const desc = [kind, o.price ? `Стоимость: ${o.price} ₾` : '', contact].filter(Boolean).join('\n');
    const timed = /^\d{2}:\d{2}$/.test(o.time ?? '');
    lines.push('BEGIN:VEVENT', `UID:${o.id}@rawlick-crm`, `DTSTAMP:${stamp}`);
    if (timed) {
      const [hh, mm] = o.time!.split(':').map(Number);
      lines.push(`DTSTART:${utc(o.date, hh, mm)}`, `DTEND:${utc(o.date, hh + SHOOT_HOURS, mm)}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${ymd(o.date)}`, `DTEND;VALUE=DATE:${nextDay(o.date)}`);
    }
    lines.push(`SUMMARY:${escapeText(`📷 ${c.name ?? 'Клиент'} · ${kind}`)}`);
    if (o.place) lines.push(`LOCATION:${escapeText(o.place)}`);
    lines.push(`DESCRIPTION:${escapeText(desc)}`);
    const alarm = (trigger: string, text: string) => lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(text)}`, trigger, 'END:VALARM');
    const where = o.place ? `, ${o.place}` : '';
    alarm(`TRIGGER;VALUE=DATE-TIME:${utc(o.date, MORNING_HOUR, 0)}`, `Сегодня съёмка: ${c.name ?? ''}${timed ? ' в ' + o.time : ''}${where}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
