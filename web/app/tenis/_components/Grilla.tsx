'use client'

import { useMemo, useState } from 'react'
import {
  claveCelda, configDelDia, estiloItem, fechaLarga, filasGrilla, horaArgentina, inicioIso, itemsPorCancha,
  leyendaTenis, lineaAhora, posicionItem, reservasPorCancha, textoHorario, textoItem, vecinosDia,
  type Cancha, type HorarioDia, type ItemGrilla, type TenisConfig, type TipoBloque,
} from '@/lib/tenis'

// Day view of the public booking page, like the member view in the app
// (NavegadorDia + GrillaCanchas): every court fits the width (no sideways
// scroll), sticky court header with its bookings, 30-minute rows, rounded
// blocks in their type color and a red line at the current time. Taken slots
// never say who plays: a booking reads "Reservado", a block its title or type.

const HORA_W = '2.75rem'

// ---------- day navigator ----------

export function NavegadorDia({ dias, fecha, hoy, reservas, canchas, horario, tipos, onCambiar }: {
  dias: string[]
  fecha: string
  hoy: string
  reservas: number | null
  canchas: number
  // undefined while loading; null = closed that day.
  horario: HorarioDia | null | undefined
  tipos: TipoBloque[]
  onCambiar: (fecha: string) => void
}) {
  const [colores, setColores] = useState(false)
  const { anterior, siguiente } = vecinosDia(fecha, dias)
  const cerrado = horario === null
  const resumen = cerrado
    ? 'Cerrado'
    : `${reservas === null ? '' : `${reservas} ${reservas === 1 ? 'reserva' : 'reservas'} · `}${canchas} canchas`

  return (
    <div className="flex flex-col gap-3 mb-4">
      <div className="flex items-center gap-3">
        <Flecha lado="izq" label="Día anterior" destino={anterior} onCambiar={onCambiar} />
        <div className="flex-1 min-w-0 text-center">
          <p className="font-playfair text-xl sm:text-2xl text-tinta first-letter:uppercase truncate" aria-live="polite">
            {fechaLarga(fecha)}
          </p>
          <p className="font-lora text-sm text-texto-2 tabular-nums">
            {resumen}
            {horario ? <span className="hidden sm:inline"> · {textoHorario(horario)}</span> : null}
          </p>
        </div>
        <Flecha lado="der" label="Día siguiente" destino={siguiente} onCambiar={onCambiar} />
      </div>
      <div className="flex justify-center gap-2">
        <button
          type="button"
          onClick={() => onCambiar(hoy)}
          disabled={fecha === hoy || !dias.includes(hoy)}
          className="font-lora text-sm text-tinta border border-borde-control rounded-full px-4 min-h-9 hover:border-oro transition-colors disabled:opacity-40 disabled:hover:border-borde-control"
        >
          Hoy
        </button>
        <button
          type="button"
          onClick={() => setColores(v => !v)}
          aria-expanded={colores}
          aria-controls="tenis-leyenda"
          className="font-lora text-sm text-tinta border border-borde-control rounded-full px-4 min-h-9 hover:border-oro transition-colors"
        >
          {colores ? 'Ocultar colores' : 'Ver colores'}
        </button>
      </div>
      {colores && (
        <ul id="tenis-leyenda" className="flex flex-wrap justify-center gap-1.5" aria-label="Colores de la grilla">
          {leyendaTenis(tipos).map(l => (
            <li
              key={l.etiqueta}
              className="font-lora text-xs font-semibold rounded px-2 py-1"
              style={{ background: l.fondo, color: l.texto }}
            >
              {l.etiqueta}
            </li>
          ))}
          <li className="font-lora text-xs font-semibold rounded px-2 py-1 text-tinta border border-gris-claro inline-flex items-center gap-1">
            <IconoFijo /> Fijo
          </li>
        </ul>
      )}
    </div>
  )
}

function Flecha({ lado, label, destino, onCambiar }: {
  lado: 'izq' | 'der'; label: string; destino: string | null; onCambiar: (f: string) => void
}) {
  return (
    <button
      type="button"
      onClick={() => destino && onCambiar(destino)}
      disabled={!destino}
      aria-label={label}
      className="shrink-0 size-11 rounded-full border border-borde-control text-tinta grid place-items-center hover:border-oro transition-colors disabled:opacity-30 disabled:hover:border-borde-control"
    >
      <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        {lado === 'izq' ? <path d="M15 18l-6-6 6-6" /> : <path d="M9 18l6-6-6-6" />}
      </svg>
    </button>
  )
}

// Recurring block marker (drawn, not a glyph).
function IconoFijo() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-3 shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12a9 9 0 0 1-15.5 6.2M3 12A9 9 0 0 1 18.5 5.8" />
      <path d="M18 2v4h-4M6 22v-4h4" />
    </svg>
  )
}

// ---------- day grid ----------

export function GrillaCanchas({
  fecha, config, horario, canchas, items, tipos, ahoraMs, reservable, celdas, seleccion, duracionMin, onElegir,
}: {
  fecha: string
  config: TenisConfig
  horario: HorarioDia | null | undefined
  canchas: Cancha[]
  items: ItemGrilla[]
  tipos: TipoBloque[]
  ahoraMs: number
  reservable: boolean
  // Free starts of the chosen match type, by cell (iniciosPorCelda).
  celdas: Map<string, string>
  // The start being booked: highlighted over the grid.
  seleccion: { canchaId: string; inicio: string } | null
  duracionMin: number
  onElegir: (canchaId: string, inicio: string) => void
}) {
  const cfg = useMemo(() => configDelDia(config, horario), [config, horario])
  const filas = useMemo(() => filasGrilla(cfg), [cfg])
  const porCancha = useMemo(() => itemsPorCancha(items, canchas, fecha, cfg), [items, canchas, fecha, cfg])
  const conteo = useMemo(() => reservasPorCancha(items, canchas), [items, canchas])

  if (horario === null) {
    return <p className="font-lora text-base text-tinta/85 py-6 text-center">Cerrado: las canchas no abren este día.</p>
  }
  if (canchas.length === 0) {
    return <p className="font-lora text-base text-tinta/85 py-6 text-center">No hay canchas habilitadas.</p>
  }

  const columnas = `${HORA_W} repeat(${canchas.length}, minmax(0, 1fr))`
  const linea = lineaAhora(fecha, ahoraMs, cfg)
  const margen = config.margen_inicio_min
  const seleccionPos = seleccion
    ? posicionItem({ inicio: seleccion.inicio, fin: new Date(Date.parse(seleccion.inicio) + duracionMin * 60_000).toISOString() }, fecha, cfg)
    : null

  return (
    <div className="tenis-grilla select-none">
      {/* Court header: sticks to the top while the day scrolls. */}
      <div
        className="sticky top-0 z-20 grid bg-dark/95 backdrop-blur-sm border-b border-gris-claro"
        style={{ gridTemplateColumns: columnas }}
      >
        <div />
        {canchas.map(c => {
          const n = conteo.porCancha[c.id] ?? 0
          return (
            <div key={c.id} className="min-w-0 px-0.5 pt-2 pb-1.5 text-center" aria-label={`Cancha ${c.nombre}, ${n} ${n === 1 ? 'reserva' : 'reservas'}`}>
              <p className="font-playfair text-base sm:text-lg leading-none text-tinta truncate tabular-nums">{c.nombre}</p>
              <p className="font-lora text-[10px] sm:text-xs leading-tight text-texto-2 tabular-nums truncate mt-1">
                {n}<span className="hidden sm:inline"> {n === 1 ? 'reserva' : 'reservas'}</span>
              </p>
            </div>
          )
        })}
      </div>

      <div className="relative grid" style={{ gridTemplateColumns: columnas }}>
        <div aria-hidden>
          {filas.map(h => (
            <div key={h} className="tenis-fila font-lora text-[11px] sm:text-xs text-texto-2 tabular-nums pt-1">{h}</div>
          ))}
        </div>

        {canchas.map(c => (
          <div
            key={c.id}
            role="group"
            aria-label={`Cancha ${c.nombre}`}
            className="tenis-columna relative border-l border-gris-claro"
            style={{ height: `calc(${filas.length} * var(--tenis-fila))` }}
          >
            {filas.map((h, i) => {
              const pasada = Date.parse(inicioIso(fecha, h)) <= ahoraMs
              const inicio = reservable && !pasada ? celdas.get(claveCelda(c.id, fecha, h)) : undefined
              const top = `calc(${i} * var(--tenis-fila))`
              if (!inicio) {
                return (
                  <div
                    key={h}
                    className={`absolute inset-x-0 tenis-fila border-b border-gris-claro/70 ${pasada ? 'bg-dark/60' : ''}`}
                    style={{ top }}
                  />
                )
              }
              const empieza = horaArgentina(new Date(Date.parse(inicio) + margen * 60_000).toISOString())
              return (
                <button
                  key={h}
                  type="button"
                  onClick={() => onElegir(c.id, inicio)}
                  aria-label={`Cancha ${c.nombre}, empieza ${empieza}, libre. Reservar`}
                  className="group absolute inset-x-0 tenis-fila border-b border-gris-claro/70 bg-card hover:bg-oro/15 focus-visible:bg-oro/15 transition-colors cursor-pointer"
                  style={{ top }}
                >
                  <svg aria-hidden viewBox="0 0 24 24" className="size-4 mx-auto text-oro opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                </button>
              )
            })}

            {(porCancha[c.id] ?? []).map((b, i) => {
              const est = estiloItem(b, tipos)
              const texto = textoItem(b, tipos)
              return (
                <div
                  key={`${b.inicio}-${i}`}
                  className="tenis-bloque absolute inset-x-px rounded-md px-0.5 py-1 overflow-hidden shadow-[0_1px_2px_rgb(0_0_0/0.35)]"
                  style={{
                    top: `calc(${b.fila} * var(--tenis-fila) + 1px)`,
                    height: `calc(${b.filas} * var(--tenis-fila) - 2px)`,
                    background: est.fondo,
                    color: est.texto,
                  }}
                  title={texto}
                  aria-label={`Cancha ${c.nombre}, ${texto}${b.recurrente ? ', fijo' : ''}`}
                  role="img"
                >
                  <span className="tenis-bloque-texto font-lora font-semibold uppercase tracking-wide text-[10px] sm:text-xs leading-tight">
                    {b.recurrente && <IconoFijo />}
                    {texto}
                  </span>
                </div>
              )
            })}

            {seleccionPos && seleccion?.canchaId === c.id && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-px rounded-md border-2 border-oro bg-oro/25 grid place-items-center z-10"
                style={{
                  top: `calc(${seleccionPos.fila} * var(--tenis-fila) + 1px)`,
                  height: `calc(${seleccionPos.filas} * var(--tenis-fila) - 2px)`,
                }}
              >
                <span className="tenis-bloque-texto font-lora font-semibold uppercase tracking-wide text-[10px] sm:text-xs text-tinta">Tu turno</span>
              </div>
            )}
          </div>
        ))}

        {linea !== null && (
          <div
            aria-hidden
            className="pointer-events-none absolute right-0 h-0.5 bg-rojo z-10"
            style={{ left: `calc(${HORA_W} - 4px)`, top: `calc(${linea} * var(--tenis-fila))` }}
          />
        )}
      </div>
    </div>
  )
}
