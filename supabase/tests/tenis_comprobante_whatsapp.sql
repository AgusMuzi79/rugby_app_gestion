-- Pruebas de la migración 20261208000000_tenis_comprobante_whatsapp: el WhatsApp del club para
-- comprobantes en la config (validado y editable sólo por la gestora), la confirmación de un
-- comprobante que llegó por WhatsApp (sólo gestora y admin; mismo cambio que aprobar uno subido)
-- y la lista de reservas de invitados que esperan el comprobante sin uno subido.
--
-- SQL plano para correr en un Postgres DESCARTABLE (nunca contra producción):
--   docker run --rm -d --name tenis-pg -e POSTGRES_PASSWORD=x postgres:17
--   docker exec tenis-pg pg_isready -U postgres   (repetir hasta "accepting connections")
--   docker cp supabase tenis-pg:/work
--   docker exec tenis-pg psql -U postgres -v ON_ERROR_STOP=1 -f /work/tests/tenis_comprobante_whatsapp.sql
--   docker rm -f tenis-pg
--
-- Mismos stubs y utilidades que tenis_calendario_anual.sql (copiados: cada archivo corre solo,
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
-- 'estado/comprobante_estado/comprobante_via' de una reserva.
create function pg_temp.comp(k text) returns text language sql as $$
  select estado || '/' || coalesce(comprobante_estado, '-') || '/' || coalesce(comprobante_via, '-')
  from tenis_reservas where id = pg_temp.id(k)
$$;
-- Ids (por clave de t_ids) de la lista sin comprobante subido, en orden.
create function pg_temp.sin_subir() returns text language sql as $$
  select coalesce(string_agg(t.k, ',' order by o.n), '')
  from jsonb_array_elements(tenis_comprobantes_sin_subir()) with ordinality o(e, n)
  join t_ids t on t.id = (o.e->>'reserva_id')::uuid
$$;
-- Reserva de invitado: hold y confirmación por mail (queda pendiente_comprobante).
create function pg_temp.invitado(k text, p_cancha int, p_dni text, p_token text) returns void language plpgsql as $$
begin
  perform pg_temp.como('');
  perform pg_temp.guardar(k, tenis_invitado_reservar(pg_temp.ca(p_cancha), pg_temp.t('2026-11-21 16:00'), 'singles',
    jsonb_build_object('dni', p_dni, 'nombre', 'Inv', 'apellido', k, 'email', k || '@example.com'),
    jsonb_build_array(jsonb_build_object('invitado', jsonb_build_object('dni', '31' || right(p_dni, 6), 'nombre', 'Amigo', 'apellido', k))),
    repeat(p_token, 64)));
  perform tenis_invitado_confirmar(repeat(p_token, 64));
end $$;

-- ═════════════════════════════════════════════════════════════════════════════
-- Config: whatsapp_comprobantes
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.espera((select whatsapp_comprobantes from tenis_config where id), null, 'config: sin WhatsApp por defecto');

select pg_temp.como('p1');
select pg_temp.espera(pg_temp.err($$select tenis_config_guardar('{"whatsapp_comprobantes": "5492494123456"}')$$),
  'no_autorizado', 'config: un socio no la guarda');
select pg_temp.como('canchero');
select pg_temp.espera(pg_temp.err($$select tenis_config_guardar('{"whatsapp_comprobantes": "5492494123456"}')$$),
  'no_autorizado', 'config: el canchero no la guarda');

select pg_temp.como('gestor');
select pg_temp.espera(tenis_config_guardar('{"whatsapp_comprobantes": "+54 9 2494 12-3456"}')->>'whatsapp_comprobantes',
  '5492494123456', 'config: se guarda normalizado (sin +, espacios ni guiones)');
select pg_temp.espera(tenis_config_json()->>'whatsapp_comprobantes', '5492494123456',
  'config: va en tenis_config_json (grilla y config pública)');
select pg_temp.espera(tenis_config_guardar('{"hold_min": 15}')->>'whatsapp_comprobantes', '5492494123456',
  'config: sin la clave (app anterior) se conserva');
select pg_temp.espera(pg_temp.err($$select tenis_config_guardar('{"whatsapp_comprobantes": "2494123"}')$$),
  'config_invalida', 'config: menos de 8 dígitos rechazado');
select pg_temp.espera(pg_temp.err($$select tenis_config_guardar('{"whatsapp_comprobantes": "1234567890123456"}')$$),
  'config_invalida', 'config: más de 15 dígitos rechazado');
select pg_temp.espera(pg_temp.err($$select tenis_config_guardar('{"whatsapp_comprobantes": "54 9 abc"}')$$),
  'config_invalida', 'config: letras rechazadas');
select pg_temp.espera((select whatsapp_comprobantes from tenis_config where id), '5492494123456',
  'config: un valor inválido no pisa el guardado');
select pg_temp.espera(tenis_config_guardar('{"whatsapp_comprobantes": "  "}')->>'whatsapp_comprobantes', null,
  'config: vacío lo borra');
select tenis_config_guardar('{"whatsapp_comprobantes": "5492494123456"}');
select pg_temp.espera(tenis_config_guardar('{"whatsapp_comprobantes": null}')->>'whatsapp_comprobantes', null,
  'config: null lo borra');
select pg_temp.como('admin');
select pg_temp.espera(tenis_config_guardar('{"whatsapp_comprobantes": "5492494123456"}')->>'whatsapp_comprobantes',
  '5492494123456', 'config: admin también la guarda');

-- ═════════════════════════════════════════════════════════════════════════════
-- Confirmar un comprobante que llegó por WhatsApp
-- ═════════════════════════════════════════════════════════════════════════════

select pg_temp.invitado('w1', 6, '30222001', 'a');
select pg_temp.invitado('w2', 7, '30222002', 'b');
select pg_temp.espera(pg_temp.comp('w1'), 'pendiente_comprobante/-/-', 'w1 confirmada por mail, sin comprobante');

-- w2 sube el comprobante en la web: no está en la lista y no se confirma por WhatsApp.
select tenis_invitado_comprobante(pg_temp.id('w2'), repeat('b', 64), pg_temp.id('w2') || '/c.jpg');

select pg_temp.como('gestor');
select pg_temp.espera(pg_temp.sin_subir(), 'w1', 'lista: sólo la que no subió nada');
select pg_temp.espera((select e->'titular'->>'email' from jsonb_array_elements(tenis_comprobantes_sin_subir()) e),
  'w1@example.com', 'lista: trae el titular invitado');
select pg_temp.espera(pg_temp.err(format($$select tenis_comprobante_whatsapp(%L)$$, pg_temp.id('w2'))),
  'estado_invalido', 'whatsapp: con uno subido sin revisar, se revisa el archivo');

-- Sólo la gestora (y admin).
select pg_temp.como('canchero');
select pg_temp.espera(pg_temp.err($$select tenis_comprobantes_sin_subir()$$), 'no_autorizado', 'lista: canchero no');
select pg_temp.espera(pg_temp.err(format($$select tenis_comprobante_whatsapp(%L)$$, pg_temp.id('w1'))),
  'no_autorizado', 'whatsapp: canchero no');
select pg_temp.como('rugby');
select pg_temp.espera(pg_temp.err(format($$select tenis_comprobante_whatsapp(%L)$$, pg_temp.id('w1'))),
  'no_autorizado', 'whatsapp: subcomisión de otro deporte no');
select pg_temp.como('p1');
select pg_temp.espera(pg_temp.err(format($$select tenis_comprobante_whatsapp(%L)$$, pg_temp.id('w1'))),
  'no_autorizado', 'whatsapp: socio no');
select pg_temp.espera(pg_temp.comp('w1'), 'pendiente_comprobante/-/-', 'w1 sigue igual tras los rechazos');

select pg_temp.como('gestor');
select pg_temp.espera(pg_temp.err($$select tenis_comprobante_whatsapp(gen_random_uuid())$$),
  'reserva_inexistente', 'whatsapp: reserva inexistente');
select pg_temp.espera((tenis_comprobante_whatsapp(pg_temp.id('w1')))#>>'{titular,email}', 'w1@example.com',
  'whatsapp: devuelve el aviso con el mail del invitado (mismo que aprobar)');
select pg_temp.espera(pg_temp.comp('w1'), 'confirmada/aprobado/whatsapp', 'whatsapp: confirmada, aprobada y marcada');
select pg_temp.espera(
  (select bool_and(cobrado)::text from tenis_reserva_jugadores where reserva_id = pg_temp.id('w1')), 'true',
  'whatsapp: todos los cargos cobrados');
select pg_temp.espera(
  (select accion || '/' || (snapshot->>'comprobante_via') from tenis_reservas_historial
    where reserva_id = pg_temp.id('w1') order by version desc limit 1),
  'estado/whatsapp', 'whatsapp: queda en el historial');
select pg_temp.espera(pg_temp.err(format($$select tenis_comprobante_whatsapp(%L)$$, pg_temp.id('w1'))),
  'estado_invalido', 'whatsapp: una ya aprobada no se vuelve a confirmar');
select pg_temp.espera(pg_temp.sin_subir(), '', 'lista: vacía');

-- El cron no la cancela pasado el plazo del comprobante.
select pg_temp.ahora('2026-11-21 13:30');
select tenis_procesar();
select pg_temp.espera(pg_temp.estado('w1'), 'confirmada', 'cron: aprobada por WhatsApp no vence');
select pg_temp.ahora('2026-11-20 10:00');

-- Comprobante subido y rechazado: vuelve a la lista y se puede confirmar por WhatsApp.
select pg_temp.espera((tenis_comprobante_resolver(pg_temp.id('w2'), false, 'No se lee'))->>'comprobante_estado',
  'rechazado', 'w2 rechazado');
select pg_temp.espera(pg_temp.sin_subir(), 'w2', 'lista: la rechazada vuelve');
select pg_temp.espera(
  (select e->>'comprobante_motivo' from jsonb_array_elements(tenis_comprobantes_sin_subir()) e), 'No se lee',
  'lista: con el motivo del rechazo');
select pg_temp.como('admin');
select tenis_comprobante_whatsapp(pg_temp.id('w2'));
select pg_temp.espera(pg_temp.comp('w2'), 'confirmada/aprobado/whatsapp', 'whatsapp: admin confirma la rechazada');

-- Una reserva que no es de invitado no pasa por acá.
insert into tenis_reservas (cancha_id, inicio, fin, modalidad, origen, titular_socio_id, estado)
values (pg_temp.ca(5), pg_temp.t('2026-11-21 18:00'), pg_temp.t('2026-11-21 19:00'), 'singles', 'telefonica',
        pg_temp.so(2), 'pendiente_comprobante')
returning pg_temp.guardar('tel', jsonb_build_object('reserva_id', id));
select pg_temp.como('gestor');
select pg_temp.espera(pg_temp.err(format($$select tenis_comprobante_whatsapp(%L)$$, pg_temp.id('tel'))),
  'estado_invalido', 'whatsapp: sólo reservas de invitados');
select pg_temp.espera(pg_temp.sin_subir(), '', 'lista: no muestra reservas que no son de invitados');

-- Una vencida o cancelada tampoco.
select pg_temp.invitado('w3', 4, '30222003', 'c');
select pg_temp.ahora('2026-11-21 13:30');
select tenis_procesar();
select pg_temp.ahora('2026-11-20 10:00');
select pg_temp.espera(pg_temp.estado('w3'), 'cancelada', 'w3 cancelada por el cron (sin comprobante)');
select pg_temp.como('gestor');
select pg_temp.espera(pg_temp.err(format($$select tenis_comprobante_whatsapp(%L)$$, pg_temp.id('w3'))),
  'estado_invalido', 'whatsapp: una cancelada no se confirma');

-- ─── Permisos ─────────────────────────────────────────────────────────────────

select pg_temp.espera(has_function_privilege('anon', 'tenis_comprobante_whatsapp(uuid)', 'execute')::text, 'false',
  'anon no ejecuta tenis_comprobante_whatsapp');
select pg_temp.espera(has_function_privilege('anon', 'tenis_comprobantes_sin_subir()', 'execute')::text, 'false',
  'anon no ejecuta tenis_comprobantes_sin_subir');
select pg_temp.espera(has_function_privilege('authenticated', 'tenis_comprobante_whatsapp(uuid)', 'execute')::text, 'true',
  'authenticated ejecuta tenis_comprobante_whatsapp (la base decide quién)');

rollback;
