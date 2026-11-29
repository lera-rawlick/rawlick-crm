-- RAWLICK CRM: схема базы. Выполнить один раз: Supabase → SQL Editor → вставить → Run.
-- Вся база приложения — один JSON (data) в строке пользователя. version растёт при каждом сохранении:
-- приложение сохраняет только если version не изменилась с момента загрузки (защита от перезаписи с другого устройства).
create table if not exists public.crm_state (
  user_id    uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  data       jsonb not null default '{"clients":[],"orders":[],"certs":[]}',
  version    integer not null default 1,
  updated_at timestamptz not null default now()
);

-- Row Level Security: каждый видит и меняет только свою строку. Без входа — ничего.
alter table public.crm_state enable row level security;

create policy "own row: read"   on public.crm_state for select to authenticated using (auth.uid() = user_id);
create policy "own row: create" on public.crm_state for insert to authenticated with check (auth.uid() = user_id);
create policy "own row: update" on public.crm_state for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
-- Удаления нет намеренно: из приложения строку с базой стереть нельзя.

grant select, insert, update on public.crm_state to authenticated;
-- Функции crm-voice и crm-calendar работают служебной ролью: в проектах без автоматической выдачи доступа права нужны явно
grant select, insert, update on public.crm_state to service_role;
revoke all on public.crm_state from anon;
