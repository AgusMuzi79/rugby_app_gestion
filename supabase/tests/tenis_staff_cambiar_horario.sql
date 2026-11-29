-- Pruebas de la migración 20261206000000_tenis_staff_cambiar_horario: la gestora cambia el
-- horario o la cancha de una reserva viva con tenis_reserva_cambiar_horario (día, cancha, inicio y
-- fin; alargar o acortar el turno). Sin los límites del socio, pero sin pisar otra reserva, un
-- bloque ni a un jugador que ya juega a esa hora. Cobros, historial y aviso de cambio.
--
-- SQL plano para correr en un Postgres DESCARTABLE (nunca contra producción):
--   docker run --rm -d --name tenis-pg -e POSTGRES_PASSWORD=x postgres:17
--   docker exec tenis-pg pg_isready -U postgres   (repetir hasta "accepting connections")
--   docker cp supabase tenis-pg:/work
--   docker exec tenis-pg psql -U postgres -v ON_ERROR_STOP=1 -f /work/tests/tenis_staff_cambiar_horario.sql
--   docker rm -f tenis-pg
--
-- Mismos stubs y utilidades que tenis_paridad.sql (copiados: cada archivo corre solo, dentro de
-- una transacción que termina en ROLLBACK). "Ahora": viernes 2026-11-20 10:00 hora argentina.
\set ON_ERROR_STOP on

begin;

-- ─── Stubs de lo que existe en el proyecto real ───────────────────────────────

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;

create extension if not exists unaccent;

create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.uid', true), '')::uuid
$$;

create or replace function set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

create table profiles (
  id         uuid primary key,
  rol        text not null,
  roles      text[],
  nombre     text not null default '',
  activo     boolean not null default true,
  deporte    text
);

create or replace function get_rol() returns text language sql security definer stable as $$
  select rol from profiles where id = auth.uid()
$$;

create table categorias_socio (id uuid primary key, nombre text not null);
create table socios (
  id            uuid primary key,
  profile_id    uuid references profiles(id),
  numero_socio  text,
  dni           text not null,
  estado        text not null default 'pendiente',
  categoria_id  uuid references categorias_socio(id),
  semaforo      text,
  nombre_padron text
);

create or replace function get_socio_id() returns uuid language sql security definer stable as $$
  select id from socios where profile_id = auth.uid()
$$;

create table servicios_opcionales (id uuid primary key, nombre text not null, activo boolean not null default true);
create table socio_servicios (
  socio_id    uuid references socios(id),
  servicio_id uuid references servicios_opcionales(id),
  primary key (socio_id, servicio_id)
);

-- Real (20261026000000_recordatorio_eventos).
create or replace function socio_habilitado_deporte(p_socio_id uuid, p_deporte text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from socio_servicios ss
    join servicios_opcionales so on so.id = ss.servicio_id
    where ss.socio_id = p_socio_id and so.activo and so.nombre ilike '%' || p_deporte || '%'
  ) or exists (
    select 1 from socios s
    join categorias_socio cs on cs.id = s.categoria_id
    where s.id = p_socio_id and cs.nombre ilike 'becado%' and cs.nombre ilike '%' || p_deporte || '%'
  )
$$;

create table accesos (
  id        uuid primary key default gen_random_uuid(),
  socio_id  uuid references socios(id),
  punto     text not null default 'gimnasio',
  semaforo  text,
  creado_en timestamptz not null default now()
);

create schema if not exists storage;
create table storage.buckets (
  id                 text primary key,
  name               text not null,
  public             boolean default false,
  file_size_limit    bigint,
  allowed_mime_types text[]
);

grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

-- ─── Datos ────────────────────────────────────────────────────────────────────
-- Perfiles: p1..p7 socios, pg gestor (subcomisión tenis), pr subcomisión rugby,
-- pc canchero, pa admin.
-- Socios: S1 y S3 con Carnet Tenis; S2 y S4 sin carnet; S5 semáforo rojo;
-- S6 dado de baja; S7 Cliente Gimnasio.

insert into categorias_socio values
  ('c0000000-0000-0000-0000-000000000001', 'Socio Activo'),
  ('c0000000-0000-0000-0000-000000000002', 'Cliente Gimnasio');

insert into profiles (id, rol, roles, nombre, deporte) values
  ('a0000000-0000-0000-0000-000000000001', 'socio', '{socio}', 'Perfil Uno', null),
  ('a0000000-0000-0000-0000-000000000002', 'socio', '{socio}', 'Perfil Dos', null),
  ('a0000000-0000-0000-0000-000000000003', 'socio', '{socio}', 'Perfil Tres', null),
  ('a0000000-0000-0000-0000-000000000004', 'socio', '{socio}', 'Perfil Cuatro', null),
  ('a0000000-0000-0000-0000-000000000005', 'socio', '{socio}', 'Perfil Cinco', null),
  ('a0000000-0000-0000-0000-000000000006', 'socio', '{socio}', 'Perfil Seis', null),
  ('a0000000-0000-0000-0000-000000000007', 'cliente_gimnasio', '{cliente_gimnasio}', 'Perfil Siete', null),
  ('a0000000-0000-0000-0000-0000000000a1', 'subcomision', '{subcomision,socio}', 'Gestora Tenis', 'tenis'),
  ('a0000000-0000-0000-0000-0000000000a2', 'subcomision', '{subcomision}', 'Subco Rugby', 'rugby'),
  ('a0000000-0000-0000-0000-0000000000a3', 'canchero', '{canchero}', 'Canchero', null),
  ('a0000000-0000-0000-0000-0000000000a4', 'admin', '{admin}', 'Admin', null);

insert into socios (id, profile_id, numero_socio, dni, estado, categoria_id, semaforo, nombre_padron) values
  ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '1001', '20.111.001', 'pendiente', 'c0000000-0000-0000-0000-000000000001', 'verde', 'Pérez Juan'),
  ('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002', '1002', '20111002', 'activo', 'c0000000-0000-0000-0000-000000000001', 'verde', 'Gómez Ana'),
  ('b0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000003', '1003', '20111003', 'activo', 'c0000000-0000-0000-0000-000000000001', 'amarillo', 'López Tomás'),
  ('b0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000004', '1004', '20111004', 'activo', 'c0000000-0000-0000-0000-000000000001', 'verde', 'Díaz Sofía'),
  ('b0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000005', '1005', '20111005', 'activo', 'c0000000-0000-0000-0000-000000000001', 'rojo', 'Ruiz Pablo'),
  ('b0000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000006', '1006', '20111006', 'inactivo', 'c0000000-0000-0000-0000-000000000001', 'verde', 'Sosa Laura'),
  ('b0000000-0000-0000-0000-000000000007', 'a0000000-0000-0000-0000-000000000007', '1007', '20111007', 'activo', 'c0000000-0000-0000-0000-000000000002', 'verde', 'Vera Marta');

insert into servicios_opcionales values
  ('d0000000-0000-0000-0000-000000000001', 'Tenis Carnet', true),
  ('d0000000-0000-0000-0000-000000000002', 'Gimnasio', true);
insert into socio_servicios values
  ('b0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001'),
  ('b0000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000001'),
  ('b0000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000002');

-- ─── Migraciones bajo prueba ──────────────────────────────────────────────────

\ir ../migrations/20261112000000_reservas_tenis.sql
\ir ../migrations/20261125000000_tenis_aviso_jugadores.sql
\ir ../migrations/20261126000000_tenis_editar_reserva.sql
\ir ../migrations/20261127000000_tenis_detalles_edicion.sql
-- Un horario general distinto del de siempre, para ver que lunes a viernes lo heredan.
update tenis_config set hora_desde = '07:30', hora_hasta = '21:00';
\ir ../migrations/20261128000000_tenis_paridad_ondepor.sql

-- Semilla de tenis_horarios: lunes a viernes = tenis_config; sábado y domingo con horario propio.
do $$ begin
  if (select string_agg(dia_semana || ' ' || to_char(hora_desde, 'HH24:MI') || '-' || to_char(hora_hasta, 'HH24:MI'), ',' order by dia_semana)
        from tenis_horarios)
     is distinct from '1 07:30-21:00,2 07:30-21:00,3 07:30-21:00,4 07:30-21:00,5 07:30-21:00,6 09:00-22:00,7 10:00-17:00' then
    raise exception 'FALLO [semilla de horarios]: %', (select string_agg(dia_semana || ' ' || hora_desde || '-' || hora_hasta, ',' order by dia_semana) from tenis_horarios);
  end if;
  raise notice 'ok   - semilla de horarios: lunes a viernes heredan tenis_config, sábado y domingo con horario propio';
end $$;
-- El resto de las pruebas usa el horario de siempre (08–22).
update tenis_config set hora_desde = '08:00', hora_hasta = '22:00';
update tenis_horarios set hora_desde = '08:00', hora_hasta = '22:00' where dia_semana between 1 and 5;
\ir ../migrations/20261130000000_tenis_sin_turnos_seguidos.sql
\ir ../migrations/20261201000000_tenis_aviso_cancelacion_tardia.sql
\ir ../migrations/20261202000000_tenis_checkin_turnos_carnet.sql
\ir ../migrations/20261203000000_tenis_editar_bloques.sql
\ir ../migrations/20261206000000_tenis_staff_cambiar_horario.sql

-- ─── Utilidades de prueba ─────────────────────────────────────────────────────

create or replace function tenis_ahora() returns timestamptz language sql stable as $$
  select coalesce(nullif(current_setting('test.ahora', true), ''), '2026-11-20 10:00:00-03')::timestamptz
$$;

create function pg_temp.ahora(p text) returns void language sql as $$
  select set_config('test.ahora', p || '-03', false)
$$;
create function pg_temp.como(p text) returns void language sql as $$
  select set_config('test.uid', case p
    when 'p1' then 'a0000000-0000-0000-0000-000000000001'
    when 'p2' then 'a0000000-0000-0000-0000-000000000002'
    when 'p3' then 'a0000000-0000-0000-0000-000000000003'
    when 'p4' then 'a0000000-0000-0000-0000-000000000004'
    when 'p7' then 'a0000000-0000-0000-0000-000000000007'
    when 'gestor' then 'a0000000-0000-0000-0000-0000000000a1'
    when 'rugby' then 'a0000000-0000-0000-0000-0000000000a2'
    when 'canchero' then 'a0000000-0000-0000-0000-0000000000a3'
    when 'admin' then 'a0000000-0000-0000-0000-0000000000a4'
    else '' end, false)
$$;
-- socio n → uuid; cancha n → id; t('2026-11-21 18:00') → timestamptz local.
create function pg_temp.so(n int) returns uuid language sql as $$
  select ('b0000000-0000-0000-0000-00000000000' || n)::uuid
$$;
create function pg_temp.ca(n int) returns uuid language sql as $$
  select id from tenis_canchas where nombre = lpad(n::text, 2, '0')
$$;
create function pg_temp.t(p text) returns timestamptz language sql as $$
  select (p || '-03')::timestamptz
$$;
create function pg_temp.j(variadic p int[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('socio_id', pg_temp.so(n))) from unnest(p) n
$$;

-- Ejecuta y devuelve 'ok' o el mensaje de error (código estable).
create function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlerrm;
end $$;

-- Igual, pero con el DETAIL del error: '<código>|<detail>'.
create function pg_temp.err_detalle(p_sql text) returns text language plpgsql as $$
declare
  v_det text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics v_det = pg_exception_detail;
  return sqlerrm || '|' || coalesce(v_det, '');
end $$;

create function pg_temp.espera(p_real text, p_esperado text, p_msg text) returns void language plpgsql as $$
begin
  if p_real is distinct from p_esperado then
    raise exception 'FALLO [%]: esperado %, obtenido %', p_msg, p_esperado, p_real;
  end if;
  raise notice 'ok   - %', p_msg;
end $$;

create temp table t_ids (k text primary key, id uuid);
create function pg_temp.guardar(k text, r jsonb) returns jsonb language sql as $$
  insert into t_ids values (k, (r->>'reserva_id')::uuid) on conflict (k) do update set id = excluded.id;
  select r;
$$;
create function pg_temp.id(k text) returns uuid language sql as $$ select id from t_ids where t_ids.k = $1 $$;
create function pg_temp.estado(k text) returns text language sql as $$
  select estado from tenis_reservas where id = pg_temp.id(k)
$$;
-- cargo/motivo de un jugador (socio n o invitado por dni) en una reserva.
create function pg_temp.cargo(k text, p_socio int) returns text language sql as $$
  select cargo || '/' || motivo_cargo from tenis_reserva_jugadores
  where reserva_id = pg_temp.id(k) and socio_id = pg_temp.so(p_socio)
$$;
-- Turno de una reserva: 'cancha HH:MM dd/mm modalidad', en hora local.
create function pg_temp.turno(k text) returns text language sql as $$
  select c.nombre || ' ' || to_char(tenis_local(r.inicio), 'HH24:MI DD/MM') || ' ' || r.modalidad
  from tenis_reservas r join tenis_canchas c on c.id = r.cancha_id where r.id = pg_temp.id(k)
$$;
create function pg_temp.njug(k text) returns text language sql as $$
  select count(*)::text from tenis_reserva_jugadores where reserva_id = pg_temp.id(k)
$$;
-- Turno completo: 'cancha dd/mm HH:MM-HH:MM'.
create function pg_temp.rango(k text) returns text language sql as $$
  select c.nombre || ' ' || to_char(tenis_local(r.inicio), 'DD/MM HH24:MI') || '-' || to_char(tenis_local(r.fin), 'HH24:MI')
  from tenis_reservas r join tenis_canchas c on c.id = r.cancha_id where r.id = pg_temp.id(k)
$$;
-- Llamada a la RPC como texto, para pg_temp.err: mover k a la cancha n, de ini a fin ('2026-11-21 17:00').
create function pg_temp.mover(k text, n int, ini text, fin text, motivo text default null) returns text language sql as $$
  select format('select tenis_reserva_cambiar_horario(%L::uuid, %L::uuid, %L::timestamptz, %L::timestamptz, %L)',
                pg_temp.id(k), pg_temp.ca(n), pg_temp.t(ini), pg_temp.t(fin), motivo)
$$;
-- Cobro de un socio en una reserva: 'cargo/cobrado/monto_cobrado'.
create function pg_temp.cobro(k text, p_socio int) returns text language sql as $$
  select cargo || '/' || cobrado || '/' || coalesce(monto_cobrado::text, '-') from tenis_reserva_jugadores
  where reserva_id = pg_temp.id(k) and socio_id = pg_temp.so(p_socio)
$$;
create function pg_temp.versiones(k text) returns int language sql as $$
  select count(*)::int from tenis_reservas_historial where reserva_id = pg_temp.id(k)
$$;
create function pg_temp.avisos_cambio(k text, p_socio int) returns int language sql as $$
  select count(*)::int from tenis_avisos_jugadores
  where reserva_id = pg_temp.id(k) and socio_id = pg_temp.so(p_socio) and motivo = 'cambio'
$$;
create function pg_temp.avisos_pendientes(k text, p_socio int) returns int language sql as $$
  select count(*)::int from tenis_avisos_jugadores
  where reserva_id = pg_temp.id(k) and socio_id = pg_temp.so(p_socio) and motivo = 'cambio'
    and enviado_at is null and descartado_at is null
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- Permisos
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.espera(
  has_function_privilege('anon', 'tenis_reserva_cambiar_horario(uuid, uuid, timestamptz, timestamptz, text)', 'execute')::text
  || '/' || has_function_privilege('authenticated', 'tenis_reserva_cambiar_horario(uuid, uuid, timestamptz, timestamptz, text)', 'execute')::text,
  'false/true', 'cambiar horario: authenticated sí (valida el rol adentro), anon no');

-- ═════════════════════════════════════════════════════════════════════════════
-- Datos: el sábado 21 (abre 09–22) dos reservas a las 17:00 y un bloqueo de 15 a 16 en la 3
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.como('gestor');
select tenis_bloqueo_puntual(pg_temp.ca(3), pg_temp.t('2026-11-21 15:00'), pg_temp.t('2026-11-21 16:00'),
                             'no_disponible', 'Lluvia');
-- r1: titular S2 (sin carnet) con S4 (sin carnet). r2: titular S1 con S3.
select pg_temp.guardar('r1', tenis_reservar_staff(pg_temp.ca(1), pg_temp.t('2026-11-21 17:00'), 'singles',
  pg_temp.j(4), '{"socio_id":"b0000000-0000-0000-0000-000000000002"}'));
select pg_temp.guardar('r2', tenis_reservar_staff(pg_temp.ca(2), pg_temp.t('2026-11-21 17:00'), 'singles',
  pg_temp.j(3), '{"socio_id":"b0000000-0000-0000-0000-000000000001"}'));
select pg_temp.espera(pg_temp.rango('r1') || ' / ' || pg_temp.rango('r2'), '01 21/11 17:00-18:00 / 02 21/11 17:00-18:00',
  'reservas de prueba');

-- S4 ya pagó su turno; S2 todavía no.
select tenis_cobro_marcar((select id from tenis_reserva_jugadores where reserva_id = pg_temp.id('r1')
                            and socio_id = pg_temp.so(4)), true);
select pg_temp.espera(pg_temp.cobro('r1', 2) || ' ' || pg_temp.cobro('r1', 4), '9000/false/- 9000/true/9000',
  'cobros antes de mover');
-- El "te sumaron" de la creación ya salió (si no, el cambio no se encola: el pendiente ya va a
-- mostrar el turno nuevo).
update tenis_avisos_jugadores set enviado_at = tenis_ahora() where motivo = 'agregado' and enviado_at is null;

-- ═════════════════════════════════════════════════════════════════════════════
-- Quién puede
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.como('canchero');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 1, '2026-11-21 18:00', '2026-11-21 19:00')), 'no_autorizado',
  'el canchero no cambia el horario');
select pg_temp.como('p2');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 1, '2026-11-21 18:00', '2026-11-21 19:00')), 'no_autorizado',
  'el socio (aunque sea el titular) no usa esta RPC');
select pg_temp.como('rugby');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 1, '2026-11-21 18:00', '2026-11-21 19:00')), 'no_autorizado',
  'la subcomisión de rugby no');
select pg_temp.espera(pg_temp.rango('r1'), '01 21/11 17:00-18:00', 'sin permiso no cambia nada');

-- ═════════════════════════════════════════════════════════════════════════════
-- Sólo cambiar de cancha (mismo horario)
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.como('gestor');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 2, '2026-11-21 17:00', '2026-11-21 18:00')), 'turno_ocupado',
  'sólo cancha, la otra ocupada a esa hora: se rechaza');
select pg_temp.espera(pg_temp.rango('r1'), '01 21/11 17:00-18:00', 'el rechazo no mueve la reserva');

select pg_temp.espera(pg_temp.versiones('r1')::text || '/' || pg_temp.avisos_cambio('r1', 4)::text, '2/0',
  'antes de mover: creada + cobro, sin aviso de cambio');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 4, '2026-11-21 17:00', '2026-11-21 18:00', '  Cancha 1 mojada  ')), 'ok',
  'sólo cancha, la otra libre: se mueve');
select pg_temp.espera(pg_temp.rango('r1'), '04 21/11 17:00-18:00', 'mismo horario en la cancha 4');
select pg_temp.espera(
  (select accion || '/' || (snapshot->>'cancha') || '/' || coalesce(snapshot->>'motivo', '-')
     from tenis_reservas_historial where reserva_id = pg_temp.id('r1') order by version desc limit 1)
  || '/' || pg_temp.versiones('r1'),
  'editada/04/Cancha 1 mojada/3', 'historial: una versión editada con la cancha nueva y el motivo recortado');
select pg_temp.espera(pg_temp.avisos_pendientes('r1', 4)::text || '/' || pg_temp.avisos_cambio('r1', 2)::text, '1/0',
  'aviso de cambio para el jugador socio (no para el titular)');

-- Sin cambios: devuelve el resumen y no deja otra versión.
select pg_temp.espera(
  (select tenis_reserva_cambiar_horario(pg_temp.id('r1'), pg_temp.ca(4),
     pg_temp.t('2026-11-21 17:00'), pg_temp.t('2026-11-21 18:00'))->>'cancha_nombre') || '/' || pg_temp.versiones('r1'),
  '04/3', 'mismo turno: resumen y ninguna versión nueva');

-- ═════════════════════════════════════════════════════════════════════════════
-- Horario: mover, alargar, acortar, otro día
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 4, '2026-11-21 18:00', '2026-11-21 19:00')), 'ok', 'mover la hora');
select pg_temp.espera(pg_temp.rango('r1'), '04 21/11 18:00-19:00', 'turno a las 18');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 4, '2026-11-21 18:00', '2026-11-21 20:30')), 'ok', 'alargar (2 h 30)');
select pg_temp.espera(pg_temp.rango('r1'), '04 21/11 18:00-20:30', 'termina 20:30');
select pg_temp.espera(pg_temp.avisos_pendientes('r1', 4)::text || '/' || pg_temp.avisos_cambio('r1', 4)::text, '1/3',
  'alargar también avisa (reemplaza el aviso pendiente)');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 4, '2026-11-21 18:00', '2026-11-21 18:30')), 'ok', 'acortar (30 min)');
select pg_temp.espera(pg_temp.rango('r1'), '04 21/11 18:00-18:30', 'termina 18:30');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 1, '2026-11-22 11:00', '2026-11-22 12:30')), 'ok',
  'otro día y otra cancha, sin límites del socio (hueco suelto, duración libre)');
select pg_temp.espera(pg_temp.rango('r1'), '01 22/11 11:00-12:30', 'domingo 22 en la cancha 1');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 1, '2026-11-25 11:00', '2026-11-25 12:00')), 'ok',
  'más allá de la anticipación del socio');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 1, '2026-11-21 17:00', '2026-11-21 18:00')), 'ok', 'vuelve al sábado 17');

-- ═════════════════════════════════════════════════════════════════════════════
-- Rechazos
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 2, '2026-11-21 17:30', '2026-11-21 18:30')), 'turno_ocupado',
  'pisa una reserva de otra cancha');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 3, '2026-11-21 15:30', '2026-11-21 16:30')), 'bloqueado',
  'pisa un bloqueo');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 1, '2026-11-21 08:00', '2026-11-21 09:00')), 'fuera_de_horario',
  'antes de que abra el sábado (09)');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 1, '2026-11-22 16:30', '2026-11-22 17:30')), 'fuera_de_horario',
  'después de que cierre el domingo (17)');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 1, '2026-11-21 17:15', '2026-11-21 18:15')), 'horario_invalido',
  'fuera de la grilla de 30 min');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 1, '2026-11-21 17:00', '2026-11-21 17:00')), 'horario_invalido',
  'sin duración');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 1, '2026-11-20 08:00', '2026-11-20 09:00')), 'pasado',
  'a un turno que ya pasó');
select pg_temp.espera(pg_temp.rango('r1'), '01 21/11 17:00-18:00', 'los rechazos no mueven la reserva');

-- Jugador que ya juega a esa hora en otra cancha: S1 (titular de r2) tiene r3 a las 19.
select pg_temp.guardar('r3', tenis_reservar_staff(pg_temp.ca(5), pg_temp.t('2026-11-21 19:00'), 'singles',
  '[{"invitado":{"nombre":"Ana","apellido":"Paz"}}]', '{"socio_id":"b0000000-0000-0000-0000-000000000001"}'));
select pg_temp.espera(split_part(pg_temp.err_detalle(pg_temp.mover('r2', 6, '2026-11-21 19:00', '2026-11-21 20:00')), '|', 1),
  'jugador_ocupado', 'un jugador ya juega a esa hora en otra cancha');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r2', 6, '2026-11-21 18:00', '2026-11-21 19:00')), 'ok',
  'pegado a su otro turno sí (sin la regla de turnos seguidos)');

-- Pendiente de comprobante: se puede.
update tenis_reservas set estado = 'pendiente_comprobante' where id = pg_temp.id('r3');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r3', 5, '2026-11-21 20:00', '2026-11-21 21:00')), 'ok',
  'reserva pendiente de comprobante: se puede mover');
-- Cancelada: no.
select tenis_cancelar(pg_temp.id('r3'), 'Lluvia');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r3', 5, '2026-11-21 19:00', '2026-11-21 20:00')), 'reserva_no_editable',
  'reserva cancelada: no');

-- El admin también puede.
select pg_temp.como('admin');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r2', 2, '2026-11-21 18:00', '2026-11-21 19:00')), 'ok', 'el admin puede');

-- ═════════════════════════════════════════════════════════════════════════════
-- Turno en juego y turno terminado
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.como('gestor');
select pg_temp.ahora('2026-11-21 17:30');
update tenis_reserva_jugadores set check_in_at = pg_temp.t('2026-11-21 17:05')
 where reserva_id = pg_temp.id('r1') and socio_id = pg_temp.so(4);
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 1, '2026-11-21 17:00', '2026-11-21 19:00')), 'ok',
  'en juego: alargar sin tocar el inicio');
select pg_temp.espera(pg_temp.rango('r1') || '/' ||
  (select (check_in_at is not null)::text from tenis_reserva_jugadores where reserva_id = pg_temp.id('r1') and socio_id = pg_temp.so(4)),
  '01 21/11 17:00-19:00/true', 'alargar no borra el check-in');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 1, '2026-11-21 16:30', '2026-11-21 19:00')), 'pasado',
  'en juego: el inicio no se mueve al pasado');

select pg_temp.ahora('2026-11-21 19:30');
select pg_temp.espera(pg_temp.err(pg_temp.mover('r1', 1, '2026-11-21 20:00', '2026-11-21 21:00')), 'reserva_no_editable',
  'turno terminado: no');

-- ═════════════════════════════════════════════════════════════════════════════
-- Cobros: no cambian
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.espera(pg_temp.cobro('r1', 2) || ' ' || pg_temp.cobro('r1', 4) || ' ' ||
  (select count(*) from tenis_cobros_ajustes a where a.reserva_id = pg_temp.id('r1')),
  '9000/false/- 9000/true/9000 0', 'cargos, cobros y ajustes quedan como estaban');

rollback;
