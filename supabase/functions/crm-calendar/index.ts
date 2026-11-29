// Edge Function «crm-calendar»: календарь съёмок для подписки в «Календаре» iPhone.
// GET …/functions/v1/crm-calendar?t=<токен> → text/calendar. Токен создаёт сама CRM («Настройки → Календарь»)
// и хранит в settings.calendarToken — отдельных секретов не нужно. Проверка JWT у функции выключена:
// календарь iPhone не умеет входить в Supabase, доступ — по токену в ссылке.
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { buildIcs } from './ics.ts';

// shortcut: CRM_USER_ID и sameToken продублированы из crm-voice — функции деплоятся из редактора Supabase
// по отдельности и общий файл подключить не могут; при переходе на деплой через CLI вынести в _shared/.
const CRM_USER_ID = 'df30e8ce-0300-4a45-835d-bbabb3125537'; // владелец базы (Authentication → Users)

// Сравнение за постоянное время, чтобы токен нельзя было подобрать по времени ответа
function sameToken(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async req => {
  const token = new URL(req.url).searchParams.get('t') ?? '';
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: row, error } = await sb.from('crm_state').select('data').eq('user_id', CRM_USER_ID).single();
  if (error || !row) return new Response('База недоступна', { status: 500 });
  const expected = String(row.data?.settings?.calendarToken ?? '');
  if (!expected || !token || !sameToken(token, expected)) return new Response('Нет доступа', { status: 403 });
  return new Response(buildIcs(row.data, new Date()), {
    headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-store' },
  });
});
