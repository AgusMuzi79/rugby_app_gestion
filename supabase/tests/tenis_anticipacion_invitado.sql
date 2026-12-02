-- Pruebas de la migración 20261211000000_tenis_anticipacion_invitado: los no socios (web pública,
-- tenis_invitado_reservar) sólo reservan turnos que empiezan dentro de las próximas
-- tenis_config.anticipacion_invitado_horas (24 por defecto); los socios siguen con
-- anticipacion_dias y la gestión no tiene este límite.
--
-- SQL plano para correr en un Postgres DESCARTABLE (nunca contra producción):
--   docker run --rm -d --name tenis-pg -e POSTGRES_PASSWORD=x postgres:17
--   docker exec tenis-pg pg_isready -U postgres   (repetir hasta "accepting connections")
--   docker cp supabase tenis-pg:/work
--   docker exec tenis-pg psql -U postgres -v ON_ERROR_STOP=1 -f /work/tests/tenis_anticipacion_invitado.sql
--   docker rm -f tenis-pg
--
-- Mismos stubs y utilidades que tenis_comprobante_whatsapp.sql (copiados: cada archivo corre solo,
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
\ir ../migrations/20261205000000_tenis_tipos_bloque.sql
\ir ../migrations/20261206000000_tenis_staff_cambiar_horario.sql
\ir ../migrations/20261207000000_tenis_calendario_anual.sql
\ir ../migrations/20261208000000_tenis_comprobante_whatsapp.sql
\ir ../migrations/20261209000000_tenis_bloques_varios_dias.sql
\ir ../migrations/20261210000000_bandeja_notificaciones.sql
\ir ../migrations/20261211000000_tenis_anticipacion_invitado.sql

-- ─── Utilidades de prueba ─────────────────────────────────────────────────────

create or replace function tenis_ahora() returns timestamptz language sql stable as $$
  select coalesce(nullif(current_setting('test.ahora', true), ''), '2026-11-20 10:00:00-03')::timestamptz
$$;

create function pg_temp.como(p text) returns void language sql as $$
  select set_config('test.uid', case p
    when 'p2' then 'a0000000-0000-0000-0000-000000000002'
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

-- Hold de un invitado (sin sesión, como la Edge Function): cancha, inicio local y un número
-- que da DNI, jugador y token propios.
create function pg_temp.invitado(p_cancha int, p_inicio text, p_n int) returns text language plpgsql as $$
begin
  perform pg_temp.como('');
  return pg_temp.err(format(
    'select tenis_invitado_reservar(%L, %L, ''singles'', %L::jsonb, %L::jsonb, %L)',
    pg_temp.ca(p_cancha), pg_temp.t(p_inicio),
    jsonb_build_object('dni', (30333000 + p_n)::text, 'nombre', 'Inv', 'apellido', 'N' || p_n,
                       'email', 'inv' || p_n || '@example.com'),
    jsonb_build_array(jsonb_build_object('invitado',
      jsonb_build_object('dni', (31333000 + p_n)::text, 'nombre', 'Amigo', 'apellido', 'N' || p_n))),
    repeat(chr(96 + p_n), 64)));
end $$;

-- ═════════════════════════════════════════════════════════════════════════════
-- Config: anticipacion_invitado_horas
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.espera((select anticipacion_invitado_horas from tenis_config where id)::text, '24',
  'config: 24 horas por defecto');
select pg_temp.espera(tenis_config_json()->>'anticipacion_invitado_horas', '24',
  'config: va en tenis_config_json (grilla y app)');

select pg_temp.como('p2');
select pg_temp.espera(pg_temp.err($$select tenis_config_guardar('{"anticipacion_invitado_horas": 48}')$$),
  'no_autorizado', 'config: un socio no la guarda');
select pg_temp.como('canchero');
select pg_temp.espera(pg_temp.err($$select tenis_config_guardar('{"anticipacion_invitado_horas": 48}')$$),
  'no_autorizado', 'config: el canchero no la guarda');

select pg_temp.como('gestor');
select pg_temp.espera(tenis_config_guardar('{"anticipacion_invitado_horas": 48}')->>'anticipacion_invitado_horas', '48',
  'config: la gestora la guarda');
select pg_temp.espera(tenis_config_json()->>'anticipacion_invitado_horas', '48', 'config: se lee lo guardado');
select pg_temp.espera(tenis_config_guardar('{"hold_min": 15}')->>'anticipacion_invitado_horas', '48',
  'config: sin la clave (app anterior) se conserva');
select pg_temp.espera(pg_temp.err($$select tenis_config_guardar('{"anticipacion_invitado_horas": 0}')$$),
  'config_invalida', 'config: 0 horas rechazado');
select pg_temp.espera(pg_temp.err($$select tenis_config_guardar('{"anticipacion_invitado_horas": 169}')$$),
  'config_invalida', 'config: más de 168 horas rechazado');
select pg_temp.espera(pg_temp.err($$select tenis_config_guardar('{"anticipacion_invitado_horas": "mucho"}')$$),
  'config_invalida', 'config: texto rechazado');
select pg_temp.espera((select anticipacion_invitado_horas from tenis_config where id)::text, '48',
  'config: un valor inválido no pisa el guardado');
select pg_temp.espera(tenis_config_guardar('{"anticipacion_invitado_horas": 1}')->>'anticipacion_invitado_horas', '1',
  'config: 1 hora es el mínimo');
select pg_temp.espera(tenis_config_guardar('{"anticipacion_invitado_horas": 168}')->>'anticipacion_invitado_horas', '168',
  'config: 168 horas es el máximo');
select pg_temp.como('admin');
select pg_temp.espera(tenis_config_guardar('{"anticipacion_invitado_horas": 24}')->>'anticipacion_invitado_horas', '24',
  'config: admin también la guarda');

-- ═════════════════════════════════════════════════════════════════════════════
-- Invitados: sólo turnos que empiezan dentro de las próximas 24 horas
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.espera(pg_temp.invitado(1, '2026-11-21 09:00', 1), 'ok', 'invitado: a 23 h reserva');
select pg_temp.espera(pg_temp.invitado(2, '2026-11-21 10:00', 2), 'ok', 'invitado: a 24 h justas reserva');
select pg_temp.espera(pg_temp.invitado(3, '2026-11-21 11:00', 3), 'fuera_de_anticipacion_invitado|24',
  'invitado: a 25 h rechazado (con las horas en el detalle)');
select pg_temp.espera(pg_temp.invitado(3, '2026-11-22 10:00', 4), 'fuera_de_anticipacion_invitado|24',
  'invitado: a 48 h (dentro de los días del socio) rechazado');
select pg_temp.espera(
  (select count(*)::text from tenis_reservas where inicio > tenis_ahora() + interval '24 hours'), '0',
  'invitado: el rechazo no deja ningún hold');
-- El plazo del comprobante sigue: muy cerca, plazo_invitado.
select pg_temp.espera(pg_temp.invitado(4, '2026-11-20 12:00', 5), 'plazo_invitado',
  'invitado: muy cerca sigue siendo plazo_invitado');

-- ═════════════════════════════════════════════════════════════════════════════
-- Socios y gestión: sin cambios
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.como('p2');
select pg_temp.espera(pg_temp.err($$select tenis_reservar(pg_temp.ca(5), pg_temp.t('2026-11-22 10:00'), 'singles', pg_temp.j(4))$$),
  'ok', 'socio: a 48 h reserva igual');
select pg_temp.espera(pg_temp.err($$select tenis_reservar(pg_temp.ca(5), pg_temp.t('2026-11-23 09:00'), 'singles', pg_temp.j(4))$$),
  'anticipacion', 'socio: sigue el límite de 2 días');

select pg_temp.como('gestor');
select pg_temp.espera(pg_temp.err($$select tenis_reservar_staff(pg_temp.ca(6), pg_temp.t('2026-11-22 12:00'), 'singles',
  '[{"invitado": {"dni": "31444001", "nombre": "Amiga", "apellido": "Tel"}}]',
  '{"invitado": {"dni": "30444001", "nombre": "No", "apellido": "Socio"}}', 'telefonica')$$),
  'ok', 'gestión: telefónica de un no socio a 50 h reserva igual');

-- ═════════════════════════════════════════════════════════════════════════════
-- Cambiar las horas cambia la ventana
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.como('gestor');
select tenis_config_guardar('{"anticipacion_invitado_horas": 48}');
select pg_temp.espera(pg_temp.invitado(7, '2026-11-21 11:00', 6), 'ok', 'invitado: con 48 h, a 25 h reserva');
select pg_temp.espera(pg_temp.invitado(8, '2026-11-22 11:00', 7), 'fuera_de_anticipacion_invitado|48',
  'invitado: con 48 h, a 49 h rechazado');
select pg_temp.como('gestor');
select tenis_config_guardar('{"anticipacion_invitado_horas": 12}');
select pg_temp.espera(pg_temp.invitado(8, '2026-11-20 21:00', 8), 'ok', 'invitado: con 12 h, a 11 h reserva');
select pg_temp.espera(pg_temp.invitado(8, '2026-11-21 08:00', 9), 'fuera_de_anticipacion_invitado|12',
  'invitado: con 12 h, a 22 h rechazado');

rollback;
