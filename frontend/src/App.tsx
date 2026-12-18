import { useEffect, useMemo, useState } from 'react'
import { CajaRegistradora } from './components/CajaRegistradora'
import { Header } from './components/Header'
import { ImportarVentas } from './components/ImportarVentas'
import { InformeVentas } from './components/InformeVentas'
import { IngresoFactura } from './components/IngresoFacturas'
import { InventarioPacas } from './components/InventarioPacas'
import { ResumenCards } from './components/ResumenCards'
import type {
  CatalogItem,
  Database,
  ImportAnalysis,
  ImportBatch,
  InvoiceBatch,
  InvoiceDraftRow,
  Paca,
  ReportSummary,
  SaleRecord,
  SeccionId,
  StockEntry,
  TotalsSummary,
} from './types/Inventario'
import {
  ALIAS_STORAGE_KEY,
  DB_URL,
  findDuplicateCodes,
  nextUniqueCode,
  norm,
  normName,
  num,
  readStorageJson,
  writeStorageJson,
} from './utils/Inventario'

type RawStockEntry = Omit<StockEntry, 'costoPaca'> & { costoPaca: number | null }

type InventarioApiPayload = {
  pacas: Paca[]
  records?: SaleRecord[]
  entries?: RawStockEntry[]
  imports?: ImportBatch[]
  invoiceBatches?: InvoiceBatch[]
  aliases?: Record<string, string>
}

const normalizeEntry = (e: RawStockEntry): StockEntry => ({
  ...e,
  costoPaca: e.costoPaca === null || e.costoPaca === undefined ? NaN : Number(e.costoPaca),
})

const parseApiError = async (res: Response, fallback: string): Promise<string> => {
  const data = (await res.json().catch(() => null)) as { error?: string } | null
  return data?.error || `${fallback} (HTTP ${res.status})`
}

type InventarioSnapshot = {
  db: Database
  records: SaleRecord[]
  entries: StockEntry[]
  imports: ImportBatch[]
  invoiceBatches: InvoiceBatch[]
  aliases: Record<string, string> | null
}

const fetchInventarioSnapshot = async (signal?: AbortSignal): Promise<InventarioSnapshot> => {
  const res = await fetch(DB_URL, { signal })
  if (!res.ok) {
    throw new Error(await parseApiError(res, `No se pudo cargar ${DB_URL}`))
  }
  const data = (await res.json()) as InventarioApiPayload
  const dbData: Database = { pacas: Array.isArray(data.pacas) ? data.pacas : [] }
  const dup = findDuplicateCodes(dbData)
  if (dup.length > 0) {
    throw new Error(`Hay códigos repetidos en el inventario: ${dup.join(', ')}.`)
  }

  return {
    db: dbData,
    records: Array.isArray(data.records) ? data.records : [],
    entries: Array.isArray(data.entries) ? data.entries.map(normalizeEntry) : [],
    imports: Array.isArray(data.imports) ? data.imports : [],
    invoiceBatches: Array.isArray(data.invoiceBatches) ? data.invoiceBatches : [],
    aliases: data.aliases && typeof data.aliases === 'object' ? data.aliases : null,
  }
}

export const App = () => {
  const [db, setDb] = useState<Database | null>(null)
  const [loadError, setLoadError] = useState('')
  const [syncError, setSyncError] = useState('')

  const [activeSection, setActiveSection] = useState<SeccionId>('caja')
  const [resetSignal, setResetSignal] = useState(0)

  const [records, setRecords] = useState<SaleRecord[]>([])
  const [entries, setEntries] = useState<StockEntry[]>([])
  const [imports, setImports] = useState<ImportBatch[]>([])
  const [invoiceBatches, setInvoiceBatches] = useState<InvoiceBatch[]>([])
  const [aliases, setAliases] = useState<Record<string, string>>(() =>
    readStorageJson<Record<string, string>>(ALIAS_STORAGE_KEY, {})
  )

  /* ------------------- Carga inicial desde Supabase ------------------ */

  const applySnapshot = (snapshot: InventarioSnapshot) => {
    setDb(snapshot.db)
    setRecords(snapshot.records)
    setEntries(snapshot.entries)
    setImports(snapshot.imports)
    setInvoiceBatches(snapshot.invoiceBatches)

    if (snapshot.aliases) {
      const merged = {
        ...readStorageJson<Record<string, string>>(ALIAS_STORAGE_KEY, {}),
        ...snapshot.aliases,
      }
      setAliases(merged)
      writeStorageJson(ALIAS_STORAGE_KEY, merged)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    fetchInventarioSnapshot(controller.signal)
      .then((snapshot) => {
        applySnapshot(snapshot)
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        const msg = err instanceof Error ? err.message : `No se pudo cargar ${DB_URL}.`
        setLoadError(msg)
      })
    return () => controller.abort()
  }, [])

  /* ----------------------------- Derivados --------------------------- */

  const catalog = useMemo<CatalogItem[]>(() => {
    if (!db) return []
    return db.pacas.flatMap((p) => [
      {
        tipo: 'paca' as const,
        codigo: p.codigo,
        nombre: p.nombre,
        precio: p.precio,
        precioEstimado: p.precioEstimado,
        paca: p,
        texto: norm(`${p.codigo} ${p.nombre}`),
      },
      ...p.unidades.map((u) => ({
        tipo: 'unidad' as const,
        codigo: u.codigo,
        nombre: u.nombre,
        precio: u.precio,
        precioEstimado: u.precioEstimado,
        paca: p,
        texto: norm(`${u.codigo} ${u.nombre}`),
      })),
    ])
  }, [db])

  const byCode = useMemo(() => new Map(catalog.map((c) => [c.codigo, c] as const)), [catalog])

  const pacaByCode = useMemo(
    () => new Map(db?.pacas.map((p) => [p.codigo, p] as const) ?? []),
    [db]
  )

  const sortedPacas = useMemo(
    () => (db ? [...db.pacas].sort((a, b) => a.nombre.localeCompare(b.nombre)) : []),
    [db]
  )

  const baseStock = useMemo(() => {
    const base: Record<string, number> = {}
    db?.pacas.forEach((p) => {
      base[p.codigo] = p.stockInicialPacas * p.unidadesPorPaca + (p.stockInicialUnidades ?? 0)
    })
    return base
  }, [db])

  const addedByPaca = useMemo(() => {
    const map: Record<string, { pacas: number; unidades: number }> = {}
    entries.forEach((e) => {
      const prev = map[e.pacaCodigo] ?? { pacas: 0, unidades: 0 }
      map[e.pacaCodigo] = {
        pacas: prev.pacas + e.cantidadPacas,
        unidades: prev.unidades + e.unidadesAgregadas,
      }
    })
    return map
  }, [entries])

  const stock = useMemo(() => {
    const left = { ...baseStock }
    entries.forEach((e) => {
      left[e.pacaCodigo] = (left[e.pacaCodigo] ?? 0) + e.unidadesAgregadas
    })
    records.forEach((r) => {
      left[r.pacaCodigo] = (left[r.pacaCodigo] ?? 0) - r.unidadesDescontadas
    })
    return left
  }, [baseStock, entries, records])

  const totals = useMemo<TotalsSummary>(() => {
    if (!db) {
      return {
        packs: 0,
        units: 0,
        initPacks: 0,
        initUnits: 0,
        addedPacks: 0,
        addedUnits: 0,
        costoEntradas: 0,
      }
    }
    const packs = db.pacas.reduce(
      (s, p) => s + Math.floor((stock[p.codigo] ?? 0) / p.unidadesPorPaca),
      0
    )
    const units = db.pacas.reduce((s, p) => s + (stock[p.codigo] ?? 0), 0)
    const initPacks = db.pacas.reduce((s, p) => s + p.stockInicialPacas, 0)
    const initUnits = db.pacas.reduce((s, p) => s + (baseStock[p.codigo] ?? 0), 0)
    const addedPacks = entries.reduce((s, e) => s + e.cantidadPacas, 0)
    const addedUnits = entries.reduce((s, e) => s + e.unidadesAgregadas, 0)
    const costoEntradas = entries.reduce(
      (s, e) => s + (e.costoPaca > 0 ? e.cantidadPacas * e.costoPaca : 0),
      0
    )
    return { packs, units, initPacks, initUnits, addedPacks, addedUnits, costoEntradas }
  }, [db, stock, baseStock, entries])

  const report = useMemo<ReportSummary>(() => {
    const map = new Map<
      string,
      { tipo: SaleRecord['tipo']; codigo: string; nombre: string; cantidad: number; dinero: number }
    >()
    records.forEach((r) => {
      const prev = map.get(r.codigo) ?? {
        tipo: r.tipo,
        codigo: r.codigo,
        nombre: r.nombre,
        cantidad: 0,
        dinero: 0,
      }
      prev.cantidad += r.cantidad
      prev.dinero += r.cantidad * r.precio
      map.set(r.codigo, prev)
    })
    const rows = Array.from(map.values()).sort((a, b) =>
      a.tipo === b.tipo ? a.nombre.localeCompare(b.nombre) : a.tipo === 'paca' ? -1 : 1
    )
    const pacasVendidas = rows.filter((r) => r.tipo === 'paca').reduce((s, r) => s + r.cantidad, 0)
    const unidadesVendidas = rows
      .filter((r) => r.tipo === 'unidad')
      .reduce((s, r) => s + r.cantidad, 0)
    const dinero = rows.reduce((s, r) => s + r.dinero, 0)
    const unidadesDescontadas = records.reduce((s, r) => s + r.unidadesDescontadas, 0)
    return { rows, pacasVendidas, unidadesVendidas, dinero, unidadesDescontadas }
  }, [records])

  const hasNewPacas = useMemo(
    () => invoiceBatches.some((b) => b.pacasNuevas.length > 0),
    [invoiceBatches]
  )

  /* ----------------------------- Acciones ---------------------------- */

  const handleAddSale = async (item: CatalogItem, qty: number): Promise<string | null> => {
    const unidadesDescontadas = item.tipo === 'paca' ? qty * item.paca.unidadesPorPaca : qty
    const disponible = stock[item.paca.codigo] ?? 0
    if (unidadesDescontadas > disponible) {
      const pacasDisp = num.format(Math.floor(disponible / item.paca.unidadesPorPaca))
      return `No hay suficiente inventario en "${item.paca.nombre}". Disponible: ${pacasDisp} pacas (${num.format(disponible)} und).`
    }

    const hora = new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })
    try {
      const res = await fetch('/api/inventario/ventas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hora,
          tipo: item.tipo,
          codigo: item.codigo,
          nombre: item.nombre,
          cantidad: qty,
          precio: item.precio,
          pacaCodigo: item.paca.codigo,
          unidadesDescontadas,
          origen: 'manual',
        }),
      })
      if (!res.ok) {
        return await parseApiError(res, 'No se pudo guardar la venta en Supabase')
      }
      const created = (await res.json()) as SaleRecord
      setSyncError('')
      setRecords((prev) => [...prev, created])
      return null
    } catch (err) {
      return err instanceof Error ? err.message : 'Error de red al guardar la venta.'
    }
  }

  const handleRemoveRecord = async (id: number) => {
    try {
      const res = await fetch(`/api/inventario/ventas/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        setSyncError(await parseApiError(res, 'No se pudo quitar la venta de Supabase'))
        return
      }
      setSyncError('')
      setRecords((r) => r.filter((x) => x.id !== id))
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Error de red al quitar la venta.')
    }
  }

  const handleImportRows = async (analysis: ImportAnalysis): Promise<string | null> => {
    const hora = new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })
    const rowsToSave = analysis.rows
      .filter((r): r is typeof r & { item: CatalogItem } => r.estado === 'ok' && Boolean(r.item))
      .map((r) => ({
        tipo: r.item.tipo,
        codigo: r.item.codigo,
        nombre: r.item.nombre,
        cantidad: r.cantidad,
        precio: r.precio,
        pacaCodigo: r.item.paca.codigo,
        unidadesDescontadas: r.unidadesDescontadas,
      }))

    if (rowsToSave.length === 0) return null

    try {
      const res = await fetch('/api/inventario/importaciones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hora,
          omitidas: analysis.rows.length - rowsToSave.length,
          firma: analysis.firma,
          rows: rowsToSave,
        }),
      })
      if (!res.ok) {
        return await parseApiError(res, 'No se pudo guardar la importación en Supabase')
      }
      const saved = (await res.json()) as { batch: ImportBatch; records: SaleRecord[] }
      setSyncError('')
      setRecords((prev) => [...prev, ...saved.records])
      setImports((prev) => [...prev, saved.batch])
      return null
    } catch (err) {
      return err instanceof Error ? err.message : 'Error de red al guardar la importación.'
    }
  }

  const handleUndoImport = async (lote: number) => {
    try {
      const res = await fetch(`/api/inventario/importaciones/${lote}`, { method: 'DELETE' })
      if (!res.ok) {
        setSyncError(await parseApiError(res, 'No se pudo deshacer la importación en Supabase'))
        return
      }
      setSyncError('')
      setRecords((r) => r.filter((x) => x.lote !== lote))
      setImports((b) => b.filter((x) => x.lote !== lote))
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Error de red al deshacer la importación.')
    }
  }

  const handleConfirmInvoice = async (
    draftRows: InvoiceDraftRow[]
  ): Promise<
    { error: string } | { error: null; batch: InvoiceBatch; entries: StockEntry[] }
  > => {
    if (!db) return { error: 'Inventario no cargado.' }
    const hora = new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })

    const usedCodes = new Set<string>()
    db.pacas.forEach((p) => {
      usedCodes.add(p.codigo)
      p.unidades.forEach((u) => usedCodes.add(u.codigo))
    })

    const newPacas: Paca[] = []
    const entriesPayload: Array<{
      pacaCodigo: string
      nombre: string
      cantidadPacas: number
      unidadesSueltas: number
      unidadesPorPaca: number
      unidadesAgregadas: number
      costoPaca: number | null
      origen: 'factura' | 'manual'
    }> = []
    const learnedAliases: Record<string, string> = {}

    for (const row of draftRows) {
      const cant =
        Number.isInteger(row.cantidadPacas) && row.cantidadPacas >= 0 ? row.cantidadPacas : 0
      const sueltas =
        Number.isInteger(row.unidadesSueltas) && row.unidadesSueltas >= 0 ? row.unidadesSueltas : 0
      if (row.accion === 'omitir' || (cant === 0 && sueltas === 0)) continue

      let targetPaca: Paca | undefined

      if (row.accion === 'crear') {
        const nombre = row.nuevoNombre.trim().toUpperCase()
        const undPorPaca = Math.max(1, Math.round(row.nuevoUnidadesPorPaca || 1))
        if (!nombre) continue
        const precioPaca = Math.max(0, Math.round(row.nuevoPrecioVenta || 0))
        const precioUnidad = precioPaca > 0 ? Math.ceil(precioPaca / undPorPaca / 100) * 100 : 0

        const pacaCode = nextUniqueCode('P', usedCodes)
        const unitCode = nextUniqueCode('U', usedCodes)

        targetPaca = {
          codigo: pacaCode,
          nombre,
          precio: precioPaca,
          unidadesPorPaca: undPorPaca,
          stockInicialPacas: 0,
          precioEstimado: precioPaca === 0,
          nota: 'Creada desde factura de compra.',
          unidades: [
            {
              codigo: unitCode,
              nombre: `${nombre} (UNIDAD)`,
              precio: precioUnidad,
              precioEstimado: true,
            },
          ],
        }
        newPacas.push(targetPaca)
      } else {
        targetPaca = pacaByCode.get(row.accion)
      }

      if (!targetPaca) continue

      const unidadesAgregadas = cant * targetPaca.unidadesPorPaca + sueltas
      if (unidadesAgregadas <= 0) continue

      if (row.nombreFactura.trim()) {
        learnedAliases[normName(row.nombreFactura)] = targetPaca.codigo
      }

      entriesPayload.push({
        pacaCodigo: targetPaca.codigo,
        nombre: targetPaca.nombre,
        cantidadPacas: cant,
        unidadesSueltas: sueltas,
        unidadesPorPaca: targetPaca.unidadesPorPaca,
        unidadesAgregadas,
        costoPaca: Number.isNaN(row.costoPaca) || row.costoPaca <= 0 ? null : row.costoPaca,
        origen: row.nombreFactura.trim() ? 'factura' : 'manual',
      })
    }

    if (entriesPayload.length === 0) {
      return { error: 'No hay filas válidas seleccionadas para agregar al inventario.' }
    }

    try {
      const res = await fetch('/api/inventario/ingresos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hora,
          newPacas,
          entries: entriesPayload,
          aliases: learnedAliases,
        }),
      })
      if (!res.ok) {
        return { error: await parseApiError(res, 'No se pudo guardar el ingreso en Supabase') }
      }

      const saved = (await res.json()) as {
        batch: InvoiceBatch
        entries: RawStockEntry[]
        newPacas: Paca[]
      }

      setSyncError('')
      if (saved.newPacas.length > 0) {
        setDb((prev) => (prev ? { ...prev, pacas: [...prev.pacas, ...saved.newPacas] } : prev))
      }

      if (Object.keys(learnedAliases).length > 0) {
        const nextAliases = { ...aliases, ...learnedAliases }
        setAliases(nextAliases)
        writeStorageJson(ALIAS_STORAGE_KEY, nextAliases)
      }

      const normalizedEntries = saved.entries.map(normalizeEntry)
      setEntries((prev) => [...prev, ...normalizedEntries])
      setInvoiceBatches((prev) => [...prev, saved.batch])
      return { error: null, batch: saved.batch, entries: normalizedEntries }
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : 'Error de red al guardar el ingreso.',
      }
    }
  }

  const handleUndoInvoiceBatch = async (lote: number): Promise<string | null> => {
    try {
      const res = await fetch(`/api/inventario/ingresos/${lote}`, { method: 'DELETE' })
      if (!res.ok) {
        return await parseApiError(res, 'No se pudo deshacer el ingreso en Supabase')
      }
      const data = (await res.json()) as { removedPacas?: string[] }
      const removable = new Set(data.removedPacas ?? [])

      setSyncError('')
      setEntries((prev) => prev.filter((e) => e.lote !== lote))
      setInvoiceBatches((prev) => prev.filter((b) => b.lote !== lote))

      if (removable.size > 0) {
        setDb((prev) =>
          prev ? { ...prev, pacas: prev.pacas.filter((p) => !removable.has(p.codigo)) } : prev
        )
      }
      return null
    } catch (err) {
      return err instanceof Error ? err.message : 'Error de red al deshacer el ingreso.'
    }
  }

  const handleDownloadUpdatedJson = () => {
    if (!db) return
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'inventario.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleResetAll = async () => {
    const confirmed = window.confirm(
      '¿Seguro que deseas reiniciar todas las ventas e ingresos guardados en Supabase? Esta acción no se puede deshacer.'
    )
    if (!confirmed) return

    try {
      const res = await fetch('/api/inventario/reiniciar', { method: 'POST' })
      if (!res.ok) {
        setSyncError(await parseApiError(res, 'No se pudo reiniciar el inventario en Supabase'))
        return
      }
      setSyncError('')
      const snapshot = await fetchInventarioSnapshot()
      applySnapshot(snapshot)
      setResetSignal((n) => n + 1)
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Error de red al reiniciar.')
    }
  }

  /* ------------------------------ Estados ---------------------------- */

  if (loadError) {
    return (
      <div className="min-h-screen bg-stone-100 p-8">
        <p
          role="alert"
          className="mx-auto max-w-xl rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          {loadError} Verifica que el backend esté corriendo (<code>npm run dev:server</code>) y que{' '}
          <code>DATABASE_URL</code> esté configurada en <code>.env</code>.
        </p>
      </div>
    )
  }

  if (!db) {
    return (
      <div className="min-h-screen bg-stone-100 p-8 text-center text-sm text-stone-600">
        Cargando inventario desde Supabase…
      </div>
    )
  }

  /* ------------------------------- Vista ----------------------------- */

  return (
    <div className="min-h-screen bg-stone-100 p-4 text-stone-900 sm:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <Header
          activeSection={activeSection}
          onSelectSection={setActiveSection}
          onResetAll={handleResetAll}
          counts={{
            registros: records.length,
            pacas: db.pacas.length,
            ingresosFactura: invoiceBatches.length,
            importaciones: imports.length,
          }}
        />

        {syncError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            <span>{syncError}</span>
            <button
              type="button"
              onClick={() => setSyncError('')}
              className="text-xs font-medium text-red-700 hover:underline"
            >
              Cerrar
            </button>
          </div>
        )}

        <ResumenCards totals={totals} report={report} recordsCount={records.length} />

        <main>
          <div className={activeSection === 'caja' ? 'block' : 'hidden'}>
            <CajaRegistradora
              key={resetSignal}
              catalog={catalog}
              byCode={byCode}
              stock={stock}
              records={records}
              onAddSale={handleAddSale}
              onRemoveRecord={handleRemoveRecord}
            />
          </div>

          <div className={activeSection === 'inventario' ? 'block' : 'hidden'}>
            <InventarioPacas pacas={db.pacas} stock={stock} addedByPaca={addedByPaca} />
          </div>

          <div className={activeSection === 'factura' ? 'block' : 'hidden'}>
            <IngresoFactura
              key={resetSignal}
              pacas={db.pacas}
              sortedPacas={sortedPacas}
              pacaByCode={pacaByCode}
              aliases={aliases}
              entries={entries}
              invoiceBatches={invoiceBatches}
              hasNewPacas={hasNewPacas}
              onConfirmInvoice={handleConfirmInvoice}
              onUndoInvoiceBatch={handleUndoInvoiceBatch}
              onDownloadUpdatedJson={handleDownloadUpdatedJson}
            />
          </div>

          <div className={activeSection === 'importar' ? 'block' : 'hidden'}>
            <ImportarVentas
              key={resetSignal}
              catalog={catalog}
              stock={stock}
              imports={imports}
              onImportRows={handleImportRows}
              onUndoImport={handleUndoImport}
            />
          </div>

          <div className={activeSection === 'informe' ? 'block' : 'hidden'}>
            <InformeVentas
              pacas={db.pacas}
              records={records}
              entries={entries}
              baseStock={baseStock}
              stock={stock}
              totals={totals}
            />
          </div>
        </main>
      </div>
    </div>
  )
}

export default App
