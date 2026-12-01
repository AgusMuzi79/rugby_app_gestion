'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { FEATURES } from '@/lib/features'

// Home of uncasapp.com. Staff with a session go straight to their panel, as
// before; everyone else sees the tennis booking button and the staff login link.
export default function Portada() {
  const router = useRouter()
  const [listo, setListo] = useState(false)

  useEffect(() => {
    let activo = true
    supabase.auth.getSession().then(({ data }) => {
      if (!activo) return
      if (data.session) router.replace('/dashboard')
      else if (!FEATURES.tenis) router.replace('/login')
      else setListo(true)
    })
    return () => { activo = false }
  }, [router])

  if (!listo) return <div className="min-h-screen bg-papel" aria-busy="true" />

  return (
    <main className="min-h-screen bg-papel flex items-center justify-center px-4">
      <div className="w-full max-w-md text-center">
        <p className="font-lora text-tinta/50 text-xs tracking-widest mb-3">
          UNCAS RUGBY CLUB · EST. 1836
        </p>
        <h1 className="font-playfair italic text-5xl font-black text-tinta leading-tight">
          Uncas Rugby App
        </h1>

        <div className="bg-card border border-gris-claro p-8 mt-12 flex flex-col gap-4">
          <p className="font-lora text-tinta text-base">
            ¿Querés jugar al tenis en el club?
          </p>
          <Link
            href="/tenis/reservar"
            className="bg-oro text-papel font-lora text-sm tracking-widest py-4 hover:bg-oro/90 transition-colors"
          >
            RESERVAR UNA CANCHA DE TENIS
          </Link>
          <p className="font-lora text-tinta/60 text-xs">
            Si sos socio, reservá desde la app Uncas Rugby, en la Agenda.
          </p>
        </div>

        <Link
          href="/login"
          className="inline-block mt-8 font-lora text-xs tracking-widest text-texto-2 hover:text-tinta underline underline-offset-4"
        >
          Ingreso del personal del club
        </Link>
      </div>
    </main>
  )
}
