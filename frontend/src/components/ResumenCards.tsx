import type { ReportSummary, TotalsSummary } from '../types/Inventario'
import { money, num } from '../utils/Inventario'

type ResumenCardsProps = {
  totals: TotalsSummary
  report: ReportSummary
  recordsCount: number
}

export const ResumenCards = ({ totals, report, recordsCount }: ResumenCardsProps) => {
  const soldLabel = `${num.format(report.pacasVendidas)} pacas · ${num.format(report.unidadesVendidas)} und`

  return (
    <section aria-label="Resumen" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-xl border border-stone-200 bg-white p-5">
        <p className="text-sm font-medium text-stone-600">Inventario total en pacas</p>
        <p className="mt-2 text-4xl font-semibold tabular-nums">{num.format(totals.packs)}</p>
        <p className="mt-1 text-xs text-stone-500">
          de {num.format(totals.initPacks)} iniciales
          {totals.addedPacks > 0 && (
            <span className="ml-1 font-medium text-indigo-700">
              · +{num.format(totals.addedPacks)} ingresadas
            </span>
          )}
        </p>
      </div>

      <div className="rounded-xl border border-stone-200 bg-white p-5">
        <p className="text-sm font-medium text-stone-600">Unidades totales</p>
        <p className="mt-2 text-4xl font-semibold tabular-nums">{num.format(totals.units)}</p>
        <p className="mt-1 text-xs text-stone-500">
          de {num.format(totals.initUnits)} iniciales
          {totals.addedUnits > 0 && (
            <span className="ml-1 font-medium text-indigo-700">
              · +{num.format(totals.addedUnits)} ingresadas
            </span>
          )}
        </p>
      </div>

      <div className="rounded-xl border border-stone-200 bg-white p-5">
        <p className="text-sm font-medium text-stone-600">Vendido</p>
        <p className="mt-2 text-xl font-semibold leading-tight tabular-nums">{soldLabel}</p>
        <p className="mt-1 text-xs text-stone-500">
          {num.format(recordsCount)} {recordsCount === 1 ? 'registro' : 'registros'}
        </p>
      </div>

      <div className="rounded-xl border border-stone-200 bg-white p-5">
        <p className="text-sm font-medium text-stone-600">Dinero total vendido</p>
        <p className="mt-2 text-3xl font-semibold tabular-nums">{money.format(report.dinero)}</p>
        {totals.costoEntradas > 0 && (
          <p className="mt-1 text-xs text-stone-500">
            Compras ingresadas: {money.format(totals.costoEntradas)}
          </p>
        )}
      </div>
    </section>
  )
}
