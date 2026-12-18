import { useMemo, useState } from 'react'
import type { Paca, SaleRecord, StockEntry, TotalsSummary } from '../types/Inventario'
import type { PacaBalanceRow, SalesSummaryRow } from '../utils/informePdf'
import { money, num } from '../utils/Inventario'

type InformeVentasProps = {
  pacas: Paca[]
  records: SaleRecord[]
  entries: StockEntry[]
  baseStock: Record<string, number>
  stock: Record<string, number>
  totals: TotalsSummary
}

const getLocalDateKey = (date: Date): string => {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const getRecordDateKey = (iso?: string): string => {
  if (!iso) return getLocalDateKey(new Date())
  const parsed = new Date(iso)
  return Number.isNaN(parsed.getTime()) ? getLocalDateKey(new Date()) : getLocalDateKey(parsed)
}

const formatShortDate = (iso?: string): string => {
  if (!iso) return 'Hoy'
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return 'Hoy'
  return parsed.toLocaleDateString('es-CO', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  })
}

const formatDateLabel = (dateKey: string): string => {
  const [y, m, d] = dateKey.split('-').map(Number)
  if (!y || !m || !d) return dateKey
  return new Date(y, m - 1, d).toLocaleDateString('es-CO', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

export const InformeVentas = ({
  pacas,
  records,
  entries,
  baseStock,
  stock,
  totals,
}: InformeVentasProps) => {
  const todayKey = useMemo(() => getLocalDateKey(new Date()), [])
  // Por defecto muestra el acumulado completo para comparar compras y ventas entre días,
  // con botón rápido a "Hoy" o a cualquier fecha específica.
  const [modoPeriodo, setModoPeriodo] = useState<'todo' | 'dia'>('todo')
  const [fechaSeleccionada, setFechaSeleccionada] = useState<string>(todayKey)
  const [soloConMovimiento, setSoloConMovimiento] = useState(true)
  const [descargandoPdf, setDescargandoPdf] = useState(false)

  const filteredRecords = useMemo(() => {
    if (modoPeriodo === 'todo') return records
    return records.filter((r) => getRecordDateKey(r.creadoEn) === fechaSeleccionada)
  }, [records, modoPeriodo, fechaSeleccionada])

  const filteredEntries = useMemo(() => {
    if (modoPeriodo === 'todo') return entries
    return entries.filter((e) => getRecordDateKey(e.creadoEn) === fechaSeleccionada)
  }, [entries, modoPeriodo, fechaSeleccionada])

  // Costo unitario promedio histórico por paca (a partir de todas las facturas con costo registrado)
  const costoUnitarioPorPaca = useMemo(() => {
    const acc = new Map<string, { costo: number; unidades: number }>()
    entries.forEach((e) => {
      if (!(e.costoPaca > 0) || e.cantidadPacas <= 0) return
      const prev = acc.get(e.pacaCodigo) ?? { costo: 0, unidades: 0 }
      acc.set(e.pacaCodigo, {
        costo: prev.costo + e.cantidadPacas * e.costoPaca,
        unidades: prev.unidades + e.cantidadPacas * e.unidadesPorPaca,
      })
    })
    const result = new Map<string, number>()
    acc.forEach((val, key) => {
      if (val.unidades > 0) result.set(key, val.costo / val.unidades)
    })
    return result
  }, [entries])

  // Ventas agrupadas por referencia
  const ventasAgrupadas = useMemo<SalesSummaryRow[]>(() => {
    const map = new Map<string, SalesSummaryRow>()
    filteredRecords.forEach((r) => {
      const prev = map.get(r.codigo) ?? {
        tipo: r.tipo,
        codigo: r.codigo,
        nombre: r.nombre,
        cantidad: 0,
        unidadesDescontadas: 0,
        dinero: 0,
      }
      prev.cantidad += r.cantidad
      prev.unidadesDescontadas += r.unidadesDescontadas
      prev.dinero += r.cantidad * r.precio
      map.set(r.codigo, prev)
    })
    return Array.from(map.values()).sort((a, b) =>
      a.tipo === b.tipo ? a.nombre.localeCompare(b.nombre) : a.tipo === 'paca' ? -1 : 1
    )
  }, [filteredRecords])

  // Balance completo por paca (ingresos del período, ventas del período e inventario restante actual)
  const balancePacasAll = useMemo<PacaBalanceRow[]>(() => {
    const ingresosPorPaca = new Map<string, { pacas: number; unidades: number; costo: number }>()
    filteredEntries.forEach((e) => {
      const prev = ingresosPorPaca.get(e.pacaCodigo) ?? { pacas: 0, unidades: 0, costo: 0 }
      const costo = e.costoPaca > 0 && e.cantidadPacas > 0 ? e.cantidadPacas * e.costoPaca : 0
      ingresosPorPaca.set(e.pacaCodigo, {
        pacas: prev.pacas + e.cantidadPacas,
        unidades: prev.unidades + e.unidadesAgregadas,
        costo: prev.costo + costo,
      })
    })

    const ventasPorPaca = new Map<string, { unidades: number; dinero: number }>()
    filteredRecords.forEach((r) => {
      const prev = ventasPorPaca.get(r.pacaCodigo) ?? { unidades: 0, dinero: 0 }
      ventasPorPaca.set(r.pacaCodigo, {
        unidades: prev.unidades + r.unidadesDescontadas,
        dinero: prev.dinero + r.cantidad * r.precio,
      })
    })

    return pacas.map((p) => {
      const ing = ingresosPorPaca.get(p.codigo) ?? { pacas: 0, unidades: 0, costo: 0 }
      const ven = ventasPorPaca.get(p.codigo) ?? { unidades: 0, dinero: 0 }
      const restanteUnidades = stock[p.codigo] ?? 0
      return {
        codigo: p.codigo,
        nombre: p.nombre,
        unidadesPorPaca: p.unidadesPorPaca,
        inicialUnidades: baseStock[p.codigo] ?? 0,
        ingresoPacas: ing.pacas,
        ingresoUnidades: ing.unidades,
        vendioUnidades: ven.unidades,
        restantePacas: Math.floor(restanteUnidades / p.unidadesPorPaca),
        restanteUnidades,
        dineroVendido: ven.dinero,
        costoInvertido: ing.costo,
        balance: ven.dinero - ing.costo,
      }
    })
  }, [pacas, filteredEntries, filteredRecords, baseStock, stock])

  const balancePacasVisible = useMemo(() => {
    if (!soloConMovimiento) return balancePacasAll
    const conMov = balancePacasAll.filter((b) => b.ingresoUnidades > 0 || b.vendioUnidades > 0)
    return conMov.length > 0 ? conMov : balancePacasAll
  }, [balancePacasAll, soloConMovimiento])

  const resumen = useMemo(() => {
    const pacasVendidas = filteredRecords
      .filter((r) => r.tipo === 'paca')
      .reduce((s, r) => s + r.cantidad, 0)
    const unidadesVendidas = filteredRecords
      .filter((r) => r.tipo === 'unidad')
      .reduce((s, r) => s + r.cantidad, 0)
    const unidadesDescontadas = filteredRecords.reduce((s, r) => s + r.unidadesDescontadas, 0)
    const dineroVendido = filteredRecords.reduce((s, r) => s + r.cantidad * r.precio, 0)
    const ventasImportadas = filteredRecords.filter((r) => r.origen === 'importado').length
    const ventasManuales = filteredRecords.length - ventasImportadas

    const pacasIngresadas = filteredEntries.reduce((s, e) => s + e.cantidadPacas, 0)
    const unidadesSueltasIngresadas = filteredEntries.reduce((s, e) => s + e.unidadesSueltas, 0)
    const unidadesIngresadas = filteredEntries.reduce((s, e) => s + e.unidadesAgregadas, 0)
    const costoCompras = filteredEntries.reduce(
      (s, e) => s + (e.costoPaca > 0 && e.cantidadPacas > 0 ? e.cantidadPacas * e.costoPaca : 0),
      0
    )

    let ventasConCosto = 0
    let costoDeLoVendido = 0
    filteredRecords.forEach((r) => {
      const cu = costoUnitarioPorPaca.get(r.pacaCodigo)
      if (cu !== undefined) {
        ventasConCosto += r.cantidad * r.precio
        costoDeLoVendido += r.unidadesDescontadas * cu
      }
    })

    const gananciaBrutaEstimada =
      ventasConCosto > 0 ? Math.round(ventasConCosto - costoDeLoVendido) : null
    const ventasConCostoPct =
      dineroVendido > 0 ? Math.round((ventasConCosto / dineroVendido) * 100) : 0

    return {
      dineroVendido,
      pacasVendidas,
      unidadesVendidas,
      unidadesDescontadas,
      totalRegistrosVenta: filteredRecords.length,
      ventasManuales,
      ventasImportadas,
      costoCompras,
      pacasIngresadas,
      unidadesSueltasIngresadas,
      unidadesIngresadas,
      gananciaNeta: dineroVendido - costoCompras,
      gananciaBrutaEstimada,
      ventasConCostoPct,
      inventarioRestantePacas: totals.packs,
      inventarioRestanteUnidades: totals.units,
    }
  }, [filteredRecords, filteredEntries, costoUnitarioPorPaca, totals])

  const periodoTitulo =
    modoPeriodo === 'todo'
      ? 'Todo el historial acumulado'
      : fechaSeleccionada === todayKey
        ? `Hoy (${formatDateLabel(fechaSeleccionada)})`
        : formatDateLabel(fechaSeleccionada)

  const handleDescargarPdf = async () => {
    if (descargandoPdf) return
    setDescargandoPdf(true)
    try {
      const nombreArchivo =
        modoPeriodo === 'todo'
          ? 'informe-ventas-colsitiendas-historico.pdf'
          : `informe-ventas-colsitiendas-${fechaSeleccionada}.pdf`

      const { exportarInformePdf } = await import('../utils/informePdf')
      await exportarInformePdf({
        periodoTitulo,
        nombreArchivo,
        resumen,
        ingresos: filteredEntries,
        ventas: ventasAgrupadas,
        ventasDetalle: filteredRecords,
        balancePacas: balancePacasAll,
      })
    } finally {
      setDescargandoPdf(false)
    }
  }

  const hayMovimientosEnPeriodo = filteredRecords.length > 0 || filteredEntries.length > 0
  const maxComparacion = Math.max(resumen.dineroVendido, resumen.costoCompras, 1)
  const ventasBarPct = Math.round((resumen.dineroVendido / maxComparacion) * 100)
  const comprasBarPct = Math.round((resumen.costoCompras / maxComparacion) * 100)

  const estadoBalance =
    resumen.gananciaNeta > 0
      ? {
          etiqueta: 'GANANCIA',
          badge: 'bg-emerald-600 text-white',
          caja: 'border-emerald-200 bg-emerald-50/70',
          texto: 'text-emerald-900',
          valor: 'text-emerald-950',
        }
      : resumen.gananciaNeta < 0
        ? {
            etiqueta: 'PÉRDIDA',
            badge: 'bg-red-600 text-white',
            caja: 'border-red-200 bg-red-50/70',
            texto: 'text-red-900',
            valor: 'text-red-900',
          }
        : {
            etiqueta: 'EQUILIBRIO',
            badge: 'bg-stone-600 text-white',
            caja: 'border-stone-200 bg-stone-50',
            texto: 'text-stone-700',
            valor: 'text-stone-900',
          }

  return (
    <section
      aria-label="Informe de ventas e inventario"
      className="space-y-6 rounded-xl border border-stone-300 bg-white p-5"
    >
      {/* Encabezado + selector de período + descarga PDF */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-stone-900">
            Informe de ventas e inventario
          </h2>
          <p className="mt-1 text-sm capitalize text-stone-600">{periodoTitulo}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setModoPeriodo('todo')}
              className={`rounded-md px-3 py-1.5 transition-colors ${
                modoPeriodo === 'todo'
                  ? 'bg-stone-900 text-white'
                  : 'text-stone-700 hover:bg-stone-200/70'
              }`}
            >
              Todo el historial
            </button>
            <button
              type="button"
              onClick={() => {
                setModoPeriodo('dia')
                setFechaSeleccionada(todayKey)
              }}
              className={`rounded-md px-3 py-1.5 transition-colors ${
                modoPeriodo === 'dia' && fechaSeleccionada === todayKey
                  ? 'bg-stone-900 text-white'
                  : 'text-stone-700 hover:bg-stone-200/70'
              }`}
            >
              Hoy
            </button>
          </div>

          <input
            type="date"
            aria-label="Seleccionar fecha del informe"
            value={fechaSeleccionada}
            max={todayKey}
            onChange={(e) => {
              if (!e.target.value) return
              setFechaSeleccionada(e.target.value)
              setModoPeriodo('dia')
            }}
            className="rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-stone-500 focus:outline-none focus:ring-2 focus:ring-stone-300"
          />

          <button
            type="button"
            disabled={descargandoPdf}
            onClick={() => void handleDescargarPdf()}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span>{descargandoPdf ? 'Generando PDF…' : '⬇ Descargar PDF'}</span>
          </button>
        </div>
      </div>

      {/* Comparativa directa: Ventas recibidas vs Compras (Ganancia o Pérdida) */}
      <div className={`rounded-xl border p-4 ${estadoBalance.caja}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className={`text-sm font-semibold ${estadoBalance.texto}`}>
              Comparativa financiera: Ventas recibidas vs Compras (facturas)
            </h3>
            <p className="text-xs text-stone-600">
              {num.format(resumen.totalRegistrosVenta)}{' '}
              {resumen.totalRegistrosVenta === 1 ? 'venta registrada' : 'ventas registradas'} (
              {num.format(resumen.ventasManuales)} en caja registradora ·{' '}
              {num.format(resumen.ventasImportadas)} importadas) frente a{' '}
              {num.format(filteredEntries.length)}{' '}
              {filteredEntries.length === 1 ? 'ingreso de factura' : 'ingresos de factura'}.
            </p>
          </div>
          <span className={`rounded-full px-3 py-1 text-xs font-bold tracking-wide ${estadoBalance.badge}`}>
            {estadoBalance.etiqueta}: {money.format(resumen.gananciaNeta)}
          </span>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg bg-white/80 p-3">
            <div className="flex items-center justify-between text-xs font-medium text-sky-900">
              <span>Dinero recibido por ventas</span>
              <span className="font-bold tabular-nums">{money.format(resumen.dineroVendido)}</span>
            </div>
            <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-sky-100">
              <div
                className="h-full rounded-full bg-sky-600 transition-all"
                style={{ width: `${ventasBarPct}%` }}
              />
            </div>
          </div>

          <div className="rounded-lg bg-white/80 p-3">
            <div className="flex items-center justify-between text-xs font-medium text-indigo-900">
              <span>Dinero invertido en compras</span>
              <span className="font-bold tabular-nums">{money.format(resumen.costoCompras)}</span>
            </div>
            <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-indigo-100">
              <div
                className="h-full rounded-full bg-indigo-600 transition-all"
                style={{ width: `${comprasBarPct}%` }}
              />
            </div>
          </div>
        </div>

        {resumen.gananciaBrutaEstimada !== null && (
          <p className="mt-3 text-xs text-stone-700">
            <strong>Margen estimado sobre lo vendido:</strong>{' '}
            {money.format(resumen.gananciaBrutaEstimada)} (calculado sobre el{' '}
            {resumen.ventasConCostoPct}% del dinero vendido cuyo producto tiene costo de factura
            registrado).
          </p>
        )}
      </div>

      {/* Tarjetas de resumen financiero y de inventario */}
      <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-4">
          <dt className="text-xs font-medium text-sky-900">Total recibido por ventas</dt>
          <dd className="mt-1 text-2xl font-bold text-sky-950 tabular-nums">
            {money.format(resumen.dineroVendido)}
          </dd>
          <p className="mt-1 text-xs text-sky-800">
            {num.format(resumen.totalRegistrosVenta)}{' '}
            {resumen.totalRegistrosVenta === 1 ? 'venta' : 'ventas'} ·{' '}
            {num.format(resumen.pacasVendidas)} pacas · {num.format(resumen.unidadesVendidas)} und
          </p>
        </div>

        <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4">
          <dt className="text-xs font-medium text-indigo-900">
            Total compras ingresadas (facturas)
          </dt>
          <dd className="mt-1 text-2xl font-bold text-indigo-950 tabular-nums">
            {money.format(resumen.costoCompras)}
          </dd>
          <p className="mt-1 text-xs text-indigo-800">
            +{num.format(resumen.pacasIngresadas)}{' '}
            {resumen.pacasIngresadas === 1 ? 'paca' : 'pacas'} (+
            {num.format(resumen.unidadesIngresadas)} und)
          </p>
        </div>

        <div className={`rounded-xl border p-4 ${estadoBalance.caja}`}>
          <dt className={`text-xs font-medium ${estadoBalance.texto}`}>
            {estadoBalance.etiqueta} (Ventas − Compras)
          </dt>
          <dd className={`mt-1 text-2xl font-bold tabular-nums ${estadoBalance.valor}`}>
            {money.format(resumen.gananciaNeta)}
          </dd>
          <p className={`mt-1 text-xs ${estadoBalance.texto}`}>
            {resumen.gananciaNeta >= 0
              ? 'Ingresó más dinero por ventas que lo invertido en compras.'
              : 'Lo invertido en compras supera las ventas del período seleccionado.'}
          </p>
        </div>

        <div className="rounded-xl border border-stone-200 bg-stone-50 p-4">
          <dt className="text-xs font-medium text-stone-600">Pacas ingresadas en el período</dt>
          <dd className="mt-1 text-xl font-semibold text-indigo-900 tabular-nums">
            +{num.format(resumen.pacasIngresadas)}{' '}
            {resumen.pacasIngresadas === 1 ? 'paca' : 'pacas'}
          </dd>
          <p className="mt-1 text-xs text-stone-500">
            +{num.format(resumen.unidadesIngresadas)} unidades totales
            {resumen.unidadesSueltasIngresadas > 0
              ? ` (${num.format(resumen.unidadesSueltasIngresadas)} sueltas)`
              : ''}
          </p>
        </div>

        <div className="rounded-xl border border-stone-200 bg-stone-50 p-4">
          <dt className="text-xs font-medium text-stone-600">Unidades descontadas por ventas</dt>
          <dd className="mt-1 text-xl font-semibold text-stone-900 tabular-nums">
            -{num.format(resumen.unidadesDescontadas)} und
          </dd>
          <p className="mt-1 text-xs text-stone-500">
            {num.format(resumen.pacasVendidas)} pacas completas ·{' '}
            {num.format(resumen.unidadesVendidas)} unidades sueltas
          </p>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
          <dt className="text-xs font-medium text-amber-900">Inventario restante actual</dt>
          <dd className="mt-1 text-xl font-semibold text-amber-950 tabular-nums">
            {num.format(resumen.inventarioRestantePacas)} pacas enteras
          </dd>
          <p className="mt-1 text-xs text-amber-800">
            {num.format(resumen.inventarioRestanteUnidades)} unidades disponibles en total
          </p>
        </div>
      </dl>

      {/* 1. Detalle de pacas ingresadas en el período */}
      <div>
        <h3 className="text-base font-semibold text-stone-900">
          1. Compras / Pacas ingresadas en el período
        </h3>
        {filteredEntries.length === 0 ? (
          <p className="mt-2 text-sm text-stone-500">
            No se registraron ingresos de inventario en este período.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-lg border border-stone-200">
            <table className="w-full min-w-2xl text-left text-sm">
              <thead className="bg-indigo-50/80 text-indigo-950">
                <tr>
                  <th className="px-3 py-2 font-medium">Fecha</th>
                  <th className="px-3 py-2 font-medium">Hora</th>
                  <th className="px-3 py-2 font-medium">Lote</th>
                  <th className="px-3 py-2 font-medium">Producto (Paca)</th>
                  <th className="px-3 py-2 text-right font-medium">Pacas</th>
                  <th className="px-3 py-2 text-right font-medium">Total und</th>
                  <th className="px-3 py-2 text-right font-medium">Costo/paca</th>
                  <th className="px-3 py-2 text-right font-medium">Total compra</th>
                </tr>
              </thead>
              <tbody>
                {[...filteredEntries].reverse().map((e) => {
                  const totalCompra =
                    e.costoPaca > 0 && e.cantidadPacas > 0 ? e.cantidadPacas * e.costoPaca : 0
                  return (
                    <tr key={e.id} className="border-t border-stone-100">
                      <td className="px-3 py-2 text-xs text-stone-500 tabular-nums">
                        {formatShortDate(e.creadoEn)}
                      </td>
                      <td className="px-3 py-2 text-stone-500">{e.hora}</td>
                      <td className="px-3 py-2 text-stone-500">#{e.lote}</td>
                      <td className="px-3 py-2">
                        <span className="font-medium text-stone-900">{e.nombre}</span>
                        <span className="ml-1.5 text-xs text-stone-400">· {e.pacaCodigo}</span>
                      </td>
                      <td className="px-3 py-2 text-right font-medium text-indigo-800 tabular-nums">
                        +{num.format(e.cantidadPacas)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        +{num.format(e.unidadesAgregadas)}
                      </td>
                      <td className="px-3 py-2 text-right text-stone-600 tabular-nums">
                        {e.costoPaca > 0 ? money.format(e.costoPaca) : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums">
                        {totalCompra > 0 ? money.format(totalCompra) : '—'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot className="border-t border-stone-200 bg-stone-50 font-semibold">
                <tr>
                  <td className="px-3 py-2" colSpan={4}>
                    Total ingresado ({filteredEntries.length}{' '}
                    {filteredEntries.length === 1 ? 'registro' : 'registros'})
                  </td>
                  <td className="px-3 py-2 text-right text-indigo-900 tabular-nums">
                    +{num.format(resumen.pacasIngresadas)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    +{num.format(resumen.unidadesIngresadas)}
                  </td>
                  <td className="px-3 py-2" />
                  <td className="px-3 py-2 text-right tabular-nums">
                    {money.format(resumen.costoCompras)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* 2. Registro detallado de ventas (Caja registradora e importadas) */}
      <div>
        <h3 className="text-base font-semibold text-stone-900">
          2. Registro de ventas (Caja registradora e importadas)
        </h3>
        {filteredRecords.length === 0 ? (
          <p className="mt-2 text-sm text-stone-500">
            No se registraron ventas en este período.
          </p>
        ) : (
          <div className="mt-3 max-h-96 overflow-auto rounded-lg border border-stone-200">
            <table className="w-full min-w-2xl text-left text-sm">
              <thead className="sticky top-0 bg-sky-50 text-sky-950">
                <tr>
                  <th className="px-3 py-2 font-medium">Fecha</th>
                  <th className="px-3 py-2 font-medium">Hora</th>
                  <th className="px-3 py-2 font-medium">Origen</th>
                  <th className="px-3 py-2 font-medium">Tipo</th>
                  <th className="px-3 py-2 font-medium">Producto</th>
                  <th className="px-3 py-2 text-right font-medium">Cant.</th>
                  <th className="px-3 py-2 text-right font-medium">Precio</th>
                  <th className="px-3 py-2 text-right font-medium">Total recibido</th>
                </tr>
              </thead>
              <tbody>
                {[...filteredRecords].reverse().map((r) => (
                  <tr key={r.id} className="border-t border-stone-100">
                    <td className="px-3 py-2 text-xs text-stone-500 tabular-nums">
                      {formatShortDate(r.creadoEn)}
                    </td>
                    <td className="px-3 py-2 text-stone-500">{r.hora}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                          r.origen === 'importado'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-sky-100 text-sky-800'
                        }`}
                      >
                        {r.origen === 'importado' ? 'Importado' : 'Caja'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-xs text-stone-600">
                      {r.tipo === 'paca' ? 'Paca' : 'Unidad'}
                    </td>
                    <td className="px-3 py-2">
                      <span className="font-medium text-stone-900">{r.nombre}</span>
                      <span className="ml-1.5 text-xs text-stone-400">· {r.codigo}</span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{num.format(r.cantidad)}</td>
                    <td className="px-3 py-2 text-right text-stone-600 tabular-nums">
                      {money.format(r.precio)}
                    </td>
                    <td className="px-3 py-2 text-right font-medium text-sky-900 tabular-nums">
                      {money.format(r.cantidad * r.precio)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-stone-200 bg-stone-50 font-semibold">
                <tr>
                  <td className="px-3 py-2" colSpan={5}>
                    Total ({num.format(resumen.totalRegistrosVenta)}{' '}
                    {resumen.totalRegistrosVenta === 1 ? 'venta' : 'ventas'})
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {num.format(resumen.pacasVendidas)}p · {num.format(resumen.unidadesVendidas)}u
                  </td>
                  <td className="px-3 py-2" />
                  <td className="px-3 py-2 text-right text-sky-900 tabular-nums">
                    {money.format(resumen.dineroVendido)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* 3. Resumen agrupado por producto vendido */}
      {ventasAgrupadas.length > 0 && (
        <div>
          <h3 className="text-base font-semibold text-stone-900">
            3. Ventas agrupadas por producto
          </h3>
          <div className="mt-3 overflow-x-auto rounded-lg border border-stone-200">
            <table className="w-full min-w-2xl text-left text-sm">
              <thead className="bg-stone-100 text-stone-700">
                <tr>
                  <th className="px-3 py-2 font-medium">Tipo</th>
                  <th className="px-3 py-2 font-medium">Código</th>
                  <th className="px-3 py-2 font-medium">Referencia</th>
                  <th className="px-3 py-2 text-right font-medium">Cantidad</th>
                  <th className="px-3 py-2 text-right font-medium">Und. descontadas</th>
                  <th className="px-3 py-2 text-right font-medium">Precio prom.</th>
                  <th className="px-3 py-2 text-right font-medium">Total vendido</th>
                </tr>
              </thead>
              <tbody>
                {ventasAgrupadas.map((r) => (
                  <tr key={r.codigo} className="border-t border-stone-100">
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                          r.tipo === 'paca'
                            ? 'bg-sky-100 text-sky-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {r.tipo === 'paca' ? 'Paca' : 'Unidad'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-stone-500">{r.codigo}</td>
                    <td className="px-3 py-2 font-medium text-stone-900">{r.nombre}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num.format(r.cantidad)}</td>
                    <td className="px-3 py-2 text-right text-stone-600 tabular-nums">
                      -{num.format(r.unidadesDescontadas)}
                    </td>
                    <td className="px-3 py-2 text-right text-stone-600 tabular-nums">
                      {money.format(r.cantidad > 0 ? Math.round(r.dinero / r.cantidad) : 0)}
                    </td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums">
                      {money.format(r.dinero)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-stone-200 bg-stone-50 font-semibold">
                <tr>
                  <td className="px-3 py-2" colSpan={3}>
                    Total vendido
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {num.format(resumen.pacasVendidas)}p · {num.format(resumen.unidadesVendidas)}u
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    -{num.format(resumen.unidadesDescontadas)}
                  </td>
                  <td className="px-3 py-2" />
                  <td className="px-3 py-2 text-right text-sky-900 tabular-nums">
                    {money.format(resumen.dineroVendido)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* 4. Balance e inventario restante por paca */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-stone-900">
              4. Inventario restante y balance por paca
            </h3>
            <p className="text-xs text-stone-500">
              Muestra ingresos y ventas del período junto con el inventario restante actual en
              Supabase.
            </p>
          </div>
          {hayMovimientosEnPeriodo && (
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-stone-700">
              <input
                type="checkbox"
                checked={soloConMovimiento}
                onChange={(e) => setSoloConMovimiento(e.target.checked)}
                className="rounded border-stone-300"
              />
              <span>Solo pacas con movimiento en este período</span>
            </label>
          )}
        </div>

        <div className="mt-3 max-h-120 overflow-auto rounded-lg border border-stone-200">
          <table className="w-full min-w-3xl text-left text-sm">
            <thead className="sticky top-0 bg-stone-100 text-stone-700">
              <tr>
                <th className="px-3 py-2 font-medium">Paca</th>
                <th className="px-3 py-2 text-right font-medium">Inicial</th>
                <th className="px-3 py-2 text-right font-medium">Ingresó</th>
                <th className="px-3 py-2 text-right font-medium">Vendió</th>
                <th className="px-3 py-2 text-right font-medium">Rest. pacas</th>
                <th className="px-3 py-2 text-right font-medium">Rest. und</th>
                <th className="px-3 py-2 text-right font-medium">Vendido</th>
                <th className="px-3 py-2 text-right font-medium">Invertido</th>
                <th className="px-3 py-2 text-right font-medium">Balance</th>
              </tr>
            </thead>
            <tbody>
              {balancePacasVisible.map((b) => (
                <tr key={b.codigo} className="border-t border-stone-100">
                  <td className="px-3 py-2">
                    <div className="font-medium text-stone-900">{b.nombre}</div>
                    <div className="text-[11px] text-stone-400">
                      {b.codigo} · {b.unidadesPorPaca} und/paca
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right text-stone-500 tabular-nums">
                    {num.format(b.inicialUnidades)} u
                  </td>
                  <td className="px-3 py-2 text-right font-medium text-indigo-700 tabular-nums">
                    {b.ingresoUnidades > 0
                      ? `+${num.format(b.ingresoPacas)}p (+${num.format(b.ingresoUnidades)}u)`
                      : '—'}
                  </td>
                  <td className="px-3 py-2 text-right text-sky-800 tabular-nums">
                    {b.vendioUnidades > 0 ? `-${num.format(b.vendioUnidades)} u` : '—'}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold text-stone-900 tabular-nums">
                    {num.format(b.restantePacas)}
                  </td>
                  <td className="px-3 py-2 text-right text-stone-700 tabular-nums">
                    {num.format(b.restanteUnidades)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {b.dineroVendido > 0 ? money.format(b.dineroVendido) : '—'}
                  </td>
                  <td className="px-3 py-2 text-right text-stone-600 tabular-nums">
                    {b.costoInvertido > 0 ? money.format(b.costoInvertido) : '—'}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-semibold tabular-nums ${
                      b.balance > 0
                        ? 'text-emerald-700'
                        : b.balance < 0
                          ? 'text-red-700'
                          : 'text-stone-400'
                    }`}
                  >
                    {b.dineroVendido > 0 || b.costoInvertido > 0 ? money.format(b.balance) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-stone-200 bg-stone-50 font-semibold">
              <tr>
                <td className="px-3 py-2">
                  Total ({balancePacasAll.length} pacas en inventario)
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {num.format(totals.initUnits)} u
                </td>
                <td className="px-3 py-2 text-right text-indigo-800 tabular-nums">
                  +{num.format(resumen.unidadesIngresadas)} u
                </td>
                <td className="px-3 py-2 text-right text-sky-900 tabular-nums">
                  -{num.format(resumen.unidadesDescontadas)} u
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {num.format(resumen.inventarioRestantePacas)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {num.format(resumen.inventarioRestanteUnidades)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {money.format(resumen.dineroVendido)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {money.format(resumen.costoCompras)}
                </td>
                <td
                  className={`px-3 py-2 text-right tabular-nums ${
                    resumen.gananciaNeta >= 0 ? 'text-emerald-800' : 'text-red-800'
                  }`}
                >
                  {money.format(resumen.gananciaNeta)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </section>
  )
}
