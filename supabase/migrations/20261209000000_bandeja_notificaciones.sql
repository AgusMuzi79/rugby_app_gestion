-- Migration: 20261209000000_bandeja_notificaciones
--
-- Bandeja de notificaciones (2026-12-01). Cada push que manda la app queda guardado por
-- destinatario, para leerlo después desde la campana del Header (al lado del avatar de
-- "Mi perfil"). Los push se pierden si el usuario los descarta o no tiene token (~60 %).
--
--   · bandeja_notificaciones: una fila por perfil destinatario y por push, tenga o no token.
--     Las escriben sólo las Edge Functions con service_role (_shared/bandeja.ts), con el mismo
--     título, cuerpo y data del push; tipo = data.type (o 'general'). NO se usan
--     notificaciones / notificaciones_destinatarios: la Crónica del cuerpo técnico lee
--     notificaciones por tipo y se llenaría con los avisos de los socios.
--   · clave (opcional): identifica un aviso entre reintentos (p. ej. 'noticia:<id>',
--     'deuda:<YYYY-MM>', 'tenis:<id del aviso>'). Índice único NO parcial (usuario_id, clave):
--     las Edge Functions guardan las filas con clave con ON CONFLICT (usuario_id, clave) DO
--     NOTHING, así un envío reintentado no duplica la fila. Los NULL son distintos entre sí, así
--     que las filas sin clave nunca chocan.
--   · RLS: cada usuario lee sólo sus filas. Sin políticas de insert/update/delete: el único
--     cambio que hace el usuario es marcar como leídas, vía marcar_bandeja_leida().
--   · marcar_bandeja_leida(p_ids): marca como leídas las filas no leídas del usuario logueado
--     (todas, o sólo p_ids). Devuelve cuántas marcó.
--   · purgar_bandeja(p_dias): borra las filas con más de p_dias días (90 por defecto). Sólo
--     service_role. El cron diario va comentado al final (convención del repo).
--
-- Deploy: aplicar ANTES de deployar las Edge Functions que escriben la bandeja (si la tabla no
-- existe, guardarEnBandeja registra el error y el push sale igual) y antes del OTA de la app.

-- ─── Tabla ────────────────────────────────────────────────────────────────────

create table if not exists public.bandeja_notificaciones (
  id          uuid primary key default gen_random_uuid(),
  usuario_id  uuid not null references public.profiles(id) on delete cascade,
  tipo        text not null,
  titulo      text not null,
  cuerpo      text not null default '',
  data        jsonb not null default '{}'::jsonb,
  leida_at    timestamptz,
  created_at  timestamptz not null default now(),
  clave       text check (clave is null or length(clave) between 1 and 200)
);

comment on table public.bandeja_notificaciones is
  'Bandeja de notificaciones: una fila por destinatario de cada push (tenga o no token). La escriben las Edge Functions con service_role; el usuario lee las suyas y las marca leídas con marcar_bandeja_leida().';

create index if not exists bandeja_notificaciones_usuario_fecha_idx
  on public.bandeja_notificaciones (usuario_id, created_at desc);

-- No parcial a propósito: ON CONFLICT (usuario_id, clave) sólo infiere un índice único no parcial
-- (o uno parcial repitiendo su WHERE, que PostgREST no manda).
create unique index if not exists bandeja_notificaciones_usuario_clave_key
  on public.bandeja_notificaciones (usuario_id, clave);

create index if not exists bandeja_notificaciones_no_leidas_idx
  on public.bandeja_notificaciones (usuario_id)
  where leida_at is null;

-- ─── RLS ──────────────────────────────────────────────────────────────────────

alter table public.bandeja_notificaciones enable row level security;

drop policy if exists bandeja_notificaciones_select_own on public.bandeja_notificaciones;
create policy bandeja_notificaciones_select_own
  on public.bandeja_notificaciones
  for select
  to authenticated
  using (usuario_id = (select auth.uid()));

revoke all on public.bandeja_notificaciones from anon, authenticated;
grant select on public.bandeja_notificaciones to authenticated;

-- ─── Marcar como leídas ───────────────────────────────────────────────────────

create or replace function public.marcar_bandeja_leida(p_ids uuid[] default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_n   integer;
begin
  if v_uid is null then
    return 0;
  end if;

  update bandeja_notificaciones
     set leida_at = now()
   where usuario_id = v_uid
     and leida_at is null
     and (p_ids is null or id = any(p_ids));

  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.marcar_bandeja_leida(uuid[]) from public, anon;
grant execute on function public.marcar_bandeja_leida(uuid[]) to authenticated;

-- ─── Retención ────────────────────────────────────────────────────────────────

create or replace function public.purgar_bandeja(p_dias integer default 90)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  delete from bandeja_notificaciones
   where created_at < now() - make_interval(days => greatest(coalesce(p_dias, 90), 1));

  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.purgar_bandeja(integer) from public, anon, authenticated;
grant execute on function public.purgar_bandeja(integer) to service_role;

-- ─── Cron diario de retención (requiere pg_cron) ──────────────────────────────
-- NO registrar sin confirmación de Agus. Ejecutar manualmente en el SQL editor de Supabase:
--
-- SELECT cron.schedule(
--   'purgar-bandeja',
--   '30 6 * * *',
--   $$ SELECT public.purgar_bandeja(90); $$
-- );
