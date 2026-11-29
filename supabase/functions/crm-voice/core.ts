// Чистая логика голосовой заявки: без сети и без Deno API, чтобы проверять её `deno test`.
// Справочники ДОЛЖНЫ совпадать с CATEGORIES / CHANNELS в index.html: сайт и функция работают в разных
// рантаймах и общего модуля у них нет. Меняешь список в одном месте — поменяй и во втором.
export const CATEGORIES = ['Индивидуальная женская', 'Индивидуальная мужская', 'Love story', 'Семейная', 'Мероприятие', 'Квартира'];
export const CHANNELS = ['Instagram', 'Telegram', 'WhatsApp'];
const CUR = '₾';

export type Client = { id: string; name: string; source?: string; ig?: string; wa?: string; tg?: string; [k: string]: unknown };
export type Order = { id: string; clientId: string; [k: string]: unknown };
export type DB = { clients: Client[]; orders: Order[]; certs: unknown[]; [k: string]: unknown };
export type Lead = {
  existingId: string; name: string; category: string; source: string; wa: string; tg: string;
  date: string; time: string; place: string; price: number; notes: string;
};

// Ник из того, что передало меню «Поделиться»: ссылка на профиль Instagram или «@ник»
const NOT_PROFILE = ['p', 'reel', 'reels', 'stories', 'explore', 'tv', 'accounts', 'direct'];
export function nickFrom(input: string): string {
  const m = input.match(/instagram\.com\/([A-Za-z0-9._]{1,30})/i) || input.match(/@([A-Za-z0-9._]{1,30})/);
  const nick = m ? m[1].replace(/\.+$/, '') : ''; // ник не может кончаться точкой — это точка в конце фразы
  return NOT_PROFILE.includes(nick.toLowerCase()) ? '' : nick;
}

// Сегодня по Батуми: от этой даты модель считает «завтра», «в субботу»
export function todayTbilisi(now: Date) {
  const tz = 'Asia/Tbilisi';
  return {
    date: new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now), // en-CA даёт YYYY-MM-DD
    weekday: new Intl.DateTimeFormat('ru-RU', { timeZone: tz, weekday: 'long' }).format(now),
  };
}

export function buildMessages(said: string, nick: string, clients: Client[], today: { date: string; weekday: string }) {
  const known = clients.slice(-300).map(c => ({ id: c.id, name: c.name, ig: c.ig || '' }));
  const system = [
    'Ты помощник фотографа из Батуми. Из надиктованной фразы о записи клиента на фотосессию извлеки поля для CRM.',
    `Сегодня ${today.date}, ${today.weekday}. Относительные даты («завтра», «в субботу», «5-го») переводи в YYYY-MM-DD. Число месяца, которое в этом месяце уже прошло, — значит следующий месяц.`,
    'category — вид съёмки из списка: портрет одной девушки — «Индивидуальная женская», одного мужчины — «Индивидуальная мужская», пара — «Love story», семья или дети — «Семейная», праздник, корпоратив, турнир — «Мероприятие», квартира или интерьер — «Квартира».',
    `source — где общаемся с клиентом: Instagram, Telegram или WhatsApp.${nick ? ' Приложен ник Instagram — значит Instagram, если не сказано другое.' : ''}`,
    'time — HH:MM в 24 часах («в шесть вечера» — 18:00). place — место встречи. price — стоимость в лари числом.',
    'wa — телефон для WhatsApp, если назван; tg — ник в Telegram, если назван. notes — пожелания клиента, если есть.',
    'Чего нет во фразе — пустая строка или 0. Ничего не выдумывай.',
    `existing_client_id — id клиента из списка ниже, если это тот же человек (то же имя или ник), иначе пустая строка. Известные клиенты: ${JSON.stringify(known)}`,
    nick ? `К фразе приложен ник Instagram: @${nick}.` : '',
  ].filter(Boolean).join('\n');
  return [{ role: 'system', content: system }, { role: 'user', content: said }];
}

// Схема ответа для Groq (json_schema, strict): все поля обязательны, лишних нет
const str = { type: 'string' }, num = { type: 'number' };
const LEAD_FIELDS = {
  existing_client_id: str, name: str, category: { type: 'string', enum: CATEGORIES }, source: { type: 'string', enum: CHANNELS },
  wa: str, tg: str, date: str, time: str, place: str, price: num, notes: str,
};
export const LEAD_SCHEMA = {
  name: 'crm_lead', strict: true,
  schema: { type: 'object', additionalProperties: false, required: Object.keys(LEAD_FIELDS), properties: LEAD_FIELDS },
};

// Ответу модели не доверяем: всё приводим к допустимым значениям
export function normalize(raw: Record<string, unknown>, nick: string): Lead {
  const s = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 300) : '');
  const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? Math.round(x * 100) / 100 : 0; };
  const oneOf = (v: unknown, list: string[], dflt: string) => (typeof v === 'string' && list.includes(v) ? v : dflt);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(s(raw.date)) && !isNaN(Date.parse(s(raw.date))) ? s(raw.date) : '';
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(s(raw.time)) ? s(raw.time) : '';
  const wa = s(raw.wa).replace(/[^\d+]/g, ''), tg = s(raw.tg).replace(/^@/, '');
  // Канал по умолчанию — тот, для которого есть контакт
  const fallback = nick ? 'Instagram' : wa ? 'WhatsApp' : tg ? 'Telegram' : 'Instagram';
  return {
    existingId: s(raw.existing_client_id),
    name: s(raw.name) || (nick ? '@' + nick : 'Без имени'),
    category: oneOf(raw.category, CATEGORIES, ''),
    source: oneOf(raw.source, CHANNELS, fallback),
    wa, tg, date, time, place: s(raw.place), price: n(raw.price), notes: s(raw.notes),
  };
}

// Добавляет съёмку (и при необходимости клиента) в копию базы. Чистая: при конфликте версий её
// повторяют на свежих данных, разбор в Groq второй раз не нужен.
export function applyLead(db: DB, lead: Lead, nick: string, said: string, created: string, newId: () => string) {
  const out: DB = structuredClone({ ...db, clients: db.clients ?? [], orders: db.orders ?? [], certs: db.certs ?? [] });
  const low = nick.toLowerCase();
  const byNick = low ? out.clients.find(c => String(c.ig || '').replace(/^@/, '').toLowerCase() === low) : undefined;
  const byId = lead.existingId ? out.clients.find(c => c.id === lead.existingId) : undefined;
  // Ник надёжнее догадки модели: её id берём, только если он не противоречит приложенному нику
  let client = byNick || (byId && (!low || !byId.ig) ? byId : undefined);
  const isNew = !client;
  if (!client) {
    client = { id: newId(), created, name: lead.name, source: lead.source, ig: nick, wa: lead.wa, tg: lead.tg, notes: '' };
    out.clients.push(client);
  } else {
    // Дописываем только пустые контакты, заполненные руками не трогаем
    const extra: [keyof Client, string][] = [['ig', nick], ['wa', lead.wa], ['tg', lead.tg]];
    for (const [k, v] of extra) if (v && !client[k]) client[k] = v;
    if (!client.source) client.source = lead.source;
  }
  const order: Order = {
    id: newId(), clientId: client.id, category: lead.category, date: lead.date, time: lead.time, place: lead.place,
    price: lead.price ? String(lead.price) : '', sent: {}, created,
    notes: [lead.notes, '🎙 ' + said].filter(Boolean).join('\n'), // исходная фраза — чтобы ошибку разбора было видно в CRM
  };
  out.orders.push(order);
  return { db: out, client, order, isNew };
}

// Ответ для экрана iPhone
export function summary(client: Client, order: Order, isNew: boolean): string {
  const d = String(order.date || '');
  const when = [d ? `${d.slice(8, 10)}.${d.slice(5, 7)}` : 'дата не названа', order.time].filter(Boolean).join(' ');
  return [
    `✅ ${isNew ? 'Новый клиент' : 'Повторный клиент'}: ${client.name}${client.ig ? ` (@${client.ig})` : ''}`,
    [order.category || 'съёмка', when, order.place].filter(Boolean).join(' · '),
    [order.price ? `${order.price} ${CUR}` : 'стоимость не названа', client.source].filter(Boolean).join(' · '),
  ].join('\n');
}
