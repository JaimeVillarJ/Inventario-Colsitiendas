import type { ReportSummary, TotalsSummary } from '../types/Inventario'
import { money, num } from '../utils/Inventario'

type InformeVentasProps = {
  report: ReportSummary
  totals: TotalsSummary
}

export const InformeVentas = ({ report, totals }: InformeVentasProps) => {
  const soldLabel = `${num.format(report.pacasVendidas)} pacas · ${num.format(report.unidadesVendidas)} und`

  return (
    <section
      aria-label="Informe de ventas"
      className="rounded-xl border border-stone-300 bg-white p-5"
    >
      <h2 className="text-lg font-semibold">Informe de ventas</h2>

      {report.rows.length === 0 ? (
        <p className="mt-2 text-sm text-stone-500">Aún no hay ventas registradas.</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-xl text-left text-sm">
            <thead>
              <tr className="border-b border-stone-200 text-stone-600">
                <th className="py-2 pr-4 font-medium">Tipo</th>
                <th className="py-2 pr-4 font-medium">Código</th>
                <th className="py-2 pr-4 font-medium">Referencia</th>
                <th className="py-2 pr-4 text-right font-medium">Cantidad</th>
                <th className="py-2 text-right font-medium">Dinero</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((r) => (
                <tr key={r.codigo} className="border-b border-stone-100">
                  <td className="py-2 pr-4">{r.tipo === 'paca' ? 'Paca' : 'Unidad'}</td>
                  <td className="py-2 pr-4 text-stone-500">{r.codigo}</td>
                  <td className="py-2 pr-4">{r.nombre}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{num.format(r.cantidad)}</td>
                  <td className="py-2 text-right tabular-nums">{money.format(r.dinero)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td className="py-2 pr-4" colSpan={3}>
                  Total
                </td>
                <td className="py-2 pr-4 text-right tabular-nums">{soldLabel}</td>
                <td className="py-2 text-right tabular-nums">{money.format(report.dinero)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-5">
        <div className="rounded-lg bg-stone-50 p-3">
          <dt className="text-stone-600">Pacas vendidas</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums">
            {num.format(report.pacasVendidas)}
          </dd>
        </div>
        <div className="rounded-lg bg-stone-50 p-3">
          <dt className="text-stone-600">Unidades vendidas</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums">
            {num.format(report.unidadesVendidas)}
          </dd>
        </div>
        <div className="rounded-lg bg-indigo-50 p-3">
          <dt className="text-indigo-800">Pacas ingresadas</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums text-indigo-950">
            +{num.format(totals.addedPacks)}
          </dd>
        </div>
        <div className="rounded-lg bg-stone-50 p-3">
          <dt className="text-stone-600">Inventario final en pacas</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums">{num.format(totals.packs)}</dd>
        </div>
        <div className="rounded-lg bg-stone-50 p-3">
          <dt className="text-stone-600">Unidades finales</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums">{num.format(totals.units)}</dd>
        </div>
      </dl>
      <p className="mt-3 text-xs text-stone-500">
        Unidades descontadas por ventas: {num.format(report.unidadesDescontadas)} · Unidades
        ingresadas por facturas: {num.format(totals.addedUnits)}
      </p>
    </section>
  )
}
