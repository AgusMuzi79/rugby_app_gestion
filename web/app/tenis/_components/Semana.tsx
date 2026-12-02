'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CALOR_TENIS, diaCorto, esAccionDesconocida, inicioIso, nivelCalor, paginar, parsearSemana, textoDisponibles,
  type DiaSemana, type Modalidad,
} from '@/lib/tenis'
import { tenisInvitados } from './api'

// Week view of the public booking page, like the member one in the app
// (DisponibilidadSemana): each half hour says how many courts can still take
// a turn of the chosen match type, in heat colors (green many, amber, orange
// few, maroon full). Three days per screen on a phone, more on wider screens;
// a cell opens that day in the grid. Counts come from the function with the
// guest rules (`semana`), the same ones booking applies. Slots after the guest
// window (members book earlier) show their count dimmed: seen, not bookable.

const HORA_W = '2.75rem'

// 3 days on a phone, 5 on a tablet, 7 from a laptop up.
function useDiasPorPagina(): number {
  const [n, setN] = useState(3)
  useEffect(() => {
    const md = window.matchMedia('(min-width: 640px)')
    const lg = window.matchMedia('(min-width: 1024px)')
    const actualizar = () => setN(lg.matches ? 7 : md.matches ? 5 : 3)
    actualizar()
    md.addEventListener('change', actualizar)
    lg.addEventListener('change', actualizar)
    return () => {
      md.removeEventListener('change', actualizar)
      lg.removeEventListener('change', actualizar)
    }
  }, [])
  return n
}

type Estado = { estado: 'cargando' } | { estado: 'ok'; dias: DiaSemana[] } | { estado: 'error'; error: string; desconocida: boolean }

export default function Semana({ dias, modalidad, ahoraMs, onElegirDia }: {
  dias: string[]
  modalidad: Modalidad
  ahoraMs: number
  onElegirDia: (fecha: string) => void
}) {
  const [datos, setDatos] = useState<Estado>({ estado: 'cargando' })
  const [pagina, setPagina] = useState(0)
  const porPagina = useDiasPorPagina()
  const pedido = useRef(0)
  const desde = dias[0]
  const cantidad = dias.length

  const cargar = useCallback(async () => {
    const n = ++pedido.current
    setDatos({ estado: 'cargando' })
    const r = await tenisInvitados<{ dias?: unknown }>('semana', { desde, dias: cantidad, modalidad })
    if (n !== pedido.current) return
    setDatos(r.ok
      ? { estado: 'ok', dias: parsearSemana(r.data.dias) }
      : { estado: 'error', error: r.error, desconocida: esAccionDesconocida(r.error) })
  }, [desde, cantidad, modalidad])

  useEffect(() => { void cargar() }, [cargar])

  const paginas = useMemo(() => paginar(datos.estado === 'ok' ? datos.dias : [], porPagina), [datos, porPagina])
  const actual = Math.min(pagina, Math.max(0, paginas.length - 1))
  useEffect(() => { if (pagina !== actual) setPagina(actual) }, [pagina, actual])

  if (datos.estado === 'cargando') {
    return (
      <div role="status" className="py-2">
        <span className="sr-only">Cargando la semana…</span>
        <div aria-hidden className="grid gap-1" style={{ gridTemplateColumns: `${HORA_W} repeat(3, minmax(0, 1fr))` }}>
          {Array.from({ length: 24 }, (_, i) => (
            <div key={i} className={`h-9 rounded ${i % 4 === 0 ? '' : 'bg-card motion-safe:animate-pulse'}`} />
          ))}
        </div>
      </div>
    )
  }
  if (datos.estado === 'error') {
    return (
      <div role="alert" className="font-lora text-sm flex flex-col gap-3 items-start py-2">
        <p className="text-rojo-texto">
          {datos.desconocida
            ? 'La vista por semana todavía no está disponible. Mirá los horarios día por día.'
            : `No pudimos cargar la semana. ${datos.error}`}
        </p>
        {!datos.desconocida && (
          <button type="button" onClick={() => void cargar()}
            className="font-lora text-sm text-tinta bg-card border border-borde-control px-4 min-h-11 hover:border-oro transition-colors">
            Reintentar
          </button>
        )}
      </div>
    )
  }
  if (paginas.length === 0) {
    return <p className="font-lora text-base text-tinta/85 py-6">No hay horarios para mostrar.</p>
  }

  const visibles = paginas[actual]
  const horas = [...new Set(visibles.flatMap(d => d.slots.map(s => s.hora)))].sort()
  const columnas = `${HORA_W} repeat(${visibles.length}, minmax(0, 1fr))`

  return (
    <div>
      {paginas.length > 1 && (
        <div className="flex items-center justify-between gap-3 mb-3">
          <BotonPagina lado="izq" disabled={actual === 0} onClick={() => setPagina(actual - 1)} label="Días anteriores" />
          <p className="font-lora text-sm text-texto-2 tabular-nums" aria-live="polite">
            {diaCorto(visibles[0].fecha)} a {diaCorto(visibles[visibles.length - 1].fecha)}
          </p>
          <BotonPagina lado="der" disabled={actual === paginas.length - 1} onClick={() => setPagina(actual + 1)} label="Días siguientes" />
        </div>
      )}

      <div className="sticky top-0 z-20 grid bg-dark/95 backdrop-blur-sm border-b border-gris-claro" style={{ gridTemplateColumns: columnas }}>
        <div />
        {visibles.map(d => (
          <div key={d.fecha} className="min-w-0 text-center pt-2 pb-1.5">
            <p className="font-playfair text-base leading-none text-tinta first-letter:uppercase tabular-nums">{diaCorto(d.fecha)}</p>
            <p className="font-lora text-[11px] leading-tight text-texto-2 mt-1">
              {!d.abierto ? 'Cerrado' : d.reservable ? 'Reservable' : 'Sólo ver'}
            </p>
          </div>
        ))}
      </div>

      <div className="grid pt-1" style={{ gridTemplateColumns: columnas }}>
        <div aria-hidden>
          {horas.map(h => (
            <div key={h} className="h-10 font-lora text-[11px] sm:text-xs text-texto-2 tabular-nums pt-1">{h}</div>
          ))}
        </div>
        {visibles.map(d => {
          const porHora = new Map(d.slots.map(s => [s.hora, s]))
          return (
            <div key={d.fecha} role="group" aria-label={diaCorto(d.fecha)} className="min-w-0 px-px">
              {horas.map(h => {
                const s = porHora.get(h)
                if (!s) return <div key={h} className="h-10" />
                const pasada = Date.parse(inicioIso(d.fecha, h)) <= ahoraMs
                const calor = CALOR_TENIS[nivelCalor(s.libres, s.total)]
                const txt = textoDisponibles(s.libres)
                const soloVer = !pasada && !s.reservable
                return (
                  <button
                    key={h}
                    type="button"
                    onClick={() => onElegirDia(d.fecha)}
                    aria-label={`${diaCorto(d.fecha)}, ${h}, ${txt}${soloVer ? ', todavía no se puede reservar' : ''}. Ver el día`}
                    className={`w-full h-[calc(2.5rem-2px)] mb-0.5 rounded px-0.5 font-lora text-[11px] sm:text-xs font-semibold leading-tight tabular-nums hover:brightness-110 transition-[filter] ${pasada ? 'opacity-40' : soloVer ? 'opacity-60' : ''}`}
                    style={{ background: calor.fondo, color: calor.texto }}
                  >
                    {txt}
                  </button>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function BotonPagina({ lado, disabled, onClick, label }: { lado: 'izq' | 'der'; disabled: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="shrink-0 size-11 rounded-full border border-borde-control text-tinta grid place-items-center hover:border-oro transition-colors disabled:opacity-30 disabled:hover:border-borde-control"
    >
      <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        {lado === 'izq' ? <path d="M15 18l-6-6 6-6" /> : <path d="M9 18l6-6-6-6" />}
      </svg>
    </button>
  )
}
