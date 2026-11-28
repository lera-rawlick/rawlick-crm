// Edge Function «crm-voice»: голосовая заявка из Быстрой команды iPhone → клиент и съёмка в CRM.
// Вход: POST JSON { text: надиктованная фраза, input: что передало «Поделиться» (ссылка на профиль Instagram) },
//        заголовок Authorization: Bearer <CRM_SHORTCUT_TOKEN>. Ответ — текст для экрана iPhone.
// Секреты (Supabase → Edge Functions → Secrets): CRM_SHORTCUT_TOKEN, GROQ_API_KEY; GROQ_MODEL — по желанию.
// SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY Supabase подставляет сам. Проверка JWT у функции выключена:
// у Быстрой команды нет сессии Supabase, доступ проверяется своим токеном ниже.
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { applyLead, buildMessages, LEAD_SCHEMA, nickFrom, normalize, summary, todayTbilisi } from './core.ts';

const CRM_USER_ID = 'df30e8ce-0300-4a45-835d-bbabb3125537'; // владелец базы (Authentication → Users)
const DEFAULT_MODEL = 'openai/gpt-oss-120b';

const reply = (text: string, status = 200) =>
  new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

// Сравнение за постоянное время, чтобы токен нельзя было подобрать по времени ответа
function sameToken(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function askGroq(messages: { role: string; content: string }[]): Promise<Record<string, unknown>> {
  const key = Deno.env.get('GROQ_API_KEY');
  if (!key) throw new Error('не задан секрет GROQ_API_KEY');
  const model = Deno.env.get('GROQ_MODEL') || DEFAULT_MODEL;
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model, messages, temperature: 0,
      response_format: { type: 'json_schema', json_schema: LEAD_SCHEMA },
      ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}), // задача простая — быстрее ответ
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) throw new Error(`Groq ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const j = await r.json();
  return JSON.parse(j.choices?.[0]?.message?.content ?? '{}');
}

Deno.serve(async req => {
  if (req.method !== 'POST') return reply('Нужен POST', 405);
  const token = Deno.env.get('CRM_SHORTCUT_TOKEN') ?? '';
  if (!token || !sameToken(req.headers.get('authorization') ?? '', `Bearer ${token}`)) {
    return reply('⛔ Нет доступа: проверьте токен в Быстрой команде', 401);
  }

  let body: { text?: unknown; input?: unknown };
  try { body = await req.json(); } catch { return reply('Ожидался JSON', 400); }
  const said = String(body.text ?? '').trim().slice(0, 2000);
  if (!said) return reply('🎙 Пустая диктовка — ничего не записала', 400);
  const nick = nickFrom(String(body.input ?? ''));

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const load = () => sb.from('crm_state').select('data, version').eq('user_id', CRM_USER_ID).single();

  let { data: row, error } = await load();
  if (error || !row) return reply('Не удалось открыть базу: ' + (error?.message ?? 'нет строки CRM'), 500);

  const today = todayTbilisi(new Date());
  let lead;
  try { lead = normalize(await askGroq(buildMessages(said, nick, row.data.clients ?? [], today)), nick); }
  catch (e) { console.error('groq', e); return reply('Не удалось разобрать фразу: ' + (e as Error).message, 502); }

  // Та же защита версией, что и на сайте: пишем, только если с момента чтения строку не меняли
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = applyLead(row.data, lead, nick, said, today.date, () => crypto.randomUUID().slice(0, 8));
    const upd = await sb.from('crm_state')
      .update({ data: res.db, version: row.version + 1, updated_at: new Date().toISOString() })
      .eq('user_id', CRM_USER_ID).eq('version', row.version).select('version');
    if (upd.error) return reply('Не удалось записать: ' + upd.error.message, 500);
    if (upd.data.length) return reply(summary(res.client, res.order, res.isNew));
    ({ data: row, error } = await load()); // строку только что поменяли с другого устройства — повторяем на свежих данных
    if (error || !row) return reply('Не удалось открыть базу: ' + (error?.message ?? 'нет строки CRM'), 500);
  }
  return reply('База занята — попробуйте ещё раз через минуту', 409);
});
