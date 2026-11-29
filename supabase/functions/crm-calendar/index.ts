// Edge Function «crm-calendar»: календарь съёмок для подписки в «Календаре» iPhone.
// GET …/functions/v1/crm-calendar?t=<токен>&id=<съёмка> → одно событие (кнопка «В календарь» в CRM);
// &bday=<клиент> → ежегодный день рождения клиента;
// без id — все съёмки. Токен CRM создаёт сама и хранит в settings.calendarToken — отдельных секретов не нужно. Проверка JWT у функции выключена:
// календарь iPhone не умеет входить в Supabase, доступ — по токену в ссылке. Деплой — через редактор Supabase.
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { buildBirthdayIcs, buildIcs } from './ics.ts';

const CRM_USER_ID = 'df30e8ce-0300-4a45-835d-bbabb3125537'; // владелец базы (Authentication → Users)

// Сравнение за постоянное время, чтобы токен нельзя было подобрать по времени ответа
function sameToken(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async req => {
  const params = new URL(req.url).searchParams;
  const token = params.get('t') ?? '', id = params.get('id') ?? '', bday = params.get('bday') ?? '';
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: row, error } = await sb.from('crm_state').select('data').eq('user_id', CRM_USER_ID).single();
  if (error || !row) return new Response('База недоступна', { status: 500 });
  const expected = String(row.data?.settings?.calendarToken ?? '');
  if (!expected || !token || !sameToken(token, expected)) return new Response('Нет доступа', { status: 403 });
  const headers = { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'inline; filename="rawlick.ics"', 'cache-control': 'no-store' };
  if (bday) {
    const c = (row.data?.clients ?? []).find((x: { id: string }) => x.id === bday);
    if (!c?.birthday) return new Response('Клиент или дата рождения не найдены: сохраните клиента в CRM и нажмите ещё раз', { status: 404 });
    return new Response(buildBirthdayIcs(c, new Date()), { headers });
  }
  if (id && !(row.data?.orders ?? []).some((o: { id: string }) => o.id === id)) return new Response('Съёмка не найдена: обновите CRM и нажмите ещё раз', { status: 404 });
  return new Response(buildIcs(row.data, new Date(), id || undefined), { headers });
});
