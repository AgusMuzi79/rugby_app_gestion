-- Pruebas de la migración 20261212000000_tenis_bloques_excepciones: la gestora borra un bloque
-- fijo como en un calendario (tenis_bloque_cancelar):
--   · 'dia'        → sólo esa fecha queda libre (excepción); la serie sigue.
--   · 'siguientes' → la serie termina el día anterior (sin días que queden, se borra).
--   · 'todos'      → se borra la serie entera (igual que tenis_bloque_borrar).
-- Todo lo que expande bloques fijos en una fecha (tenis_bloques_dia → validar_turno,
-- disponibilidad, grilla, semana; tenis_resumen_mes) saltea las excepciones.
--
-- SQL plano para correr en un Postgres DESCARTABLE (nunca contra producción):
--   docker run --rm -d --name tenis-pg -e POSTGRES_PASSWORD=x postgres:17
--   docker exec tenis-pg pg_isready -U postgres   (repetir hasta "accepting connections")
--   docker cp supabase tenis-pg:/work
--   docker exec tenis-pg psql -U postgres -v ON_ERROR_STOP=1 -f /work/tests/tenis_bloques_excepciones.sql
--   docker rm -f tenis-pg
--
-- Mismos stubs y utilidades que tenis_anticipacion_invitado.sql (copiados: cada archivo corre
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
\ir ../migrations/20261212000000_tenis_bloques_excepciones.sql
-- Re-ejecutable.
\ir ../migrations/20261212000000_tenis_bloques_excepciones.sql

-- ─── Utilidades de prueba ─────────────────────────────────────────────────────

create or replace function tenis_ahora() returns timestamptz language sql stable as $$
  select coalesce(nullif(current_setting('test.ahora', true), ''), '2026-11-20 10:00:00-03')::timestamptz
$$;

create function pg_temp.como(p text) returns void language sql as $$
  select set_config('test.uid', case p
    when 'p2' then 'a0000000-0000-0000-0000-000000000002'
    when 'rugby' then 'a0000000-0000-0000-0000-0000000000a2'
    when 'gestor' then 'a0000000-0000-0000-0000-0000000000a1'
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

-- Ejecuta y devuelve 'ok', el código o '<código>|<detail>' si el error trae DETAIL.
create function pg_temp.err(p_sql text) returns text language plpgsql as $$
declare
  v_det text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics v_det = pg_exception_detail;
  return sqlerrm || case when coalesce(v_det, '') = '' then '' else '|' || v_det end;
end $$;

create function pg_temp.espera(p_real text, p_esperado text, p_msg text) returns void language plpgsql as $$
begin
  if p_real is distinct from p_esperado then
    raise exception 'FALLO [%]: esperado %, obtenido %', p_msg, p_esperado, p_real;
  end if;
  raise notice 'ok   - %', p_msg;
end $$;


-- Bloques de prueba por clave.
create temp table t_bl (k text primary key, id uuid);
-- Crea un bloque fijo como la gestora (cancha null = todas).
create function pg_temp.fijo(p_k text, p_cancha int, p_dia int, p_desde text, p_hasta text,
                             p_vig_desde text, p_vig_hasta text default null) returns uuid language plpgsql as $$
declare v uuid;
begin
  perform pg_temp.como('gestor');
  v := tenis_bloque_guardar(jsonb_build_object(
    'cancha_id', case when p_cancha is null then null else pg_temp.ca(p_cancha) end,
    'tipo', 'clase', 'titulo', 'Serie ' || p_k, 'dia_semana', p_dia,
    'hora_desde', p_desde, 'hora_hasta', p_hasta, 'vigente_desde', p_vig_desde, 'vigente_hasta', p_vig_hasta));
  insert into t_bl values (p_k, v) on conflict (k) do update set id = excluded.id;
  return v;
end $$;
create function pg_temp.bl(k text) returns uuid language sql as $$ select id from t_bl where t_bl.k = $1 $$;
-- Ítems del bloque en la grilla / disponibilidad de una fecha (uno por cancha).
create function pg_temp.en_grilla(k text, f date) returns text language sql as $$
  select count(*)::text from jsonb_array_elements(tenis_grilla(f)->'items') i
  where i->>'bloque_id' = pg_temp.bl(k)::text
$$;
create function pg_temp.en_disp(k text, f date) returns text language sql as $$
  select count(*)::text from jsonb_array_elements(tenis_disponibilidad(f)->'items') i
  where i->>'bloque_id' = pg_temp.bl(k)::text
$$;
create function pg_temp.bloques_mes(f date) returns text language sql as $$
  select tenis_resumen_mes(f, f)->0->>'bloques'
$$;
create function pg_temp.libres(f date, p_hora text) returns text language sql as $$
  select s->>'libres' from jsonb_array_elements(tenis_disponibilidad_semana(f, 1)) d,
         jsonb_array_elements(d->'slots') s where s->>'hora' = p_hora
$$;
create function pg_temp.cancelar(k text, f text, a text) returns text language sql as $$
  select pg_temp.err(format('select tenis_bloque_cancelar(%L, %L, %L)', pg_temp.bl(k), f, a))
$$;
create function pg_temp.nexc(k text) returns text language sql as $$
  select count(*)::text from tenis_bloques_excepciones where bloque_id = pg_temp.bl(k)
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- Tabla cerrada
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.espera((select relrowsecurity::text from pg_class where oid = 'tenis_bloques_excepciones'::regclass),
  'true', 'excepciones: RLS activa');
select pg_temp.espera(has_table_privilege('authenticated', 'tenis_bloques_excepciones', 'select')::text
  || '/' || has_table_privilege('anon', 'tenis_bloques_excepciones', 'select')::text,
  'false/false', 'excepciones: ni authenticated ni anon la leen');
select pg_temp.espera(has_function_privilege('authenticated', 'tenis_bloque_cancelar(uuid, date, text)', 'execute')::text
  || '/' || has_function_privilege('anon', 'tenis_bloque_cancelar(uuid, date, text)', 'execute')::text,
  'true/false', 'tenis_bloque_cancelar: authenticated sí, anon no');

-- ═════════════════════════════════════════════════════════════════════════════
-- 'dia': sólo esa fecha queda libre; todo lo que mira bloques coincide
-- ═════════════════════════════════════════════════════════════════════════════

-- Sábados 18–20 en la cancha 03, desde el 2026-11-14.
select pg_temp.fijo('sab', 3, 6, '18:00', '20:00', '2026-11-14');

select pg_temp.como('gestor');
select pg_temp.espera(pg_temp.en_grilla('sab', '2026-11-21') || '/' || pg_temp.en_disp('sab', '2026-11-21')
  || '/' || pg_temp.bloques_mes('2026-11-21') || '/' || pg_temp.libres('2026-11-21', '18:00'),
  '1/1/1/7', 'antes: el sábado 21 está bloqueado (grilla, disponibilidad, mes, semana)');
select pg_temp.espera(pg_temp.err($$select tenis_validar_turno(pg_temp.ca(3), pg_temp.t('2026-11-21 18:00'), pg_temp.t('2026-11-21 19:00'))$$),
  'bloqueado', 'antes: validar_turno lo rechaza');
select pg_temp.como('p2');
select pg_temp.espera(pg_temp.err($$select tenis_reservar(pg_temp.ca(3), pg_temp.t('2026-11-21 18:00'), 'singles', pg_temp.j(4))$$),
  'bloqueado', 'antes: un socio no lo puede reservar');

select pg_temp.como('gestor');
select pg_temp.espera((select r->>'resultado' from tenis_bloque_cancelar(pg_temp.bl('sab'), '2026-11-21', 'dia') r),
  'excepcion', 'dia: la gestora libera el sábado 21');
select pg_temp.espera(pg_temp.cancelar('sab', '2026-11-21', 'dia'), 'ok', 'dia: repetirlo no falla');
select pg_temp.espera(pg_temp.nexc('sab'), '1', 'dia: una sola excepción');

select pg_temp.espera(pg_temp.en_grilla('sab', '2026-11-21') || '/' || pg_temp.en_disp('sab', '2026-11-21')
  || '/' || pg_temp.bloques_mes('2026-11-21') || '/' || pg_temp.libres('2026-11-21', '18:00'),
  '0/0/0/8', 'dia: el 21 queda libre en grilla, disponibilidad, mes y semana');
select pg_temp.espera(pg_temp.err($$select tenis_validar_turno(pg_temp.ca(3), pg_temp.t('2026-11-21 18:00'), pg_temp.t('2026-11-21 19:00'))$$),
  'ok', 'dia: validar_turno lo deja pasar');
select pg_temp.espera(pg_temp.en_grilla('sab', '2026-11-14') || '/' || pg_temp.en_grilla('sab', '2026-11-28')
  || '/' || pg_temp.bloques_mes('2026-11-28'),
  '1/1/1', 'dia: los otros sábados siguen bloqueados');
select pg_temp.espera((select (activo and vigente_hasta is null)::text from tenis_bloques where id = pg_temp.bl('sab')),
  'true', 'dia: la serie no cambia');

select pg_temp.como('p2');
select pg_temp.espera(pg_temp.en_disp('sab', '2026-11-21'), '0', 'dia: el socio tampoco lo ve');
select pg_temp.espera(pg_temp.err($$select tenis_reservar(pg_temp.ca(3), pg_temp.t('2026-11-21 18:00'), 'singles', pg_temp.j(4))$$),
  'ok', 'dia: un socio reserva ese turno');

-- Cambiar el día de la semana de la serie borra sus excepciones (ya no corresponden).
select pg_temp.como('gestor');
select tenis_bloque_guardar(jsonb_build_object('id', pg_temp.bl('sab'), 'cancha_id', pg_temp.ca(3), 'tipo', 'clase',
  'titulo', 'Serie sab', 'dia_semana', 6, 'hora_desde', '18:00', 'hora_hasta', '21:00', 'vigente_desde', '2026-11-14'));
select pg_temp.espera(pg_temp.nexc('sab'), '1', 'editar el horario mantiene la excepción');
select tenis_bloque_guardar(jsonb_build_object('id', pg_temp.bl('sab'), 'cancha_id', pg_temp.ca(3), 'tipo', 'clase',
  'titulo', 'Serie sab', 'dia_semana', 5, 'hora_desde', '18:00', 'hora_hasta', '21:00', 'vigente_desde', '2026-11-14'));
select pg_temp.espera(pg_temp.nexc('sab'), '0', 'cambiar el día de la semana borra las excepciones');

-- ═════════════════════════════════════════════════════════════════════════════
-- Bloque de todas las canchas: la excepción libera todas ese día
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.fijo('dom', null, 7, '11:00', '12:00', '2026-11-15');
select pg_temp.como('gestor');
select pg_temp.espera(pg_temp.en_grilla('dom', '2026-11-22') || '/' || pg_temp.libres('2026-11-22', '11:00'),
  '8/0', 'todas las canchas: antes ocupa las 8');
select pg_temp.espera(pg_temp.cancelar('dom', '2026-11-22', 'dia'), 'ok', 'todas las canchas: dia');
select pg_temp.espera(pg_temp.en_grilla('dom', '2026-11-22') || '/' || pg_temp.libres('2026-11-22', '11:00')
  || '/' || pg_temp.bloques_mes('2026-11-22') || '/' || pg_temp.en_grilla('dom', '2026-11-29'),
  '0/8/0/8', 'todas las canchas: el 22 quedan las 8 libres; el 29 sigue en las 8');

-- ═════════════════════════════════════════════════════════════════════════════
-- 'siguientes': la serie termina el día anterior
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.fijo('lun', 4, 1, '09:00', '10:00', '2026-11-16');
select pg_temp.como('gestor');
select pg_temp.espera(pg_temp.cancelar('lun', '2026-12-14', 'dia'), 'ok', 'siguientes: una excepción más adelante');
select pg_temp.espera((select r->>'resultado' || ' ' || (r->>'vigente_hasta') from tenis_bloque_cancelar(pg_temp.bl('lun'), '2026-11-30', 'siguientes') r),
  'recortado 2026-11-29', 'siguientes: termina el domingo 29');
select pg_temp.espera((select vigente_hasta::text from tenis_bloques where id = pg_temp.bl('lun')), '2026-11-29',
  'siguientes: vigente_hasta = fecha − 1');
select pg_temp.espera(pg_temp.en_grilla('lun', '2026-11-23') || '/' || pg_temp.en_grilla('lun', '2026-11-30')
  || '/' || pg_temp.en_grilla('lun', '2026-12-07'),
  '1/0/0', 'siguientes: el 23 sigue; el 30 y el 7 quedan libres');
select pg_temp.espera(pg_temp.nexc('lun'), '0', 'siguientes: se van las excepciones que quedaron fuera');
select pg_temp.espera(pg_temp.cancelar('lun', '2026-12-07', 'dia'), 'fecha_fuera_de_serie',
  'siguientes: después del fin ya no es de la serie');

-- Desde el primer día de la serie: no queda ningún día → se borra.
select pg_temp.fijo('mar', 5, 2, '09:00', '10:00', '2026-11-24');
select pg_temp.como('gestor');
select pg_temp.espera((select r->>'resultado' from tenis_bloque_cancelar(pg_temp.bl('mar'), '2026-11-24', 'siguientes') r),
  'borrado', 'siguientes desde el primer día: se borra la serie');
select pg_temp.espera((select count(*)::text from tenis_bloques where id = pg_temp.bl('mar')), '0',
  'siguientes desde el primer día: no queda la fila');
-- vigente_desde antes del día de la semana: el primer martes igual es el único.
select pg_temp.fijo('mar2', 5, 2, '11:00', '12:00', '2026-11-23');
select pg_temp.como('gestor');
select pg_temp.espera((select r->>'resultado' from tenis_bloque_cancelar(pg_temp.bl('mar2'), '2026-11-24', 'siguientes') r),
  'borrado', 'siguientes desde la primera vez que rige: se borra');

-- ═════════════════════════════════════════════════════════════════════════════
-- 'todos': se borra la serie entera
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.fijo('jue', 6, 4, '09:00', '10:00', '2026-11-19');
select pg_temp.como('gestor');
select pg_temp.espera(pg_temp.cancelar('jue', '2026-11-26', 'dia'), 'ok', 'todos: con una excepción');
select pg_temp.espera((select r->>'resultado' from tenis_bloque_cancelar(pg_temp.bl('jue'), '2026-12-03', 'todos') r),
  'borrado', 'todos: se borra');
select pg_temp.espera((select count(*)::text from tenis_bloques where id = pg_temp.bl('jue'))
  || '/' || pg_temp.nexc('jue') || '/' || pg_temp.en_grilla('jue', '2026-11-19'),
  '0/0/0', 'todos: sin fila, sin excepciones, fuera de la grilla');
select pg_temp.espera(pg_temp.cancelar('jue', '2026-12-03', 'todos'), 'bloque_inexistente', 'todos: dos veces → bloque_inexistente');
-- 'todos' no necesita fecha.
select pg_temp.fijo('vie', 6, 5, '09:00', '10:00', '2026-11-20');
select pg_temp.como('gestor');
select pg_temp.espera(pg_temp.err(format('select tenis_bloque_cancelar(%L, null, ''todos'')', pg_temp.bl('vie'))),
  'ok', 'todos: sin fecha también');

-- ═════════════════════════════════════════════════════════════════════════════
-- Rechazos
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.fijo('mie', 7, 3, '09:00', '10:00', '2026-11-18', '2026-12-16');
select pg_temp.como('gestor');
select pg_temp.espera(pg_temp.cancelar('mie', '2026-11-26', 'dia'), 'fecha_fuera_de_serie', 'otro día de la semana → fecha_fuera_de_serie');
select pg_temp.espera(pg_temp.cancelar('mie', '2026-11-26', 'siguientes'), 'fecha_fuera_de_serie', 'siguientes en otro día → fecha_fuera_de_serie');
select pg_temp.espera(pg_temp.cancelar('mie', '2026-11-11', 'dia'), 'fecha_fuera_de_serie', 'antes de vigente_desde → fecha_fuera_de_serie');
select pg_temp.espera(pg_temp.cancelar('mie', '2026-12-23', 'dia'), 'fecha_fuera_de_serie', 'después de vigente_hasta → fecha_fuera_de_serie');
select pg_temp.espera(pg_temp.cancelar('mie', '2026-12-16', 'dia'), 'ok', 'el último día de la vigencia sí');
select pg_temp.espera(pg_temp.cancelar('mie', null, 'dia'), 'parametros', 'dia sin fecha → parametros');
select pg_temp.espera(pg_temp.cancelar('mie', '2026-11-25', 'otra'), 'parametros', 'alcance desconocido → parametros');
select pg_temp.espera(pg_temp.cancelar('mie', '2026-11-25', null), 'parametros', 'sin alcance → parametros');
select pg_temp.espera(pg_temp.err(format('select tenis_bloque_cancelar(%L, %L, ''dia'')', gen_random_uuid(), '2026-11-25')),
  'bloque_inexistente', 'bloque que no existe → bloque_inexistente');
select tenis_bloque_guardar(jsonb_build_object('id', pg_temp.bl('mie'), 'cancha_id', pg_temp.ca(7), 'tipo', 'clase',
  'titulo', 'Serie mie', 'dia_semana', 3, 'hora_desde', '09:00', 'hora_hasta', '10:00',
  'vigente_desde', '2026-11-18', 'vigente_hasta', '2026-12-16', 'activo', false));
select pg_temp.espera(pg_temp.cancelar('mie', '2026-11-25', 'dia'), 'bloque_inexistente', 'bloque inactivo → bloque_inexistente');

-- Un puntual se borra con tenis_bloque_borrar.
insert into t_bl values ('punt', (select tenis_bloque_guardar(jsonb_build_object('cancha_id', pg_temp.ca(8), 'tipo', 'no_disponible',
  'titulo', 'Lluvia', 'fecha', '2026-11-25', 'hora_desde', '09:00', 'hora_hasta', '10:00'))));
select pg_temp.espera(pg_temp.cancelar('punt', '2026-11-25', 'dia') || '/' || pg_temp.cancelar('punt', '2026-11-25', 'todos'),
  'bloque_no_recurrente/bloque_no_recurrente', 'puntual → bloque_no_recurrente');

-- Sólo la gestora (o admin).
select pg_temp.fijo('otro', 8, 6, '09:00', '10:00', '2026-11-14');
select pg_temp.como('canchero');
select pg_temp.espera(pg_temp.cancelar('otro', '2026-11-21', 'dia'), 'no_autorizado', 'canchero → no_autorizado');
select pg_temp.como('rugby');
select pg_temp.espera(pg_temp.cancelar('otro', '2026-11-21', 'todos'), 'no_autorizado', 'subcomisión de otro deporte → no_autorizado');
select pg_temp.como('p2');
select pg_temp.espera(pg_temp.cancelar('otro', '2026-11-21', 'siguientes'), 'no_autorizado', 'socio → no_autorizado');
select pg_temp.como('');
select pg_temp.espera(pg_temp.cancelar('otro', '2026-11-21', 'dia'), 'no_autorizado', 'sin sesión → no_autorizado');
select pg_temp.espera(pg_temp.nexc('otro') || '/' || (select count(*)::text from tenis_bloques where id = pg_temp.bl('otro')),
  '0/1', 'nada cambió por los que no pueden');
select pg_temp.como('admin');
select pg_temp.espera(pg_temp.cancelar('otro', '2026-11-21', 'dia'), 'ok', 'admin también');

rollback;
