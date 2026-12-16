import type { Paca } from '../types/Inventario'
import { money, num } from '../utils/Inventario'

type InventarioPacasProps = {
  pacas: Paca[]
  stock: Record<string, number>
  addedByPaca: Record<string, { pacas: number; unidades: number }>
}

export const InventarioPacas = ({ pacas, stock, addedByPaca }: InventarioPacasProps) => {
  return (
    <section
      aria-label="Inventario por paca"
      className="rounded-xl border border-stone-200 bg-white p-5"
    >
      <h2 className="text-lg font-semibold">Inventario por paca</h2>
      <p className="text-xs text-stone-500">
        Se actualiza con cada venta o factura ingresada. Abre una paca para ver sus unidades.
      </p>

      <div className="mt-3 max-h-168 overflow-auto">
        <table className="w-full min-w-120 text-left text-sm">
          <thead className="sticky top-0 bg-white">
            <tr className="border-b border-stone-200 text-stone-600">
              <th className="py-2 pr-3 font-medium">Paca</th>
              <th className="py-2 pr-3 text-right font-medium">Pacas</th>
              <th className="py-2 text-right font-medium">Unidades</th>
            </tr>
          </thead>
          <tbody>
            {pacas.map((p) => {
              const left = stock[p.codigo] ?? 0
              const added = addedByPaca[p.codigo]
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
                      {p.codigo} · {p.unidadesPorPaca} und por paca
                      {p.cruceAproximado && (
                        <span
                          title={p.nota}
                          className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
                        >
                          cruce aprox.
                        </span>
                      )}
                    </div>
                    <details className="mt-1 text-xs text-stone-600">
                      <summary className="cursor-pointer select-none text-stone-500">
                        {p.unidades.length} {p.unidades.length === 1 ? 'unidad' : 'unidades'}
                      </summary>
                      <ul className="mt-1 space-y-0.5 pl-3">
                        {p.unidades.map((u) => (
                          <li key={u.codigo} className="flex justify-between gap-3">
                            <span>
                              {u.nombre} <span className="text-stone-400">· {u.codigo}</span>
                            </span>
                            <span className="shrink-0 tabular-nums">{money.format(u.precio)}</span>
                          </li>
                        ))}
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
      </div>
    </section>
  )
}
