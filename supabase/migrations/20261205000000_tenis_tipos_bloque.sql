-- Migration: 20261205000000_tenis_tipos_bloque
--
-- La gestora de tenis crea sus propios tipos de bloque ("Escuelita", "Academia Juan") con un
-- color, desde Canchas › Reglas. Hasta acá los tipos eran fijos (check sobre tenis_bloques.tipo).
--
-- Qué hay acá:
--   · Tabla tenis_tipos_bloque (clave = slug del nombre, nombre, color, sistema, activo, orden).
--     RLS activa y sin policies, como el resto del módulo. Semilla: los 5 tipos de siempre
--     (sistema = true; no se editan, desactivan ni borran).
--   · color = clave de una paleta CERRADA; la app traduce la clave a fondo + texto (tokens de
--     app/constants/theme.ts con contraste AA). Las 5 primeras son las de los tipos de sistema;
--     las otras 10 son las que se ofrecen para los tipos nuevos.
--   · tenis_bloques.tipo deja el check fijo y pasa a FK a tenis_tipos_bloque(clave). Un trigger
--     exige que el tipo esté ACTIVO al crear un bloque o al cambiarle el tipo (un bloque que ya
--     tenía un tipo después desactivado se sigue pudiendo editar sin cambiar el tipo). Así
--     tenis_bloque_guardar, tenis_bloqueo_puntual y tenis_bloqueo_puntual_editar aceptan
--     cualquier tipo activo sin redefinirlas.
--   · Payload: tenis_config_json() suma `tipos_bloque` (todos, activos e inactivos, en orden), así
--     que tenis_grilla y tenis_disponibilidad mandan config.tipos_bloque y la app pinta los
--     bloques (y la leyenda) con el color y el nombre del tipo. Los ítems siguen con `tipo`.
--   · RPC: tenis_tipos_bloque_listar() (cualquier usuario logueado; la gestora ve también los
--     inactivos), tenis_tipo_bloque_guardar(p) → clave y tenis_tipo_bloque_borrar(p_clave) (sólo
--     gestor, es_gestor_tenis()).
--
-- Códigos de error nuevos: tipo_bloque_invalido (el bloque trae un tipo que no existe o está
-- desactivado), tipo_invalido (nombre o color inválidos), tipo_duplicado (ya hay un tipo con
-- ese nombre), tipo_inexistente, tipo_sistema (los tipos fijos no se tocan), tipo_en_uso (hay
-- bloques con ese tipo: desactivalo en vez de borrarlo).
--
-- Deploy: aplicar ANTES de deployar tenis-gestion (que deja de rechazar tipos desconocidos) y
-- antes de la OTA. La app vieja sigue andando: sólo conoce los 5 tipos de sistema.

-- ─── Tabla ────────────────────────────────────────────────────────────────────

create table if not exists tenis_tipos_bloque (
  -- The booking kinds of the grid (reserva_web, reserva_invitado, extension,
  -- reserva_telefonica) can't be block types: the app tells them apart by key.
  clave      text        primary key check (clave ~ '^[a-z0-9_]{1,40}$'
                           and clave not in ('reserva_web', 'reserva_invitado', 'extension', 'reserva_telefonica')),
  nombre     text        not null check (length(btrim(nombre)) between 1 and 40),
  color      text        not null check (color in (
               -- tipos de sistema
               'coral', 'verde', 'arena', 'perla', 'hielo',
               -- tipos de la gestora (keep in sync with PALETA_BLOQUE in app/lib/tenis.ts)
               'azul', 'violeta', 'rosa', 'naranja', 'celeste', 'verde_agua', 'marron', 'gris', 'lila',
               'amarillo')),
  sistema    boolean     not null default false,
  activo     boolean     not null default true,
  orden      int         not null default 0,
  creado_por uuid        references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table tenis_tipos_bloque enable row level security;

insert into tenis_tipos_bloque (clave, nombre, color, sistema, orden) values
  ('torneo',        'Torneo',            'coral', true, 1),
  ('clase',         'Clase / Escuelita', 'verde', true, 2),
  ('entrenamiento', 'Entrenamiento',     'arena', true, 3),
  ('no_disponible', 'No disponible',     'perla', true, 4),
  ('en_suspenso',   'En suspenso',       'hielo', true, 5)
on conflict (clave) do nothing;

-- ─── tenis_bloques.tipo: del check fijo a la tabla ────────────────────────────

alter table tenis_bloques drop constraint if exists tenis_bloques_tipo_check;
alter table tenis_bloques drop constraint if exists tenis_bloques_tipo_fkey;
alter table tenis_bloques
  add constraint tenis_bloques_tipo_fkey foreign key (tipo)
  references tenis_tipos_bloque(clave) on update cascade;

-- El tipo tiene que existir y estar activo al crear el bloque o al cambiarle el tipo.
-- tipo null sigue el camino de siempre (not null → bloque_invalido).
create or replace function tenis_bloques_tg_tipo()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.tipo is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.tipo is not distinct from old.tipo then
    return new;
  end if;
  if not exists (select 1 from tenis_tipos_bloque t where t.clave = new.tipo and t.activo) then
    perform tenis_error('tipo_bloque_invalido');
  end if;
  return new;
end;
$$;

drop trigger if exists tenis_bloques_tipo on tenis_bloques;
create trigger tenis_bloques_tipo
  before insert or update of tipo on tenis_bloques
  for each row execute function tenis_bloques_tg_tipo();

-- ─── Helpers ──────────────────────────────────────────────────────────────────

-- "Academia Juan" → 'academia_juan'. Sin tildes ni símbolos, hasta 40 caracteres.
-- (keep in sync with slugTipoBloque in app/lib/tenis.ts)
create or replace function tenis_slug(p text)
returns text
language sql
immutable
set search_path = public
as $$
  select btrim(left(btrim(regexp_replace(
           translate(lower(coalesce(p, '')), 'áàäâãéèëêíìïîóòöôõúùüûñç', 'aaaaaeeeeiiiiooooouuuunc'),
           '[^a-z0-9]+', '_', 'g'), '_'), 40), '_')
$$;

create or replace function tenis_tipos_bloque_json(p_solo_activos boolean default false)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'clave', t.clave, 'nombre', t.nombre, 'color', t.color,
           'sistema', t.sistema, 'activo', t.activo, 'orden', t.orden)
         order by t.orden, t.nombre), '[]'::jsonb)
  from tenis_tipos_bloque t
  where not p_solo_activos or t.activo
$$;

-- Igual que en 20261128000000 más tipos_bloque (todos: un bloque viejo puede tener un tipo
-- ya desactivado y se pinta igual).
create or replace function tenis_config_json()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select (to_jsonb(c) - 'id' - 'updated_by' - 'updated_at')
         || jsonb_build_object('horarios', tenis_horarios_json(), 'tipos_bloque', tenis_tipos_bloque_json())
  from tenis_config c where c.id
$$;

-- ─── RPC ──────────────────────────────────────────────────────────────────────

-- Cualquier usuario logueado: los tipos activos. La gestora: también los inactivos.
create or replace function tenis_tipos_bloque_listar()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    perform tenis_error('no_autorizado');
  end if;
  return tenis_tipos_bloque_json(not es_gestor_tenis());
end;
$$;

-- p = { clave?, nombre, color, activo? }. Sin clave crea uno (clave = slug del nombre); con
-- clave edita nombre, color y activo de un tipo de la gestora. Devuelve la clave.
create or replace function tenis_tipo_bloque_guardar(p jsonb)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clave  text;
  v_nombre text;
  v_color  text;
  v_slug   text;
  v_activo boolean;
  v_tipo   tenis_tipos_bloque%rowtype;
begin
  if not es_gestor_tenis() then
    perform tenis_error('no_autorizado');
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    perform tenis_error('parametros');
  end if;

  v_clave  := nullif(btrim(coalesce(p->>'clave', '')), '');
  v_nombre := regexp_replace(btrim(coalesce(p->>'nombre', '')), '\s+', ' ', 'g');
  v_color  := p->>'color';
  begin
    v_activo := (p->>'activo')::boolean;
  exception when invalid_text_representation then
    perform tenis_error('parametros');
  end;
  v_slug := tenis_slug(v_nombre);
  if length(v_nombre) not between 1 and 40 or v_slug = '' then
    perform tenis_error('tipo_invalido');
  end if;

  -- Un solo guardado de tipos a la vez: el chequeo de nombre repetido no se pisa.
  perform tenis_lock('tipos_bloque');

  if v_clave is null then
    if exists (select 1 from tenis_tipos_bloque t
                where t.clave = v_slug or tenis_slug(t.nombre) = v_slug) then
      perform tenis_error('tipo_duplicado');
    end if;
    begin
      insert into tenis_tipos_bloque (clave, nombre, color, activo, orden, creado_por)
      values (v_slug, v_nombre, v_color, coalesce(v_activo, true),
              coalesce((select max(t.orden) from tenis_tipos_bloque t), 0) + 1, auth.uid());
    exception
      when unique_violation then perform tenis_error('tipo_duplicado');
      when check_violation or not_null_violation then perform tenis_error('tipo_invalido');
    end;
    return v_slug;
  end if;

  select * into v_tipo from tenis_tipos_bloque t where t.clave = v_clave for update;
  if not found then
    perform tenis_error('tipo_inexistente');
  end if;
  if v_tipo.sistema then
    perform tenis_error('tipo_sistema');
  end if;
  if exists (select 1 from tenis_tipos_bloque t
              where t.clave <> v_clave and (t.clave = v_slug or tenis_slug(t.nombre) = v_slug)) then
    perform tenis_error('tipo_duplicado');
  end if;
  begin
    update tenis_tipos_bloque set
      nombre = v_nombre,
      color  = coalesce(v_color, color),
      activo = coalesce(v_activo, activo)
    where clave = v_clave;
  exception when check_violation then
    perform tenis_error('tipo_invalido');
  end;
  return v_clave;
end;
$$;

-- Sólo tipos de la gestora que ningún bloque use (si no: tipo_en_uso, desactivarlo).
create or replace function tenis_tipo_bloque_borrar(p_clave text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tipo tenis_tipos_bloque%rowtype;
begin
  if not es_gestor_tenis() then
    perform tenis_error('no_autorizado');
  end if;
  select * into v_tipo from tenis_tipos_bloque t where t.clave = p_clave for update;
  if not found then
    perform tenis_error('tipo_inexistente');
  end if;
  if v_tipo.sistema then
    perform tenis_error('tipo_sistema');
  end if;
  if exists (select 1 from tenis_bloques b where b.tipo = p_clave) then
    perform tenis_error('tipo_en_uso');
  end if;
  begin
    delete from tenis_tipos_bloque where clave = p_clave;
  exception when foreign_key_violation then
    perform tenis_error('tipo_en_uso');
  end;
  return true;
end;
$$;

-- ─── Permisos ─────────────────────────────────────────────────────────────────

revoke all on table tenis_tipos_bloque from anon, authenticated;

revoke execute on function tenis_bloques_tg_tipo()                from public, anon, authenticated;
revoke execute on function tenis_slug(text)                       from public, anon, authenticated;
revoke execute on function tenis_tipos_bloque_json(boolean)       from public, anon, authenticated;

revoke execute on function tenis_tipos_bloque_listar()            from public, anon;
revoke execute on function tenis_tipo_bloque_guardar(jsonb)       from public, anon;
revoke execute on function tenis_tipo_bloque_borrar(text)         from public, anon;
grant  execute on function tenis_tipos_bloque_listar()            to authenticated, service_role;
grant  execute on function tenis_tipo_bloque_guardar(jsonb)       to authenticated, service_role;
grant  execute on function tenis_tipo_bloque_borrar(text)         to authenticated, service_role;
