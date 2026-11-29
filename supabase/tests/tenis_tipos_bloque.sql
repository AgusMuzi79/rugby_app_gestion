-- Pruebas de la migración 20261205000000_tenis_tipos_bloque: la gestora crea, edita, desactiva y
-- borra sus propios tipos de bloque (nombre + color de una paleta cerrada). Los 5 tipos de
-- siempre quedan como tipos de sistema. Un bloque (fijo o puntual) acepta cualquier tipo
-- activo; la grilla y la disponibilidad mandan config.tipos_bloque para pintarlos.
--
-- SQL plano para correr en un Postgres DESCARTABLE (nunca contra producción):
--   docker run --rm -d --name tenis-pg -e POSTGRES_PASSWORD=x postgres:17
--   docker exec tenis-pg pg_isready -U postgres   (repetir hasta "accepting connections")
--   docker cp supabase tenis-pg:/work
--   docker exec tenis-pg psql -U postgres -v ON_ERROR_STOP=1 -f /work/tests/tenis_tipos_bloque.sql
--   docker rm -f tenis-pg
--
-- Mismos stubs y utilidades que tenis_editar_bloques.sql (copiados: cada archivo corre solo,
-- dentro de una transacción que termina en ROLLBACK). Carga toda la cadena de tenis.
-- "Ahora": viernes 2026-11-20 10:00 hora argentina.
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

-- Un bloque de antes de la migración (tipo de sistema): tiene que seguir valiendo.
insert into tenis_bloques (cancha_id, tipo, titulo, fecha, hora_desde, hora_hasta)
select id, 'torneo', 'Torneo viejo', '2026-11-23', '08:00', '09:00' from tenis_canchas where nombre = '08';

\ir ../migrations/20261205000000_tenis_tipos_bloque.sql
-- Re-ejecutable.
\ir ../migrations/20261205000000_tenis_tipos_bloque.sql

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

create temp table t_bloques (k text primary key, id uuid);
create function pg_temp.bloque(k text) returns uuid language sql as $$ select id from t_bloques where t_bloques.k = $1 $$;
-- Bloque como texto: 'cancha fecha HH:MM-HH:MM tipo titulo' ('*' = todas las canchas).
create function pg_temp.desc_bloque(k text) returns text language sql as $$
  select coalesce(c.nombre, '*') || ' ' || b.fecha || ' ' || to_char(b.hora_desde, 'HH24:MI') || '-'
         || to_char(b.hora_hasta, 'HH24:MI') || ' ' || b.tipo || ' ' || b.titulo
  from tenis_bloques b left join tenis_canchas c on c.id = b.cancha_id where b.id = pg_temp.bloque(k)
$$;

-- Tipos como texto: 'clave:nombre:color:sistema:activo', en orden.
create function pg_temp.tipos(p jsonb) returns text language sql as $$
  select string_agg((t->>'clave') || ':' || (t->>'nombre') || ':' || (t->>'color') || ':'
                    || (t->>'sistema') || ':' || (t->>'activo'), ',' order by ord)
  from jsonb_array_elements(p) with ordinality as x(t, ord)
$$;
create function pg_temp.tipo(p_clave text) returns text language sql as $$
  select nombre || ':' || color || ':' || activo from tenis_tipos_bloque where clave = p_clave
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- Semilla, constraint y permisos
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.espera(pg_temp.tipos(tenis_tipos_bloque_json()),
  'torneo:Torneo:coral:true:true,clase:Clase / Escuelita:verde:true:true,entrenamiento:Entrenamiento:arena:true:true,'
  || 'no_disponible:No disponible:perla:true:true,en_suspenso:En suspenso:hielo:true:true',
  'semilla: los 5 tipos de siempre como sistema, con su nombre y color');

select pg_temp.espera(
  (select count(*)::text from pg_constraint where conrelid = 'tenis_bloques'::regclass and conname = 'tenis_bloques_tipo_check')
  || '/' || (select confrelid::regclass::text from pg_constraint
              where conrelid = 'tenis_bloques'::regclass and conname = 'tenis_bloques_tipo_fkey'),
  '0/tenis_tipos_bloque', 'tenis_bloques.tipo: sin check fijo, FK a tenis_tipos_bloque');

select pg_temp.espera((select count(*)::text from tenis_bloques where titulo = 'Torneo viejo'), '1',
  'los bloques de antes siguen');

select pg_temp.espera(
  has_function_privilege('anon', 'tenis_tipos_bloque_listar()', 'execute')::text
  || '/' || has_function_privilege('authenticated', 'tenis_tipos_bloque_listar()', 'execute')::text
  || '/' || has_function_privilege('anon', 'tenis_tipo_bloque_guardar(jsonb)', 'execute')::text
  || '/' || has_function_privilege('authenticated', 'tenis_tipo_bloque_guardar(jsonb)', 'execute')::text
  || '/' || has_function_privilege('anon', 'tenis_tipo_bloque_borrar(text)', 'execute')::text
  || '/' || has_function_privilege('authenticated', 'tenis_tipo_bloque_borrar(text)', 'execute')::text
  || '/' || has_function_privilege('authenticated', 'tenis_tipos_bloque_json(boolean)', 'execute')::text
  || '/' || has_function_privilege('authenticated', 'tenis_slug(text)', 'execute')::text
  || '/' || has_table_privilege('authenticated', 'tenis_tipos_bloque', 'select')::text,
  'false/true/false/true/false/true/false/false/false',
  'RPC para authenticated (validan el rol adentro); helpers y tabla cerrados');

select pg_temp.espera(tenis_slug(' Academia  Juan Pérez! ') || '/' || tenis_slug('Ñandú 2º') || '/' || tenis_slug('¡¡!!')
  || '/' || length(tenis_slug(repeat('ab ', 30))),
  'academia_juan_perez/nandu_2/' || '/40', 'slug: minúsculas, sin tildes ni símbolos, hasta 40');

-- ═════════════════════════════════════════════════════════════════════════════
-- Crear, editar, desactivar
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.como('gestor');
select pg_temp.espera(tenis_tipo_bloque_guardar('{"nombre": "  Escuelita  infantil ", "color": "rosa"}'),
  'escuelita_infantil', 'la gestora crea un tipo: la clave es el slug del nombre');
select pg_temp.espera(pg_temp.tipo('escuelita_infantil') || ':' || (select sistema || ':' || (orden > 5) || ':' || (creado_por is not null)
  from tenis_tipos_bloque where clave = 'escuelita_infantil'),
  'Escuelita infantil:rosa:true:false:true:true', 'el tipo nuevo: nombre recortado, no es de sistema, va al final');
select pg_temp.espera(tenis_tipo_bloque_guardar('{"nombre": "Academia Juan", "color": "violeta"}'), 'academia_juan',
  'un segundo tipo');

select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_guardar('{"nombre": "ESCUELITA INFANTIL", "color": "azul"}')$$),
  'tipo_duplicado', 'mismo nombre (otra capitalización) → tipo_duplicado');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_guardar('{"nombre": "Torneo", "color": "azul"}')$$),
  'tipo_duplicado', 'el nombre de un tipo de sistema → tipo_duplicado');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_guardar('{"nombre": "Reserva web", "color": "azul"}')$$),
  'tipo_invalido', 'una clave de tipo de reserva (reserva_web) → tipo_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_guardar('{"nombre": "Extensión", "color": "azul"}')$$),
  'tipo_invalido', 'una clave de tipo de reserva (extension) → tipo_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_guardar('{"nombre": "Otro", "color": "fucsia"}')$$),
  'tipo_invalido', 'color fuera de la paleta → tipo_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_guardar('{"nombre": "Otro"}')$$),
  'tipo_invalido', 'sin color → tipo_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_guardar('{"nombre": "   ", "color": "azul"}')$$),
  'tipo_invalido', 'sin nombre → tipo_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_guardar('{"nombre": "!!!", "color": "azul"}')$$),
  'tipo_invalido', 'nombre sin letras ni números → tipo_invalido');
select pg_temp.espera(pg_temp.err(format($f$select tenis_tipo_bloque_guardar('{"nombre": "%s", "color": "azul"}')$f$, repeat('x', 41))),
  'tipo_invalido', 'nombre de más de 40 → tipo_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_guardar('[]')$$), 'parametros', 'p no objeto → parametros');

select pg_temp.espera(tenis_tipo_bloque_guardar('{"clave": "academia_juan", "nombre": "Academia J. Gómez", "color": "azul"}'),
  'academia_juan', 'editar: la clave no cambia');
select pg_temp.espera(pg_temp.tipo('academia_juan'), 'Academia J. Gómez:azul:true', 'editar: nombre y color nuevos');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_guardar('{"clave": "academia_juan", "nombre": "Escuelita infantil", "color": "azul"}')$$),
  'tipo_duplicado', 'editar con el nombre de otro tipo → tipo_duplicado');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_guardar('{"clave": "torneo", "nombre": "Torneos", "color": "azul"}')$$),
  'tipo_sistema', 'un tipo de sistema no se edita');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_guardar('{"clave": "torneo", "nombre": "Torneo", "color": "coral", "activo": false}')$$),
  'tipo_sistema', 'un tipo de sistema no se desactiva');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_guardar('{"clave": "nada", "nombre": "Nada", "color": "azul"}')$$),
  'tipo_inexistente', 'editar uno que no existe → tipo_inexistente');

-- Sin permiso.
select pg_temp.como('p2');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_guardar('{"nombre": "Pirata", "color": "azul"}')$$),
  'no_autorizado', 'un socio no crea tipos');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_borrar('academia_juan')$$),
  'no_autorizado', 'un socio no borra tipos');
select pg_temp.como('rugby');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_guardar('{"nombre": "Pirata", "color": "azul"}')$$),
  'no_autorizado', 'subcomisión de otro deporte no crea tipos');
select pg_temp.como('canchero');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_guardar('{"clave": "academia_juan", "nombre": "X", "color": "azul"}')$$),
  'no_autorizado', 'el canchero no edita tipos');
select pg_temp.como('');
select pg_temp.espera(pg_temp.err($$select tenis_tipos_bloque_listar()$$), 'no_autorizado', 'sin sesión no lista');
select pg_temp.espera(pg_temp.tipo('academia_juan'), 'Academia J. Gómez:azul:true', 'los rechazos no tocaron el tipo');

-- Desactivar: la gestora lo sigue viendo; el resto no.
select pg_temp.como('gestor');
select tenis_tipo_bloque_guardar('{"clave": "academia_juan", "nombre": "Academia J. Gómez", "color": "azul", "activo": false}');
select pg_temp.espera(pg_temp.tipo('academia_juan'), 'Academia J. Gómez:azul:false', 'la gestora desactiva un tipo');
select pg_temp.espera((select count(*)::text from jsonb_array_elements(tenis_tipos_bloque_listar())), '7',
  'la gestora lista los 7 (también el inactivo)');
select pg_temp.como('p2');
select pg_temp.espera(
  (select string_agg(t->>'clave', ',') from jsonb_array_elements(tenis_tipos_bloque_listar()) t where (t->>'sistema')::boolean = false),
  'escuelita_infantil', 'un socio lista sólo los activos');
select pg_temp.como('admin');
select tenis_tipo_bloque_guardar('{"clave": "academia_juan", "nombre": "Academia J. Gómez", "color": "azul", "activo": true}');
select pg_temp.espera(pg_temp.tipo('academia_juan'), 'Academia J. Gómez:azul:true', 'admin también gestiona tipos (reactiva)');

-- ═════════════════════════════════════════════════════════════════════════════
-- Bloques con tipos de la gestora
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.como('gestor');
insert into t_bloques values ('fijo', tenis_bloque_guardar(jsonb_build_object(
  'cancha_id', pg_temp.ca(3), 'tipo', 'escuelita_infantil', 'titulo', 'Escuelita', 'dia_semana', 6,
  'hora_desde', '09:00', 'hora_hasta', '10:00')));
select pg_temp.espera((select tipo from tenis_bloques where id = pg_temp.bloque('fijo')), 'escuelita_infantil',
  'bloque fijo con un tipo de la gestora');
insert into t_bloques select 'puntual', (r->>'bloque_id')::uuid
  from tenis_bloqueo_puntual(pg_temp.ca(1), pg_temp.t('2026-11-21 15:00'), pg_temp.t('2026-11-21 16:00'),
                             'academia_juan', 'Clínica') r;
select pg_temp.espera(pg_temp.desc_bloque('puntual'), '01 2026-11-21 15:00-16:00 academia_juan Clínica',
  'bloqueo puntual con un tipo de la gestora');
select pg_temp.espera(
  (select r->>'bloque_id' from tenis_bloqueo_puntual_editar(pg_temp.bloque('puntual'), pg_temp.ca(1),
     pg_temp.t('2026-11-21 15:00'), pg_temp.t('2026-11-21 16:30'), 'escuelita_infantil', 'Clínica') r),
  pg_temp.bloque('puntual')::text, 'editar un bloque puntual a otro tipo de la gestora');
select pg_temp.espera(pg_temp.desc_bloque('puntual'), '01 2026-11-21 15:00-16:30 escuelita_infantil Clínica',
  'el bloque editado quedó con el tipo nuevo');

-- Tipo inexistente o inactivo.
select pg_temp.espera(pg_temp.err($$select tenis_bloque_guardar(jsonb_build_object(
  'cancha_id', pg_temp.ca(3), 'tipo', 'inventado', 'titulo', 'X', 'dia_semana', 6, 'hora_desde', '11:00', 'hora_hasta', '12:00'))$$),
  'tipo_bloque_invalido', 'bloque fijo con un tipo que no existe → tipo_bloque_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_bloqueo_puntual(pg_temp.ca(2), pg_temp.t('2026-11-21 15:00'),
  pg_temp.t('2026-11-21 16:00'), 'inventado', 'X')$$),
  'tipo_bloque_invalido', 'bloqueo puntual con un tipo que no existe → tipo_bloque_invalido');
select pg_temp.espera(pg_temp.err($$select tenis_bloque_guardar(jsonb_build_object(
  'cancha_id', pg_temp.ca(3), 'tipo', null, 'titulo', 'X', 'dia_semana', 6, 'hora_desde', '11:00', 'hora_hasta', '12:00'))$$),
  'bloque_invalido', 'sin tipo sigue siendo bloque_invalido');

select tenis_tipo_bloque_guardar('{"clave": "academia_juan", "nombre": "Academia J. Gómez", "color": "azul", "activo": false}');
select pg_temp.espera(pg_temp.err($$select tenis_bloqueo_puntual(pg_temp.ca(2), pg_temp.t('2026-11-21 15:00'),
  pg_temp.t('2026-11-21 16:00'), 'academia_juan', 'X')$$),
  'tipo_bloque_invalido', 'bloqueo puntual con un tipo inactivo → tipo_bloque_invalido');
select pg_temp.espera(pg_temp.err(format($f$select tenis_bloque_guardar(jsonb_build_object(
  'id', %L, 'cancha_id', pg_temp.ca(3), 'tipo', 'academia_juan', 'titulo', 'Escuelita', 'dia_semana', 6,
  'hora_desde', '09:00', 'hora_hasta', '10:00'))$f$, pg_temp.bloque('fijo'))),
  'tipo_bloque_invalido', 'pasar un bloque fijo a un tipo inactivo → tipo_bloque_invalido');
select pg_temp.espera(pg_temp.err(format($f$select tenis_bloqueo_puntual_editar(%L, pg_temp.ca(1),
  pg_temp.t('2026-11-21 15:00'), pg_temp.t('2026-11-21 16:00'), 'academia_juan', 'X')$f$, pg_temp.bloque('puntual'))),
  'tipo_bloque_invalido', 'pasar un bloque puntual a un tipo inactivo → tipo_bloque_invalido');
select pg_temp.espera(pg_temp.desc_bloque('puntual'), '01 2026-11-21 15:00-16:30 escuelita_infantil Clínica',
  'los rechazos no tocaron el bloque');

-- Un bloque cuyo tipo se desactiva después se sigue editando sin cambiar el tipo, y se sigue viendo.
select tenis_tipo_bloque_guardar('{"clave": "escuelita_infantil", "nombre": "Escuelita infantil", "color": "rosa", "activo": false}');
select pg_temp.espera(pg_temp.err(format($f$select tenis_bloque_guardar(jsonb_build_object(
  'id', %L, 'cancha_id', pg_temp.ca(3), 'tipo', 'escuelita_infantil', 'titulo', 'Escuelita sábado', 'dia_semana', 6,
  'hora_desde', '09:00', 'hora_hasta', '10:30'))$f$, pg_temp.bloque('fijo'))),
  'ok', 'un bloque con tipo desactivado se edita sin cambiar el tipo');
select pg_temp.espera(
  (select count(*)::text from jsonb_array_elements(tenis_grilla('2026-11-21')->'items') i
    where i->>'tipo' = 'escuelita_infantil'),
  '2', 'los bloques con tipo desactivado se siguen viendo en la grilla');
select tenis_tipo_bloque_guardar('{"clave": "escuelita_infantil", "nombre": "Escuelita infantil", "color": "rosa", "activo": true}');

-- ═════════════════════════════════════════════════════════════════════════════
-- Payload: config.tipos_bloque en la grilla y en la disponibilidad
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.espera(
  (select string_agg(t->>'clave' || ':' || (t->>'color') || ':' || (t->>'activo'), ',' order by t->>'clave')
     from jsonb_array_elements(tenis_grilla('2026-11-21')->'config'->'tipos_bloque') t where not (t->>'sistema')::boolean),
  'academia_juan:azul:false,escuelita_infantil:rosa:true',
  'grilla del gestor: config.tipos_bloque con los tipos de la gestora (también inactivos)');
select pg_temp.espera(
  (select (i->>'tipo') || ':' || (i->>'titulo') from jsonb_array_elements(tenis_grilla('2026-11-21')->'items') i
    where i->>'bloque_id' = pg_temp.bloque('puntual')::text),
  'escuelita_infantil:Clínica', 'grilla: el ítem del bloque trae su tipo');
select pg_temp.como('p2');
select pg_temp.espera(
  (select jsonb_array_length(d->'config'->'tipos_bloque') || '/'
          || (select count(*) from jsonb_array_elements(d->'items') i where i->>'tipo' = 'escuelita_infantil')
     from tenis_disponibilidad('2026-11-21') d),
  '7/2', 'disponibilidad del socio: config.tipos_bloque y los bloques con el tipo de la gestora');

-- ═════════════════════════════════════════════════════════════════════════════
-- Borrar
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.como('gestor');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_borrar('escuelita_infantil')$$), 'tipo_en_uso',
  'un tipo con bloques no se borra (tipo_en_uso)');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_borrar('torneo')$$), 'tipo_sistema',
  'un tipo de sistema no se borra');
select pg_temp.espera(pg_temp.err($$select tenis_tipo_bloque_borrar('nada')$$), 'tipo_inexistente',
  'borrar uno que no existe → tipo_inexistente');
select pg_temp.espera(tenis_tipo_bloque_borrar('academia_juan')::text || '/' || coalesce(pg_temp.tipo('academia_juan'), 'borrado'),
  'true/borrado', 'un tipo sin bloques se borra');
select tenis_bloque_borrar(pg_temp.bloque('fijo'));
select tenis_bloque_borrar(pg_temp.bloque('puntual'));
select pg_temp.espera(tenis_tipo_bloque_borrar('escuelita_infantil')::text, 'true', 'sin bloques ya se puede borrar');
select pg_temp.espera((select count(*)::text from tenis_tipos_bloque), '5', 'quedan los 5 de sistema');

rollback;
