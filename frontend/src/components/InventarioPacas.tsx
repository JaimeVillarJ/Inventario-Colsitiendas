import { useMemo, useState } from 'react'
import type { Paca } from '../types/Inventario'
import { inputClass, money, norm, num } from '../utils/Inventario'

type InventarioPacasProps = {
  pacas: Paca[]
  stock: Record<string, number>
  addedByPaca: Record<string, { pacas: number; unidades: number }>
}

export const InventarioPacas = ({ pacas, stock, addedByPaca }: InventarioPacasProps) => {
  const [search, setSearch] = useState('')

  const tokens = useMemo(() => norm(search.trim()).split(/\s+/).filter(Boolean), [search])

  const filteredPacas = useMemo(() => {
    if (tokens.length === 0) {
      return pacas.map((p) => ({ paca: p, matchedUnitCodes: new Set<string>() }))
    }

    return pacas
      .map((p) => {
        const pacaText = norm(`${p.codigo} ${p.nombre}`)
        const pacaMatches = tokens.every((t) => pacaText.includes(t))

        const matchedUnitCodes = new Set<string>()
        p.unidades.forEach((u) => {
          const unitText = norm(`${u.codigo} ${u.nombre}`)
          if (tokens.every((t) => unitText.includes(t) || pacaText.includes(t))) {
            if (tokens.some((t) => unitText.includes(t))) {
              matchedUnitCodes.add(u.codigo)
            }
          }
        })

        const combinedText = norm(
          `${p.codigo} ${p.nombre} ${p.unidades.map((u) => `${u.codigo} ${u.nombre}`).join(' ')}`
        )
        const anyMatch = pacaMatches || tokens.every((t) => combinedText.includes(t))
        return anyMatch ? { paca: p, matchedUnitCodes } : null
      })
      .filter((x): x is { paca: Paca; matchedUnitCodes: Set<string> } => x !== null)
  }, [pacas, tokens])

  return (
    <section
      aria-label="Inventario por paca"
      className="rounded-xl border border-stone-200 bg-white p-5"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Inventario por paca</h2>
          <p className="text-xs text-stone-500">
            Se actualiza con cada venta o factura ingresada. Abre una paca para ver sus unidades.
          </p>
        </div>

        <div className="w-full sm:w-80">
          <label htmlFor="buscar-inventario" className="sr-only">
            Buscar producto en el inventario
          </label>
          <div className="relative">
            <input
              id="buscar-inventario"
              type="search"
              autoComplete="off"
              placeholder="Buscar paca, unidad o código…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={`${inputClass} pr-16`}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-stone-500 hover:text-stone-900"
              >
                Limpiar
              </button>
            )}
          </div>
        </div>
      </div>

      {tokens.length > 0 && (
        <p className="mt-2 text-xs text-stone-600">
          Mostrando <strong>{num.format(filteredPacas.length)}</strong> de{' '}
          <strong>{num.format(pacas.length)}</strong> pacas para «{search.trim()}».
        </p>
      )}

      <div className="mt-3 max-h-168 overflow-auto">
        {filteredPacas.length === 0 ? (
          <p className="rounded-lg border border-dashed border-stone-200 p-6 text-center text-sm text-stone-500">
            No se encontraron productos en el inventario que coincidan con «{search.trim()}».
          </p>
        ) : (
          <table className="w-full min-w-120 text-left text-sm">
            <thead className="sticky top-0 bg-white">
              <tr className="border-b border-stone-200 text-stone-600">
                <th className="py-2 pr-3 font-medium">Paca</th>
                <th className="py-2 pr-3 text-right font-medium">Pacas</th>
                <th className="py-2 text-right font-medium">Unidades</th>
              </tr>
            </thead>
            <tbody>
              {filteredPacas.map(({ paca: p, matchedUnitCodes }) => {
                const left = stock[p.codigo] ?? 0
                const added = addedByPaca[p.codigo]
                const openUnits = tokens.length > 0 && matchedUnitCodes.size > 0
                return (
                  <tr key={p.codigo} className="border-b border-stone-100 align-top">
                    <td className="py-2 pr-3">
                      <div className="flex flex-wrap items-center gap-2 font-medium">
                        <span>{p.nombre}</span>
                        {added && added.unidades > 0 && (
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-medium text-indigo-800">
                            +{num.format(added.pacas)} pacas
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-stone-500">
                        {p.codigo} · {p.unidadesPorPaca} und por paca · {money.format(p.precio)}
                        {p.cruceAproximado && (
                          <span
                            title={p.nota}
                            className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
                          >
                            cruce aprox.
                          </span>
                        )}
                      </div>
                      <details
                        key={`${p.codigo}-${openUnits ? 'open' : 'closed'}`}
                        open={openUnits}
                        className="mt-1 text-xs text-stone-600"
                      >
                        <summary className="cursor-pointer select-none text-stone-500">
                          {p.unidades.length} {p.unidades.length === 1 ? 'unidad' : 'unidades'}
                        </summary>
                        <ul className="mt-1 space-y-0.5 pl-3">
                          {p.unidades.map((u) => {
                            const highlighted = matchedUnitCodes.has(u.codigo)
                            return (
                              <li
                                key={u.codigo}
                                className={`flex justify-between gap-3 rounded px-1 ${
                                  highlighted ? 'bg-amber-100/80 font-medium text-stone-900' : ''
                                }`}
                              >
                                <span>
                                  {u.nombre} <span className="text-stone-400">· {u.codigo}</span>
                                </span>
                                <span className="shrink-0 tabular-nums">
                                  {money.format(u.precio)}
                                </span>
                              </li>
                            )
                          })}
                        </ul>
                      </details>
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {num.format(Math.floor(left / p.unidadesPorPaca))}
                    </td>
                    <td className="py-2 text-right tabular-nums">{num.format(left)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  )
}
