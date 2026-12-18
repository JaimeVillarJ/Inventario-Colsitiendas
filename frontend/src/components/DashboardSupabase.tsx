import { useEffect, useState } from 'react'
import {
  ProductDecisionDashboard,
  type ProductoConPeriodo,
} from './ProductDecisionDashboard'

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; productos: ProductoConPeriodo[] }

const fetchProductos = async (signal?: AbortSignal): Promise<ProductoConPeriodo[]> => {
  const res = await fetch('/api/productos', { signal })
  const data = (await res.json().catch(() => null)) as
    | ProductoConPeriodo[]
    | { error?: string }
    | null

  if (!res.ok) {
    const serverMsg =
      data && !Array.isArray(data) && data.error
        ? data.error
        : `Error HTTP ${res.status} al consultar /api/productos.`
    throw new Error(serverMsg)
  }

  if (!Array.isArray(data)) {
    throw new Error('La respuesta del backend no tiene el formato esperado.')
  }

  return data
}

export const DashboardSupabase = () => {
  const [state, setState] = useState<LoadState>({ status: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    fetchProductos(controller.signal)
      .then((productos) => {
        setState({ status: 'ready', productos })
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        const message =
          err instanceof Error ? err.message : 'No se pudo conectar con el backend.'
        setState({ status: 'error', message })
      })
    return () => controller.abort()
  }, [])

  const handleReload = () => {
    setState({ status: 'loading' })
    fetchProductos()
      .then((productos) => {
        setState({ status: 'ready', productos })
      })
      .catch((err: unknown) => {
        const message =
          err instanceof Error ? err.message : 'No se pudo conectar con el backend.'
        setState({ status: 'error', message })
      })
  }

  if (state.status === 'loading') {
    return (
      <section
        aria-label="Cargando dashboard de decisiones"
        className="rounded-2xl border border-stone-200 bg-white p-8 text-center text-sm text-stone-600"
      >
        Cargando productos y métricas desde Supabase…
      </section>
    )
  }

  if (state.status === 'error') {
    return (
      <section
        role="alert"
        className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-900"
      >
        <h2 className="text-base font-semibold">No se pudieron cargar los datos de Supabase</h2>
        <p className="mt-1">{state.message}</p>
        <p className="mt-2 text-xs text-red-800">
          Verifica que el backend esté corriendo (<code>npm run dev:server</code>) y que hayas
          colocado tu contraseña de Supabase en <code>DATABASE_URL</code> dentro de <code>.env</code>.
        </p>
        <button
          type="button"
          onClick={handleReload}
          className="mt-4 rounded-md bg-red-700 px-4 py-2 text-xs font-medium text-white hover:bg-red-800"
        >
          Reintentar
        </button>
      </section>
    )
  }

  if (state.productos.length === 0) {
    return (
      <section className="rounded-2xl border border-stone-200 bg-white p-8 text-center text-sm text-stone-600">
        <p>No hay productos registrados en la tabla <code>productos</code> de Supabase.</p>
        <button
          type="button"
          onClick={handleReload}
          className="mt-3 rounded-md border border-stone-300 bg-white px-4 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
        >
          Recargar
        </button>
      </section>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={handleReload}
          className="rounded-md border border-blue-200 bg-white px-3 py-1.5 text-xs font-medium text-blue-800 hover:bg-blue-50"
        >
          ↻ Actualizar desde Supabase
        </button>
      </div>
      <ProductDecisionDashboard productos={state.productos} />
    </div>
  )
}
