-- Pruebas de la migración 20261213000000_tenis_sanciones_desde: las reservas de tenis arrancan
-- en enero de 2027 y en enero y febrero un no-show (el turno terminó sin check-in) no cobra ni
-- suma infracción: sólo se avisa. Desde tenis_config.sanciones_desde (2027-03-01 por defecto,
-- fecha local del turno) vuelven las reglas de siempre: el titular paga por todos y suma una
-- infracción (la primera queda como advertencia).
--
-- SQL plano para correr en un Postgres DESCARTABLE (nunca contra producción):
--   docker run --rm -d --name tenis-pg -e POSTGRES_PASSWORD=x postgres:17
--   docker exec tenis-pg pg_isready -U postgres   (repetir hasta "accepting connections")
--   docker cp supabase tenis-pg:/work
--   docker exec tenis-pg psql -U postgres -v ON_ERROR_STOP=1 -f /work/tests/tenis_sanciones_desde.sql
--   docker rm -f tenis-pg
--
-- Mismos stubs y utilidades que tenis_bloques_excepciones.sql (copiados: cada archivo corre
-- solo, dentro de una transacción que termina en ROLLBACK). Carga toda la cadena de migraciones
-- de tenis. Las reservas se cargan directo en la tabla (confirmadas) y el cron corre con
-- "ahora" después del turno.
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
\ir ../migrations/20261211000000_tenis_anticipacion_invitado.sql
\ir ../migrations/20261212000000_tenis_bloques_excepciones.sql
\ir ../migrations/20261213000000_tenis_sanciones_desde.sql

-- ─── Utilidades de prueba ─────────────────────────────────────────────────────

create or replace function tenis_ahora() returns timestamptz language sql stable as $$
  select coalesce(nullif(current_setting('test.ahora', true), ''), '2026-11-20 10:00:00-03')::timestamptz
$$;

create function pg_temp.ahora(p text) returns void language sql as $$
  select set_config('test.ahora', p || '-03', false)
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

-- Reserva confirmada de singles cargada directo: titular S2 (9000) y S4 (9000), sin check-in.
create temp table t_res (k text primary key, id uuid);
create function pg_temp.reserva(p_k text, p_cancha int, p_inicio text) returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into tenis_reservas (cancha_id, inicio, fin, modalidad, origen, titular_socio_id, estado)
  values (pg_temp.ca(p_cancha), pg_temp.t(p_inicio), pg_temp.t(p_inicio) + interval '1 hour', 'singles', 'socio',
          pg_temp.so(2), 'confirmada')
  returning id into v;
  insert into tenis_reserva_jugadores (reserva_id, socio_id, es_titular, cargo, motivo_cargo)
  values (v, pg_temp.so(2), true, 9000, 'socio'), (v, pg_temp.so(4), false, 9000, 'socio');
  insert into t_res values (p_k, v);
  return v;
end $$;
create function pg_temp.id(k text) returns uuid language sql as $$ select id from t_res where t_res.k = $1 $$;
-- estado / cargo titular / motivo titular / cargo_no_show titular / cargo S4 / motivo S4
create function pg_temp.foto(k text) returns text language sql as $$
  select r.estado || '/' || t.cargo || '/' || t.motivo_cargo || '/' || t.cargo_no_show || '/' || o.cargo || '/' || o.motivo_cargo
  from tenis_reservas r
  join tenis_reserva_jugadores t on t.reserva_id = r.id and t.es_titular
  join tenis_reserva_jugadores o on o.reserva_id = r.id and not o.es_titular
  where r.id = pg_temp.id(k)
$$;
create function pg_temp.infracciones() returns text language sql as $$
  select count(*)::text || '/' || count(*) filter (where perdonada)::text
  from tenis_infracciones where socio_id = pg_temp.so(2)
$$;
-- Corre el cron "ahora" y guarda el aviso de no-show de la reserva k.
create temp table t_aviso (k text primary key, v jsonb);
create function pg_temp.procesar(k text, p_ahora text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform pg_temp.ahora(p_ahora);
  perform pg_temp.como('');
  select a into v from jsonb_array_elements(tenis_procesar()->'no_shows') a
  where a->>'reserva_id' = pg_temp.id(k)::text;
  insert into t_aviso values (k, v);
  return v;
end $$;
create function pg_temp.aviso(k text) returns text language sql as $$
  select (v->>'sancion') || '/' || (v->>'cargo_titular') || '/' || coalesce(v->>'infraccion_id', 'null') || '/'
         || (v->>'advertencia') || '/' || (v->>'sanciones_desde')
  from t_aviso where t_aviso.k = $1
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- Config
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.espera(tenis_config_json()->>'sanciones_desde', '2027-03-01', 'config: sanciones desde el 1/3/2027 por defecto');
select pg_temp.espera(pg_temp.err($q$select tenis_config_guardar('{"sanciones_desde": "2027-03-01"}')$q$), 'no_autorizado',
  'config: sin sesión no se guarda');

-- ═════════════════════════════════════════════════════════════════════════════
-- Antes de la fecha: sólo aviso
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.reserva('feb', 1, '2027-02-15 10:00');
select pg_temp.procesar('feb', '2027-02-15 12:00');
select pg_temp.espera(pg_temp.foto('feb'), 'no_show/0/socio/0/0/socio',
  'febrero: queda no_show pero nadie paga (ni el titular ni el otro jugador)');
select pg_temp.espera(pg_temp.infracciones(), '0/0', 'febrero: sin infracción');
select pg_temp.espera(pg_temp.aviso('feb'), 'false/0/null/false/2027-03-01', 'febrero: el cron lo marca como aviso');
select pg_temp.espera((select count(*)::text from tenis_suspensiones where socio_id = pg_temp.so(2)), '0', 'febrero: sin suspensión');

-- 28/2 21:00 hora argentina = 1/3 00:00 UTC: cuenta la fecha local del turno.
select pg_temp.reserva('borde', 2, '2027-02-28 21:00');
select pg_temp.procesar('borde', '2027-02-28 23:00');
select pg_temp.espera(pg_temp.aviso('borde'), 'false/0/null/false/2027-03-01', 'borde: el 28/2 a la noche (local) sigue siendo aviso');
select pg_temp.espera(pg_temp.infracciones(), '0/0', 'borde: sin infracción');

-- ═════════════════════════════════════════════════════════════════════════════
-- Desde la fecha: reglas de siempre
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.reserva('mar1', 1, '2027-03-01 10:00');
select pg_temp.procesar('mar1', '2027-03-01 12:00');
select pg_temp.espera(pg_temp.foto('mar1'), 'no_show/18000/no_show/0/0/no_show',
  '1/3: el titular paga por todos');
select pg_temp.espera(pg_temp.infracciones(), '1/1', '1/3: primera infracción, perdonada');
select pg_temp.espera((select (v->>'sancion') || '/' || (v->>'cargo_titular') || '/' || (v->>'advertencia')
  || '/' || (v->>'infraccion_id' is not null)::text from t_aviso where k = 'mar1'),
  'true/18000/true/true', '1/3: el cron lo marca como sanción con advertencia');

select pg_temp.reserva('mar5', 1, '2027-03-05 10:00');
select pg_temp.procesar('mar5', '2027-03-05 12:00');
select pg_temp.espera(pg_temp.foto('mar5'), 'no_show/18000/no_show/0/0/no_show', '5/3: el titular paga por todos');
select pg_temp.espera(pg_temp.infracciones(), '2/1', '5/3: segunda infracción, no perdonada');
select pg_temp.espera((select (v->>'sancion') || '/' || (v->>'advertencia') from t_aviso where k = 'mar5'),
  'true/false', '5/3: sanción sin advertencia');

-- ═════════════════════════════════════════════════════════════════════════════
-- La gestora mueve la fecha
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.como('gestor');
select pg_temp.espera(tenis_config_guardar('{"sanciones_desde": "2027-04-01"}')->>'sanciones_desde', '2027-04-01',
  'config: la gestora cambia la fecha');
select pg_temp.espera(tenis_config_guardar('{"hold_min": 15}')->>'sanciones_desde', '2027-04-01',
  'config: sin la clave se conserva');
select pg_temp.espera(pg_temp.err($q$select tenis_config_guardar('{"sanciones_desde": "2027-13-01"}')$q$), 'config_invalida',
  'config: una fecha inválida no se guarda');
select pg_temp.espera(pg_temp.err($q$select tenis_config_guardar('{"sanciones_desde": ""}')$q$), 'config_invalida',
  'config: vacía no se guarda');
select pg_temp.espera(tenis_config_json()->>'sanciones_desde', '2027-04-01', 'config: se lee la fecha nueva');

select pg_temp.reserva('mar10', 1, '2027-03-10 10:00');
select pg_temp.procesar('mar10', '2027-03-10 12:00');
select pg_temp.espera(pg_temp.foto('mar10'), 'no_show/0/socio/0/0/socio', '10/3 con corte en abril: nadie paga');
select pg_temp.espera(pg_temp.aviso('mar10'), 'false/0/null/false/2027-04-01', '10/3 con corte en abril: sólo aviso');
select pg_temp.espera(pg_temp.infracciones(), '2/1', '10/3 con corte en abril: sin infracción nueva');

-- Con la fecha hacia atrás, un turno de febrero ya se sanciona.
select pg_temp.como('gestor');
select tenis_config_guardar('{"sanciones_desde": "2027-01-01"}');
select pg_temp.reserva('feb20', 1, '2027-02-20 10:00');
select pg_temp.procesar('feb20', '2027-02-20 12:00');
select pg_temp.espera(pg_temp.foto('feb20'), 'no_show/18000/no_show/0/0/no_show', '20/2 con corte en enero: el titular paga');
select pg_temp.espera(pg_temp.infracciones(), '3/1', '20/2 con corte en enero: suma infracción');

-- Un jugador que ya había pagado no se toca en el aviso.
select pg_temp.como('gestor');
select tenis_config_guardar('{"sanciones_desde": "2027-03-01"}');
select pg_temp.reserva('pagado', 3, '2027-02-21 10:00');
update tenis_reserva_jugadores set cobrado = true, monto_cobrado = 9000
 where reserva_id = pg_temp.id('pagado') and socio_id = pg_temp.so(4);
select pg_temp.procesar('pagado', '2027-02-21 12:00');
select pg_temp.espera(pg_temp.foto('pagado'), 'no_show/0/socio/0/9000/socio', 'aviso: lo ya cobrado queda como estaba');

-- Re-ejecutable.
\ir ../migrations/20261213000000_tenis_sanciones_desde.sql
select pg_temp.espera(tenis_config_json()->>'sanciones_desde', '2027-03-01', 're-ejecutable: conserva la fecha guardada');

rollback;
