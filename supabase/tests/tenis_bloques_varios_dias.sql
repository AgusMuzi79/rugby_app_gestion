-- Pruebas de la migración 20261209000000_tenis_bloques_varios_dias: la gestora crea bloques en
-- varios días a la vez. Fijo: días de la semana × canchas (tenis_bloques_fijos_crear). Puntual:
-- rango de fechas × canchas (tenis_bloqueos_puntuales_crear), que cancela las reservas que pisa
-- y las devuelve una vez cada una. Todo o nada.
--
-- SQL plano para correr en un Postgres DESCARTABLE (nunca contra producción):
--   docker run --rm -d --name tenis-pg -e POSTGRES_PASSWORD=x postgres:17
--   docker exec tenis-pg pg_isready -U postgres   (repetir hasta "accepting connections")
--   docker cp supabase tenis-pg:/work
--   docker exec tenis-pg psql -U postgres -v ON_ERROR_STOP=1 -f /work/tests/tenis_bloques_varios_dias.sql
--   docker rm -f tenis-pg
--
-- Mismos stubs y utilidades que tenis_comprobante_whatsapp.sql (copiados: cada archivo corre
-- solo, dentro de una transacción que termina en ROLLBACK). Carga toda la cadena de migraciones
-- de tenis. "Ahora": viernes 2026-11-20 10:00 hora argentina.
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
\ir ../migrations/20261205000000_tenis_tipos_bloque.sql
\ir ../migrations/20261206000000_tenis_staff_cambiar_horario.sql
\ir ../migrations/20261207000000_tenis_calendario_anual.sql
\ir ../migrations/20261208000000_tenis_comprobante_whatsapp.sql
\ir ../migrations/20261209000000_tenis_bloques_varios_dias.sql
-- Re-ejecutable.
\ir ../migrations/20261209000000_tenis_bloques_varios_dias.sql

-- ─── Utilidades de prueba ─────────────────────────────────────────────────────

create or replace function tenis_ahora() returns timestamptz language sql stable as $$
  select coalesce(nullif(current_setting('test.ahora', true), ''), '2026-11-20 10:00:00-03')::timestamptz
$$;

create function pg_temp.como(p text) returns void language sql as $$
  select set_config('test.uid', case p
    when 'p1' then 'a0000000-0000-0000-0000-000000000001'
    when 'gestor' then 'a0000000-0000-0000-0000-0000000000a1'
    when 'rugby' then 'a0000000-0000-0000-0000-0000000000a2'
    when 'canchero' then 'a0000000-0000-0000-0000-0000000000a3'
    when 'admin' then 'a0000000-0000-0000-0000-0000000000a4'
    else '' end, false)
$$;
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
-- Canchas como arreglo json de ids.
create function pg_temp.cas(variadic p int[]) returns jsonb language sql as $$
  select jsonb_agg(pg_temp.ca(n)) from unnest(p) n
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

create temp table t_ids (k text primary key, id uuid);
create function pg_temp.guardar(k text, r jsonb) returns jsonb language sql as $$
  insert into t_ids values (k, (r->>'reserva_id')::uuid) on conflict (k) do update set id = excluded.id;
  select r;
$$;
create function pg_temp.id(k text) returns uuid language sql as $$ select id from t_ids where t_ids.k = $1 $$;
create function pg_temp.estado(k text) returns text language sql as $$
  select estado from tenis_reservas where id = pg_temp.id(k)
$$;
-- Claves (de t_ids) de un arreglo json de ids de reserva, ordenadas ('?' = id desconocido).
create function pg_temp.claves(p jsonb) returns text language sql as $$
  select coalesce(string_agg(coalesce(t.k, '?'), ',' order by coalesce(t.k, '?')), '')
  from jsonb_array_elements_text(coalesce(p, '[]')) x left join t_ids t on t.id = x::uuid
$$;
-- Bloques de un título como texto: 'cancha día-o-fecha HH:MM-HH:MM tipo', ordenados
-- ('*' = todas las canchas).
create function pg_temp.bloques(p_titulo text) returns text language sql as $$
  select coalesce(string_agg(x, ',' order by x), '') from (
    select coalesce(c.nombre, '*') || ' ' || coalesce(b.dia_semana::text, b.fecha::text) || ' '
           || to_char(b.hora_desde, 'HH24:MI') || '-' || to_char(b.hora_hasta, 'HH24:MI') || ' ' || b.tipo as x
    from tenis_bloques b left join tenis_canchas c on c.id = b.cancha_id where b.titulo = p_titulo) s
$$;
create function pg_temp.nbloques(p_titulo text) returns text language sql as $$
  select count(*)::text from tenis_bloques where titulo = p_titulo
$$;

-- Falla simulada a mitad de camino (título 'Falla', miércoles o el 25/11): prueba que lo creado
-- antes se deshace. Vive sólo en esta transacción.
create function tenis_prueba_falla() returns trigger language plpgsql as $$
begin
  if new.titulo = 'Falla' and (new.dia_semana = 3 or new.fecha = '2026-11-25') then
    raise exception using errcode = 'P0001', message = 'falla_prueba';
  end if;
  return new;
end $$;
create trigger tenis_prueba_falla before insert on tenis_bloques for each row execute function tenis_prueba_falla();

-- ═════════════════════════════════════════════════════════════════════════════
-- Permisos
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.espera(
  has_function_privilege('anon', 'tenis_bloques_fijos_crear(jsonb)', 'execute')::text
  || '/' || has_function_privilege('authenticated', 'tenis_bloques_fijos_crear(jsonb)', 'execute')::text
  || '/' || has_function_privilege('anon', 'tenis_bloqueos_puntuales_crear(jsonb)', 'execute')::text
  || '/' || has_function_privilege('authenticated', 'tenis_bloqueos_puntuales_crear(jsonb)', 'execute')::text
  || '/' || has_function_privilege('authenticated', 'tenis_bloques_canchas(jsonb)', 'execute')::text,
  'false/true/false/true/false', 'RPC para authenticated (validan el rol adentro); el helper cerrado');

-- ═════════════════════════════════════════════════════════════════════════════
-- Fijos: días de la semana × canchas
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.como('gestor');
select pg_temp.espera(
  (select (r->>'creados') || '/' || jsonb_array_length(r->'bloques')
     from tenis_bloques_fijos_crear(jsonb_build_object('canchas', pg_temp.cas(5, 4), 'dias_semana', '[1,2,3,4,5]'::jsonb,
       'tipo', 'clase', 'titulo', 'Academia', 'hora_desde', '18:00', 'hora_hasta', '20:00',
       'vigente_desde', '2026-11-23', 'vigente_hasta', '2026-12-31')) r),
  '10/10', 'fijo: 2 canchas × LUN a VIE = 10 bloques');
select pg_temp.espera(pg_temp.bloques('Academia'),
  '04 1 18:00-20:00 clase,04 2 18:00-20:00 clase,04 3 18:00-20:00 clase,04 4 18:00-20:00 clase,04 5 18:00-20:00 clase,'
  || '05 1 18:00-20:00 clase,05 2 18:00-20:00 clase,05 3 18:00-20:00 clase,05 4 18:00-20:00 clase,05 5 18:00-20:00 clase',
  'una fila por cancha y día');
select pg_temp.espera((select string_agg(distinct vigente_desde || '..' || vigente_hasta, ',') from tenis_bloques where titulo = 'Academia'),
  '2026-11-23..2026-12-31', 'todas con la vigencia pedida');
select pg_temp.espera((select count(*)::text from jsonb_array_elements(tenis_grilla('2026-11-23')->'items') i
  where i->>'titulo' = 'Academia'), '2', 'la grilla del lunes muestra los de 04 y 05');

select pg_temp.espera(
  (select r->>'creados' from tenis_bloques_fijos_crear(jsonb_build_object('canchas', null, 'dias_semana', '[7,6,6]'::jsonb,
     'tipo', 'torneo', 'titulo', 'Finde', 'hora_desde', '08:00', 'hora_hasta', '10:00')) r),
  '2', 'fijo de todas las canchas: una fila por día (sin repetir)');
select pg_temp.espera(pg_temp.bloques('Finde'), '* 6 08:00-10:00 torneo,* 7 08:00-10:00 torneo',
  'todas las canchas = cancha_id null');
select pg_temp.espera((select string_agg(distinct vigente_desde::text, ',') from tenis_bloques where titulo = 'Finde'),
  '2026-11-20', 'sin vigente_desde arranca hoy (como tenis_bloque_guardar)');

-- Rechazos: no se crea nada.
select pg_temp.espera(pg_temp.err($$select tenis_bloques_fijos_crear(jsonb_build_object('canchas', pg_temp.cas(1),
  'dias_semana', '[1,8]'::jsonb, 'tipo', 'clase', 'titulo', 'Mal', 'hora_desde', '18:00', 'hora_hasta', '20:00'))$$),
  'bloque_invalido', 'día de la semana 8 → bloque_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_bloques_fijos_crear(jsonb_build_object('canchas', pg_temp.cas(1),
  'dias_semana', '["lunes"]'::jsonb, 'tipo', 'clase', 'titulo', 'Mal', 'hora_desde', '18:00', 'hora_hasta', '20:00'))$$),
  'bloque_invalido', 'día que no es número → bloque_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_bloques_fijos_crear(jsonb_build_object('canchas', pg_temp.cas(1),
  'dias_semana', '[]'::jsonb, 'tipo', 'clase', 'titulo', 'Mal', 'hora_desde', '18:00', 'hora_hasta', '20:00'))$$),
  'parametros', 'sin días → parametros');
select pg_temp.espera(pg_temp.err($$select tenis_bloques_fijos_crear(jsonb_build_object('canchas', '[]'::jsonb,
  'dias_semana', '[1]'::jsonb, 'tipo', 'clase', 'titulo', 'Mal', 'hora_desde', '18:00', 'hora_hasta', '20:00'))$$),
  'parametros', 'canchas vacía → parametros (todas es null)');
select pg_temp.espera(pg_temp.err($$select tenis_bloques_fijos_crear(jsonb_build_object('canchas', '["x"]'::jsonb,
  'dias_semana', '[1]'::jsonb, 'tipo', 'clase', 'titulo', 'Mal', 'hora_desde', '18:00', 'hora_hasta', '20:00'))$$),
  'parametros', 'cancha mal formada → parametros');
select pg_temp.espera(pg_temp.err($$select tenis_bloques_fijos_crear(jsonb_build_object('canchas', pg_temp.cas(1) || to_jsonb(gen_random_uuid()),
  'dias_semana', '[1]'::jsonb, 'tipo', 'clase', 'titulo', 'Mal', 'hora_desde', '18:00', 'hora_hasta', '20:00'))$$),
  'cancha_inexistente', 'una cancha que no existe → cancha_inexistente');
select pg_temp.espera(pg_temp.err($$select tenis_bloques_fijos_crear(jsonb_build_object('canchas', pg_temp.cas(1, 2),
  'dias_semana', '[1,2]'::jsonb, 'tipo', 'raro', 'titulo', 'Mal', 'hora_desde', '18:00', 'hora_hasta', '20:00'))$$),
  'tipo_bloque_invalido', 'tipo que no existe → tipo_bloque_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_bloques_fijos_crear(jsonb_build_object('canchas', pg_temp.cas(1, 2),
  'dias_semana', '[1,2]'::jsonb, 'tipo', 'clase', 'titulo', 'Mal', 'hora_desde', '20:00', 'hora_hasta', '18:00'))$$),
  'bloque_invalido', 'horario invertido → bloque_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_bloques_fijos_crear(jsonb_build_object('canchas', pg_temp.cas(1, 2),
  'dias_semana', '[1,2]'::jsonb, 'tipo', 'clase', 'titulo', 'Mal', 'hora_desde', '18:00', 'hora_hasta', '20:00',
  'vigente_desde', '2026-12-01', 'vigente_hasta', '2026-11-01'))$$),
  'bloque_invalido', 'vigencia invertida → bloque_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_bloques_fijos_crear(jsonb_build_object('canchas', pg_temp.cas(1, 2),
  'dias_semana', '[1,2]'::jsonb, 'tipo', 'clase', 'titulo', '  ', 'hora_desde', '18:00', 'hora_hasta', '20:00'))$$),
  'bloque_invalido', 'sin título → bloque_invalido');
select pg_temp.espera(pg_temp.nbloques('Mal'), '0', 'los rechazos no crearon nada');

-- Atomicidad: la falla en el miércoles deshace lunes y martes, en las dos canchas.
select pg_temp.espera(pg_temp.err($$select tenis_bloques_fijos_crear(jsonb_build_object('canchas', pg_temp.cas(1, 2),
  'dias_semana', '[1,2,3]'::jsonb, 'tipo', 'clase', 'titulo', 'Falla', 'hora_desde', '18:00', 'hora_hasta', '20:00'))$$),
  'falla_prueba', 'fijo: falla a mitad de camino');
select pg_temp.espera(pg_temp.nbloques('Falla'), '0', 'fijo: todo o nada, no quedó ninguno');

-- ═════════════════════════════════════════════════════════════════════════════
-- Puntuales: rango de fechas × canchas
-- ═════════════════════════════════════════════════════════════════════════════

-- r1: 01 sáb 21 17:00 · r2: 02 dom 22 15:30 · r3: 03 sáb 21 17:00 (otra cancha) · r4: 01 mar 24
-- 17:00 (fuera del rango).
select pg_temp.guardar('r1', tenis_reservar_staff(pg_temp.ca(1), pg_temp.t('2026-11-21 17:00'), 'singles',
  pg_temp.j(3), '{"socio_id":"b0000000-0000-0000-0000-000000000002"}'));
select pg_temp.guardar('r2', tenis_reservar_staff(pg_temp.ca(2), pg_temp.t('2026-11-22 15:30'), 'singles',
  pg_temp.j(3), '{"socio_id":"b0000000-0000-0000-0000-000000000002"}'));
select pg_temp.guardar('r3', tenis_reservar_staff(pg_temp.ca(3), pg_temp.t('2026-11-21 17:00'), 'singles',
  pg_temp.j(4), '{"socio_id":"b0000000-0000-0000-0000-000000000001"}'));
-- r4 se carga con "ahora" el domingo (la anticipación es de 2 días) y se vuelve al viernes.
select set_config('test.ahora', '2026-11-22 10:00:00-03', false);
select pg_temp.guardar('r4', tenis_reservar_staff(pg_temp.ca(1), pg_temp.t('2026-11-24 17:00'), 'singles',
  pg_temp.j(4), '{"socio_id":"b0000000-0000-0000-0000-000000000001"}'));
select set_config('test.ahora', '', false);
select pg_temp.espera(pg_temp.estado('r1') || '/' || pg_temp.estado('r2') || '/' || pg_temp.estado('r3') || '/' || pg_temp.estado('r4'),
  'confirmada/confirmada/confirmada/confirmada', 'reservas de prueba');

create temp table t_res (k text primary key, r jsonb);
insert into t_res select 'lluvia', tenis_bloqueos_puntuales_crear(jsonb_build_object('canchas', pg_temp.cas(2, 1),
  'desde', '2026-11-21', 'hasta', '2026-11-23', 'hora_desde', '16:00', 'hora_hasta', '19:00',
  'tipo', 'no_disponible', 'titulo', 'Lluvia'));
select pg_temp.espera((select (r->>'creados') || '/' || jsonb_array_length(r->'bloques') from t_res where k = 'lluvia'),
  '6/6', 'puntual: 2 canchas × 3 días = 6 bloques');
select pg_temp.espera(pg_temp.bloques('Lluvia'),
  '01 2026-11-21 16:00-19:00 no_disponible,01 2026-11-22 16:00-19:00 no_disponible,01 2026-11-23 16:00-19:00 no_disponible,'
  || '02 2026-11-21 16:00-19:00 no_disponible,02 2026-11-22 16:00-19:00 no_disponible,02 2026-11-23 16:00-19:00 no_disponible',
  'una fila por cancha y fecha');
select pg_temp.espera((select pg_temp.claves(r->'reservas_canceladas') || '|' || pg_temp.claves(
    (select jsonb_agg(a->'reserva_id') from jsonb_array_elements(r->'reservas') a)) from t_res where k = 'lluvia'),
  'r1,r2|r1,r2', 'cancela r1 y r2, una vez cada una, con su aviso');
select pg_temp.espera(
  (select estado || '/' || cancelacion_motivo || '/' || (cancelada_por = 'a0000000-0000-0000-0000-0000000000a1')::text
     from tenis_reservas where id = pg_temp.id('r1')),
  'cancelada/Lluvia/true', 'r1 cancelada con el título, por la gestora');
select pg_temp.espera(pg_temp.estado('r3') || '/' || pg_temp.estado('r4'), 'confirmada/confirmada',
  'otra cancha y fuera del rango: siguen');

select pg_temp.espera(
  (select (r->>'creados') || '|' || pg_temp.claves(r->'reservas_canceladas') || '|' || jsonb_array_length(r->'reservas')
     from tenis_bloqueos_puntuales_crear(jsonb_build_object('canchas', null, 'desde', '2026-11-21', 'hasta', '2026-11-21',
       'hora_desde', '16:30', 'hora_hasta', '18:00', 'tipo', 'en_suspenso', 'titulo', 'Revisión')) r),
  '1|r3|1', 'todas las canchas, un día: una fila; cancela r3 (r1 ya estaba cancelada, no se repite)');
select pg_temp.espera(pg_temp.bloques('Revisión'), '* 2026-11-21 16:30-18:00 en_suspenso', 'todas las canchas = cancha_id null');

-- Rango.
select pg_temp.espera(pg_temp.err($$select tenis_bloqueos_puntuales_crear(jsonb_build_object('canchas', pg_temp.cas(8),
  'desde', '2026-12-01', 'hasta', '2027-02-01', 'hora_desde', '08:00', 'hora_hasta', '09:00', 'tipo', 'no_disponible', 'titulo', 'Mal'))$$),
  'rango_invalido', 'más de 62 días → rango_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_bloqueos_puntuales_crear(jsonb_build_object('canchas', pg_temp.cas(8),
  'desde', '2026-12-02', 'hasta', '2026-12-01', 'hora_desde', '08:00', 'hora_hasta', '09:00', 'tipo', 'no_disponible', 'titulo', 'Mal'))$$),
  'rango_invalido', 'hasta antes que desde → rango_invalido');
select pg_temp.espera(
  (select r->>'creados' from tenis_bloqueos_puntuales_crear(jsonb_build_object('canchas', pg_temp.cas(8),
     'desde', '2026-12-01', 'hasta', '2027-01-31', 'hora_desde', '08:00', 'hora_hasta', '09:00',
     'tipo', 'no_disponible', 'titulo', 'Pretemporada')) r),
  '62', '62 días justos: se crean');
select pg_temp.espera(pg_temp.err($$select tenis_bloqueos_puntuales_crear(jsonb_build_object('canchas', pg_temp.cas(8),
  'desde', '2026-12-01', 'hasta', '2026-13-01', 'hora_desde', '08:00', 'hora_hasta', '09:00', 'tipo', 'no_disponible', 'titulo', 'Mal'))$$),
  'bloque_invalido', 'fecha inválida → bloque_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_bloqueos_puntuales_crear(jsonb_build_object('canchas', pg_temp.cas(8),
  'desde', '2026-12-01', 'hasta', '2026-12-02', 'hora_desde', '09:00', 'hora_hasta', '08:00', 'tipo', 'no_disponible', 'titulo', 'Mal'))$$),
  'bloque_invalido', 'horario invertido → bloque_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_bloqueos_puntuales_crear(jsonb_build_object('canchas', pg_temp.cas(8),
  'desde', '2026-12-01', 'hasta', '2026-12-02', 'hora_desde', '08:00', 'tipo', 'no_disponible', 'titulo', 'Mal'))$$),
  'bloque_invalido', 'sin hora de fin → bloque_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_bloqueos_puntuales_crear(jsonb_build_object('canchas', pg_temp.cas(1, 8),
  'desde', '2026-11-24', 'hasta', '2026-11-25', 'hora_desde', '16:00', 'hora_hasta', '19:00', 'tipo', 'raro', 'titulo', 'Mal'))$$),
  'tipo_bloque_invalido', 'tipo que no existe → tipo_bloque_invalido');
select pg_temp.espera(pg_temp.nbloques('Mal') || '/' || pg_temp.estado('r4'), '0/confirmada',
  'los rechazos no crearon nada ni cancelaron r4');

-- Atomicidad: el 24 se crea el bloque y se cancela r4; la falla del 25 deshace todo.
select pg_temp.espera(pg_temp.err($$select tenis_bloqueos_puntuales_crear(jsonb_build_object('canchas', pg_temp.cas(1),
  'desde', '2026-11-24', 'hasta', '2026-11-25', 'hora_desde', '16:00', 'hora_hasta', '19:00', 'tipo', 'no_disponible', 'titulo', 'Falla'))$$),
  'falla_prueba', 'puntual: falla a mitad de camino');
select pg_temp.espera(pg_temp.nbloques('Falla') || '/' || pg_temp.estado('r4'), '0/confirmada',
  'puntual: todo o nada, ni bloques ni r4 cancelada');

-- ═════════════════════════════════════════════════════════════════════════════
-- Tipos de la gestora
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.espera(tenis_tipo_bloque_guardar('{"nombre": "Escuelita", "color": "rosa"}'), 'escuelita', 'tipo propio');
select pg_temp.espera(
  (select r->>'creados' from tenis_bloques_fijos_crear(jsonb_build_object('canchas', pg_temp.cas(6), 'dias_semana', '[2,4]'::jsonb,
     'tipo', 'escuelita', 'titulo', 'Escuelita', 'hora_desde', '17:00', 'hora_hasta', '18:00')) r)
  || '/' || (select r->>'creados' from tenis_bloqueos_puntuales_crear(jsonb_build_object('canchas', pg_temp.cas(6),
     'desde', '2026-11-28', 'hasta', '2026-11-29', 'hora_desde', '09:00', 'hora_hasta', '10:00',
     'tipo', 'escuelita', 'titulo', 'Escuelita')) r),
  '2/2', 'un tipo propio activo vale en los dos');
select tenis_tipo_bloque_guardar('{"clave": "escuelita", "nombre": "Escuelita", "color": "rosa", "activo": false}');
select pg_temp.espera(pg_temp.err($$select tenis_bloques_fijos_crear(jsonb_build_object('canchas', pg_temp.cas(6),
  'dias_semana', '[3]'::jsonb, 'tipo', 'escuelita', 'titulo', 'Mal', 'hora_desde', '17:00', 'hora_hasta', '18:00'))$$),
  'tipo_bloque_invalido', 'desactivado → tipo_bloque_invalido');

-- ═════════════════════════════════════════════════════════════════════════════
-- Sólo la gestora (o admin)
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.como('canchero');
select pg_temp.espera(pg_temp.err($$select tenis_bloques_fijos_crear(jsonb_build_object('canchas', null,
  'dias_semana', '[1]'::jsonb, 'tipo', 'clase', 'titulo', 'Mal', 'hora_desde', '18:00', 'hora_hasta', '20:00'))$$)
  || '/' || pg_temp.err($$select tenis_bloqueos_puntuales_crear(jsonb_build_object('canchas', null, 'desde', '2026-11-28',
  'hasta', '2026-11-28', 'hora_desde', '08:00', 'hora_hasta', '09:00', 'tipo', 'no_disponible', 'titulo', 'Mal'))$$),
  'no_autorizado/no_autorizado', 'el canchero no crea bloques');
select pg_temp.como('rugby');
select pg_temp.espera(pg_temp.err($$select tenis_bloques_fijos_crear(jsonb_build_object('canchas', null,
  'dias_semana', '[1]'::jsonb, 'tipo', 'clase', 'titulo', 'Mal', 'hora_desde', '18:00', 'hora_hasta', '20:00'))$$)
  || '/' || pg_temp.err($$select tenis_bloqueos_puntuales_crear(jsonb_build_object('canchas', null, 'desde', '2026-11-28',
  'hasta', '2026-11-28', 'hora_desde', '08:00', 'hora_hasta', '09:00', 'tipo', 'no_disponible', 'titulo', 'Mal'))$$),
  'no_autorizado/no_autorizado', 'subcomisión de otro deporte no crea bloques');
select pg_temp.como('p1');
select pg_temp.espera(pg_temp.err($$select tenis_bloques_fijos_crear(jsonb_build_object('canchas', null,
  'dias_semana', '[1]'::jsonb, 'tipo', 'clase', 'titulo', 'Mal', 'hora_desde', '18:00', 'hora_hasta', '20:00'))$$)
  || '/' || pg_temp.err($$select tenis_bloqueos_puntuales_crear(jsonb_build_object('canchas', null, 'desde', '2026-11-28',
  'hasta', '2026-11-28', 'hora_desde', '08:00', 'hora_hasta', '09:00', 'tipo', 'no_disponible', 'titulo', 'Mal'))$$),
  'no_autorizado/no_autorizado', 'un socio no crea bloques');
select pg_temp.espera(pg_temp.nbloques('Mal'), '0', 'nada creado por los que no pueden');

select pg_temp.como('admin');
select pg_temp.espera(
  (select r->>'creados' from tenis_bloques_fijos_crear(jsonb_build_object('canchas', pg_temp.cas(7), 'dias_semana', '[1]'::jsonb,
     'tipo', 'clase', 'titulo', 'Admin', 'hora_desde', '18:00', 'hora_hasta', '20:00')) r),
  '1', 'admin también crea');

rollback;
