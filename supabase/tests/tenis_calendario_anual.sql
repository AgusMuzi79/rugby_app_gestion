-- Pruebas de la migración 20261207000000_tenis_calendario_anual: la gestora (y el canchero)
-- miran todo el año. tenis_resumen_mes(p_desde, p_hasta) da, por día, cuántas reservas vivas y
-- cuántos bloques hay y si las canchas abren; la vista semanal no tiene ventana para el staff.
--
-- SQL plano para correr en un Postgres DESCARTABLE (nunca contra producción):
--   docker run --rm -d --name tenis-pg -e POSTGRES_PASSWORD=x postgres:17
--   docker exec tenis-pg pg_isready -U postgres   (repetir hasta "accepting connections")
--   docker cp supabase tenis-pg:/work
--   docker exec tenis-pg psql -U postgres -v ON_ERROR_STOP=1 -f /work/tests/tenis_calendario_anual.sql
--   docker rm -f tenis-pg
--
-- Mismos stubs y utilidades que tenis_editar_bloques.sql (copiados: cada archivo corre solo,
-- dentro de una transacción que termina en ROLLBACK). Carga toda la cadena de migraciones de
-- tenis. "Ahora": viernes 2026-11-20 10:00 hora argentina.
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
\ir ../migrations/20261128000000_tenis_paridad_ondepor.sql
\ir ../migrations/20261130000000_tenis_sin_turnos_seguidos.sql
\ir ../migrations/20261201000000_tenis_aviso_cancelacion_tardia.sql
\ir ../migrations/20261202000000_tenis_checkin_turnos_carnet.sql
\ir ../migrations/20261203000000_tenis_editar_bloques.sql
\ir ../migrations/20261207000000_tenis_calendario_anual.sql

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

create function pg_temp.espera(p_real text, p_esperado text, p_msg text) returns void language plpgsql as $$
begin
  if p_real is distinct from p_esperado then
    raise exception 'FALLO [%]: esperado %, obtenido %', p_msg, p_esperado, p_real;
  end if;
  raise notice 'ok   - %', p_msg;
end $$;

-- Un día del resumen como texto: 'reservas/bloques/abierto' (null si el día no vino).
create function pg_temp.dia(r jsonb, p_fecha text) returns text language sql as $$
  select (e->>'reservas') || '/' || (e->>'bloques') || '/' || (e->>'abierto')
  from jsonb_array_elements(r) e where e->>'fecha' = p_fecha
$$;

-- Reserva cargada directo (sin las reglas de reservar): cancha, inicio local, estado.
create function pg_temp.reserva(p_cancha int, p_inicio text, p_estado text) returns void language sql as $$
  insert into tenis_reservas (cancha_id, inicio, fin, modalidad, origen, titular_socio_id, estado)
  values (pg_temp.ca(p_cancha), pg_temp.t(p_inicio), pg_temp.t(p_inicio) + interval '1 hour', 'singles',
          'telefonica', pg_temp.so(2), p_estado)
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- Permisos
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.espera(
  has_function_privilege('anon', 'tenis_resumen_mes(date, date)', 'execute')::text
  || '/' || has_function_privilege('authenticated', 'tenis_resumen_mes(date, date)', 'execute')::text,
  'false/true', 'resumen del mes: authenticated sí (valida el rol adentro), anon no');

select pg_temp.como('p2');
select pg_temp.espera(pg_temp.err($$select tenis_resumen_mes('2027-03-01', '2027-03-31')$$),
  'no_autorizado', 'un socio no ve el resumen del mes');
select pg_temp.como('rugby');
select pg_temp.espera(pg_temp.err($$select tenis_resumen_mes('2027-03-01', '2027-03-31')$$),
  'no_autorizado', 'subcomisión de otro deporte no ve el resumen');
select pg_temp.como('');
select pg_temp.espera(pg_temp.err($$select tenis_resumen_mes('2027-03-01', '2027-03-31')$$),
  'no_autorizado', 'sin sesión no hay resumen');
select pg_temp.como('canchero');
select pg_temp.espera(pg_temp.err($$select tenis_resumen_mes('2027-03-01', '2027-03-31')$$),
  'ok', 'el canchero ve el resumen');
select pg_temp.como('admin');
select pg_temp.espera(pg_temp.err($$select tenis_resumen_mes('2027-03-01', '2027-03-31')$$),
  'ok', 'admin ve el resumen');

-- ═════════════════════════════════════════════════════════════════════════════
-- Parámetros: rango acotado
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.como('gestor');
select pg_temp.espera(pg_temp.err($$select tenis_resumen_mes(null, '2027-03-31')$$), 'parametros', 'desde nulo');
select pg_temp.espera(pg_temp.err($$select tenis_resumen_mes('2027-03-01', null)$$), 'parametros', 'hasta nulo');
select pg_temp.espera(pg_temp.err($$select tenis_resumen_mes('2027-03-31', '2027-03-01')$$), 'parametros', 'hasta antes que desde');
select pg_temp.espera(pg_temp.err($$select tenis_resumen_mes('2027-03-01', '2027-05-02')$$), 'parametros', 'más de 62 días');
select pg_temp.espera(
  (select jsonb_array_length(tenis_resumen_mes('2027-03-01', '2027-05-01')))::text,
  '62', 'hasta 62 días: un día por fila');
select pg_temp.espera(
  (select jsonb_array_length(tenis_resumen_mes('2027-03-10', '2027-03-10')))::text,
  '1', 'un solo día');

-- ═════════════════════════════════════════════════════════════════════════════
-- Datos en marzo de 2027 (lejos de la ventana de 7 días) y en enero de 2026 (pasado)
-- ═════════════════════════════════════════════════════════════════════════════

-- Miércoles 10/03: una por estado; vivas = pendiente_confirmacion, pendiente_comprobante,
-- confirmada, jugada y no_show (5); cancelada y vencida no cuentan.
select pg_temp.reserva(1, '2027-03-10 10:00', 'pendiente_confirmacion');
select pg_temp.reserva(2, '2027-03-10 10:00', 'pendiente_comprobante');
select pg_temp.reserva(3, '2027-03-10 10:00', 'confirmada');
select pg_temp.reserva(4, '2027-03-10 10:00', 'jugada');
select pg_temp.reserva(5, '2027-03-10 10:00', 'no_show');
select pg_temp.reserva(6, '2027-03-10 10:00', 'cancelada');
select pg_temp.reserva(7, '2027-03-10 10:00', 'vencida');
-- Jueves 11/03 23:00 hora argentina (02:00 UTC del 12): cuenta en el 11.
select pg_temp.reserva(1, '2027-03-11 23:00', 'confirmada');
-- Pasado.
select pg_temp.reserva(1, '2026-01-14 18:00', 'jugada');

-- Fijo de los miércoles del 05/03 al 20/03 (rige el 10 y el 17, no el 03 ni el 24).
insert into tenis_bloques (cancha_id, tipo, titulo, dia_semana, hora_desde, hora_hasta, vigente_desde, vigente_hasta)
values (pg_temp.ca(8), 'clase', 'Academia', 3, '18:00', '20:00', '2027-03-05', '2027-03-20');
-- Fijo de los viernes sin vigencia, en todas las canchas (un bloque).
insert into tenis_bloques (cancha_id, tipo, titulo, dia_semana, hora_desde, hora_hasta)
values (null, 'entrenamiento', 'Equipo', 5, '08:00', '09:00');
-- Puntual del 10/03 y uno inactivo del mismo día (no cuenta).
insert into tenis_bloques (cancha_id, tipo, titulo, fecha, hora_desde, hora_hasta)
values (pg_temp.ca(2), 'torneo', 'Copa', '2027-03-10', '14:00', '18:00');
insert into tenis_bloques (cancha_id, tipo, titulo, fecha, hora_desde, hora_hasta, activo)
values (pg_temp.ca(3), 'torneo', 'Borrado', '2027-03-10', '14:00', '18:00', false);
-- Domingo cerrado.
update tenis_horarios set activo = false where dia_semana = 7;

-- ═════════════════════════════════════════════════════════════════════════════
-- Resumen
-- ═════════════════════════════════════════════════════════════════════════════

create temp table t_mes as select tenis_resumen_mes('2027-03-01', '2027-03-31') r;

select pg_temp.espera((select jsonb_array_length(r)::text from t_mes), '31', 'marzo: 31 días');
select pg_temp.espera((select (r->0->>'fecha') || ' ' || (r->30->>'fecha') from t_mes), '2027-03-01 2027-03-31',
  'en orden, del primero al último');
select pg_temp.espera((select pg_temp.dia(r, '2027-03-10') from t_mes), '5/2/true',
  'miércoles 10: 5 reservas vivas, fijo de los miércoles + puntual');
select pg_temp.espera((select pg_temp.dia(r, '2027-03-11') from t_mes), '1/0/true',
  'jueves 11: la reserva de las 23 cuenta en su día local');
select pg_temp.espera((select pg_temp.dia(r, '2027-03-12') from t_mes), '0/1/true',
  'viernes 12: sin reservas, el fijo de todas las canchas cuenta una vez');
select pg_temp.espera((select pg_temp.dia(r, '2027-03-03') from t_mes), '0/0/true',
  'miércoles 03: antes de la vigencia del fijo');
select pg_temp.espera((select pg_temp.dia(r, '2027-03-17') from t_mes), '0/1/true',
  'miércoles 17: dentro de la vigencia');
select pg_temp.espera((select pg_temp.dia(r, '2027-03-24') from t_mes), '0/0/true',
  'miércoles 24: pasada la vigencia');
select pg_temp.espera((select pg_temp.dia(r, '2027-03-07') from t_mes), '0/0/false',
  'domingo 07: cerrado según tenis_horarios');
select pg_temp.espera((select pg_temp.dia(r, '2027-03-08') from t_mes), '0/0/true',
  'lunes 08: abierto');

-- Un bloque en una cancha inactiva no cuenta (la grilla tampoco lo muestra).
update tenis_canchas set activa = false where nombre = '08';
select pg_temp.espera(pg_temp.dia(tenis_resumen_mes('2027-03-10', '2027-03-10'), '2027-03-10'), '5/1/true',
  'el fijo de una cancha inactiva no cuenta');
update tenis_canchas set activa = true where nombre = '08';

select pg_temp.espera(pg_temp.dia(tenis_resumen_mes('2026-01-01', '2026-01-31'), '2026-01-14'), '1/0/true',
  'el pasado también se ve (enero 2026)');
select pg_temp.como('canchero');
select pg_temp.espera(pg_temp.dia(tenis_resumen_mes('2027-03-10', '2027-03-10'), '2027-03-10'), '5/2/true',
  'el canchero ve lo mismo');

-- ═════════════════════════════════════════════════════════════════════════════
-- Vista semanal sin ventana para el staff (el socio sigue con la suya)
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.como('gestor');
select pg_temp.espera((select jsonb_array_length(tenis_disponibilidad_semana('2027-03-01', 7, 'singles')))::text, '7',
  'gestora: semana de marzo 2027 completa');
select pg_temp.espera((select jsonb_array_length(tenis_disponibilidad_semana('2026-01-12', 7, 'singles')))::text, '7',
  'gestora: semana pasada completa');
select pg_temp.como('canchero');
select pg_temp.espera((select jsonb_array_length(tenis_disponibilidad_semana('2027-03-08', 7, 'dobles')))::text, '7',
  'canchero: semana lejana completa');
select pg_temp.como('p2');
select pg_temp.espera(pg_temp.err($$select tenis_disponibilidad_semana('2027-03-01', 7, 'singles')$$),
  'fuera_de_vista', 'socio: fuera de su ventana');
select pg_temp.espera((select jsonb_array_length(tenis_disponibilidad_semana('2026-11-20', 31, 'singles')))::text, '7',
  'socio: la semana se corta en su ventana de 7 días');

rollback;
