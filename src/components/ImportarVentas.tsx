import React, { useMemo, useState } from 'react'
import type {
  CatalogItem,
  ImportAnalysis,
  ImportBatch,
  ImportEstado,
  ImportRow,
} from '../types/Inventario'
import {
  ESTADO_LABEL,
  HEADERS,
  inputClass,
  money,
  normCode,
  normName,
  num,
  parseDelimited,
  parseNumber,
} from '../utils/Inventario'

type ImportarVentasProps = {
  catalog: CatalogItem[]
  stock: Record<string, number>
  imports: ImportBatch[]
  onImportRows: (analysis: ImportAnalysis) => Promise<string | null> | string | null
  onUndoImport: (lote: number) => Promise<void> | void
}

export const ImportarVentas = ({
  catalog,
  stock,
  imports,
  onImportRows,
  onUndoImport,
}: ImportarVentasProps) => {
  const [importText, setImportText] = useState('')
  const [importFileError, setImportFileError] = useState('')
  const [importing, setImporting] = useState(false)

  // Índices para cruzar la tabla importada: por código y por nombre (sin tildes ni espacios extra)
  const importLookup = useMemo(() => {
    const byCodeN = new Map<string, CatalogItem>()
    const byNameN = new Map<string, CatalogItem[]>()
    catalog.forEach((c) => {
      const code = normCode(c.codigo)
      if (code && !byCodeN.has(code)) byCodeN.set(code, c)
      const name = normName(c.nombre)
      byNameN.set(name, [...(byNameN.get(name) ?? []), c])
    })
    return { byCodeN, byNameN }
  }, [catalog])

  // Revisión en vivo de la tabla pegada: qué filas se pueden importar y cuáles no
  const analysis = useMemo<ImportAnalysis>(() => {
    const vacio: ImportAnalysis = { error: '', rows: [], firma: '', repetidaDe: null }
    const text = importText.replace(/^\uFEFF/, '').replace(/^[\r\n]+/, '')
    if (text.trim() === '') return vacio

    const firstLine = text.split(/\r?\n/, 1)[0]
    const count = (ch: string) => firstLine.split(ch).length - 1
    const delim = count('\t') > 0 ? '\t' : count(';') > count(',') ? ';' : ','
    const table = parseDelimited(text, delim)
    if (table.length === 0) return vacio

    const headers = table[0].map(normName)
    const col = (key: keyof typeof HEADERS) => headers.findIndex((h) => HEADERS[key].includes(h))
    const iCant = col('cantidad')
    const iCod = col('codigo')
    const iNom = col('nombre')
    const iPre = col('precio')
    const iVen = col('venta')
    if (iCant < 0 || (iCod < 0 && iNom < 0)) {
      return {
        ...vacio,
        error:
          'No encontré las columnas «cantidad» y «referencia» (o «articulo») en la primera fila. Copia la tabla incluyendo los encabezados.',
      }
    }

    const firma = normName(text)
    const left = { ...stock }
    const rows: ImportRow[] = []

    table.slice(1).forEach((cells) => {
      const get = (i: number) => (i >= 0 ? (cells[i] ?? '').trim() : '')
      const codigoHoja = get(iCod)
      const nombreHoja = get(iNom)
      if (!codigoHoja && !nombreHoja) return

      const cantidad = parseNumber(get(iCant))
      const precioHoja = parseNumber(get(iPre))
      const ventaHoja = parseNumber(get(iVen))
      const avisos: string[] = []

      let item: CatalogItem | undefined
      let coincidencia: ImportRow['coincidencia']
      let ambiguo = false
      const porCodigo = codigoHoja ? importLookup.byCodeN.get(normCode(codigoHoja)) : undefined
      if (porCodigo) {
        item = porCodigo
        coincidencia = 'código'
      } else if (nombreHoja) {
        const candidatos = importLookup.byNameN.get(normName(nombreHoja)) ?? []
        if (candidatos.length === 1) {
          item = candidatos[0]
          coincidencia = 'nombre'
        } else if (candidatos.length > 1) {
          ambiguo = true
        }
      }

      let estado: ImportEstado = 'ok'
      let precio = precioHoja
      let unidadesDescontadas = 0

      if (!item) {
        estado = ambiguo ? 'ambiguo' : 'sin_coincidencia'
      } else {
        precio = precioHoja > 0 ? precioHoja : item.precio
        if (!Number.isInteger(cantidad) || cantidad < 1) {
          estado = 'cantidad_invalida'
        } else {
          unidadesDescontadas =
            item.tipo === 'paca' ? cantidad * item.paca.unidadesPorPaca : cantidad
          const disponible = left[item.paca.codigo] ?? 0
          if (unidadesDescontadas > disponible) {
            estado = 'sin_inventario'
          } else {
            left[item.paca.codigo] = disponible - unidadesDescontadas
          }
          if (precioHoja > 0 && precioHoja !== item.precio) {
            avisos.push(
              `Precio del Sheet ${money.format(precioHoja)} distinto al del catálogo (${money.format(item.precio)}); se usa el del Sheet.`
            )
          }
          if (!Number.isNaN(ventaHoja) && Math.abs(ventaHoja - cantidad * precio) > 1) {
            avisos.push(
              `La venta del Sheet (${money.format(ventaHoja)}) no coincide con cantidad × precio (${money.format(cantidad * precio)}).`
            )
          }
        }
      }

      rows.push({
        fila: rows.length + 1,
        cantidad,
        codigoHoja,
        nombreHoja,
        precioHoja,
        ventaHoja,
        item,
        coincidencia,
        estado,
        precio,
        unidadesDescontadas,
        avisos,
      })
    })

    const repetida = imports.find((b) => b.firma === firma)
    return { error: '', rows, firma, repetidaDe: repetida ? repetida.lote : null }
  }, [importText, importLookup, stock, imports])

  const importSummary = useMemo(() => {
    const listas = analysis.rows.filter((r) => r.estado === 'ok')
    return {
      listas: listas.length,
      problemas: analysis.rows.length - listas.length,
      pacas: listas.filter((r) => r.item?.tipo === 'paca').reduce((s, r) => s + r.cantidad, 0),
      unidades: listas.filter((r) => r.item?.tipo === 'unidad').reduce((s, r) => s + r.cantidad, 0),
      dinero: listas.reduce((s, r) => s + r.cantidad * r.precio, 0),
    }
  }, [analysis])

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImportFileError('')
    file
      .text()
      .then(setImportText)
      .catch(() => setImportFileError('No se pudo leer el archivo.'))
  }

  const handleImport = async () => {
    if (importSummary.listas === 0 || importing) return
    setImporting(true)
    setImportFileError('')
    try {
      const err = await onImportRows(analysis)
      if (err) {
        setImportFileError(err)
        return
      }
      setImportText('')
    } finally {
      setImporting(false)
    }
  }

  return (
    <section
      aria-label="Importar informe de ventas"
      className="rounded-xl border border-t-4 border-stone-200 border-t-emerald-500 bg-white p-5"
    >
      <h2 className="text-lg font-semibold">Importar informe de ventas</h2>
      <p className="mt-1 text-sm text-stone-600">
        En Google Sheets selecciona la tabla <strong>con la fila de encabezados</strong> (cantidad,
        referencia, articulo, precio, venta), cópiala y pégala aquí, o sube el archivo descargado
        como CSV. Cada fila se busca por código y, si no aparece, por nombre; las que coinciden se
        descuentan del inventario como ventas.
      </p>

      <label htmlFor="importar" className="mt-4 block text-sm font-medium text-stone-700">
        Tabla del informe
      </label>
      <textarea
        id="importar"
        rows={6}
        spellCheck={false}
        value={importText}
        onChange={(e) => setImportText(e.target.value)}
        placeholder={
          'cantidad\treferencia\tarticulo\ttipoiva\tprecio\tventa\n2,000\t7707007200466\tAZUCAR BLANCO MAYAGUEZ X 2500 GR\t5% de IVA\t10.700\t21.400'
        }
        className={`${inputClass} mt-1 font-mono text-xs`}
      />

      <div className="mt-2 flex flex-wrap items-center gap-3">
        <input
          type="file"
          accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
          onChange={onFile}
          aria-label="Subir archivo CSV"
          className="text-sm file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-stone-300 file:bg-white file:px-3 file:py-2 file:text-sm file:font-medium file:text-stone-700 hover:file:bg-stone-50"
        />
        {importText !== '' && (
          <button
            type="button"
            onClick={() => setImportText('')}
            className="text-sm text-stone-600 hover:underline"
          >
            Limpiar
          </button>
        )}
      </div>

      {importFileError && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {importFileError}
        </p>
      )}
      {analysis.error && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {analysis.error}
        </p>
      )}

      {analysis.rows.length > 0 && (
        <div className="mt-4">
          <div aria-live="polite" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span className="font-medium">
              {importSummary.listas} de {analysis.rows.length} filas listas para importar
            </span>
            <span className="text-stone-600">
              {num.format(importSummary.pacas)} pacas · {num.format(importSummary.unidades)} und ·{' '}
              {money.format(importSummary.dinero)}
            </span>
            {importSummary.problemas > 0 && (
              <span className="text-red-700">
                {importSummary.problemas} con problemas (no se importan)
              </span>
            )}
          </div>

          {analysis.repetidaDe !== null && (
            <p className="mt-2 rounded-md bg-amber-50 p-2 text-sm text-amber-900">
              Esta tabla ya se importó (importación #{analysis.repetidaDe}). Importarla otra vez
              descontaría esas ventas por segunda vez.
            </p>
          )}

          <div className="mt-3 max-h-96 overflow-auto rounded-lg border border-stone-200">
            <table className="w-full min-w-xl text-left text-sm">
              <thead className="sticky top-0 bg-stone-50 text-stone-600">
                <tr>
                  <th className="px-3 py-2 font-medium">#</th>
                  <th className="px-3 py-2 font-medium">Estado</th>
                  <th className="px-3 py-2 text-right font-medium">Cant.</th>
                  <th className="px-3 py-2 font-medium">Código</th>
                  <th className="px-3 py-2 font-medium">Artículo (Sheet)</th>
                  <th className="px-3 py-2 font-medium">En el inventario</th>
                  <th className="px-3 py-2 text-right font-medium">Precio</th>
                  <th className="px-3 py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {analysis.rows.map((r) => (
                  <tr key={r.fila} className="border-t border-stone-100 align-top">
                    <td className="px-3 py-1.5 text-stone-400">{r.fila}</td>
                    <td className="px-3 py-1.5">
                      <span
                        className={`whitespace-nowrap rounded px-1.5 py-0.5 font-medium ${ESTADO_LABEL[r.estado].clase}`}
                      >
                        {ESTADO_LABEL[r.estado].texto}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      {Number.isNaN(r.cantidad) ? '—' : num.format(r.cantidad)}
                    </td>
                    <td className="px-3 py-1.5 text-stone-500">{r.codigoHoja || '—'}</td>
                    <td className="px-3 py-1.5">{r.nombreHoja || '—'}</td>
                    <td className="px-3 py-1.5">
                      {r.item ? (
                        <>
                          <span
                            className={`mr-1.5 rounded px-1.5 py-0.5 font-medium ${
                              r.item.tipo === 'paca'
                                ? 'bg-sky-100 text-sky-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {r.item.tipo === 'paca' ? 'Paca' : 'Unidad'}
                          </span>
                          <span className="text-stone-500">por {r.coincidencia}</span>
                          {normName(r.item.nombre) !== normName(r.nombreHoja) && (
                            <div className="mt-0.5">{r.item.nombre}</div>
                          )}
                          {r.item.tipo === 'unidad' && (
                            <div className="mt-0.5 text-stone-500">de {r.item.paca.nombre}</div>
                          )}
                        </>
                      ) : (
                        <span className="text-stone-400">—</span>
                      )}
                      {r.avisos.map((a) => (
                        <div key={a} className="mt-0.5 text-[11px] text-amber-800">
                          {a}
                        </div>
                      ))}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      {Number.isNaN(r.precio) ? '—' : money.format(r.precio)}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      {Number.isNaN(r.cantidad) || Number.isNaN(r.precio)
                        ? '—'
                        : money.format(r.cantidad * r.precio)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <button
            type="button"
            onClick={() => void handleImport()}
            disabled={importSummary.listas === 0 || importing}
            className="mt-3 rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {importing
              ? 'Guardando en Supabase…'
              : analysis.repetidaDe !== null
                ? 'Importar de todos modos'
                : `Importar ${importSummary.listas} ${importSummary.listas === 1 ? 'fila' : 'filas'}`}
          </button>
        </div>
      )}

      {imports.length > 0 && (
        <div className="mt-5 border-t border-stone-200 pt-4">
          <h3 className="text-sm font-semibold">Importaciones realizadas</h3>
          <ul className="mt-2 space-y-1 text-sm">
            {imports.map((b) => (
              <li key={b.lote} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  #{b.lote} · {b.hora} · {b.filas}{' '}
                  {b.filas === 1 ? 'fila importada' : 'filas importadas'} · {money.format(b.dinero)}
                  {b.omitidas > 0 ? ` · ${b.omitidas} omitidas` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => onUndoImport(b.lote)}
                  className="text-red-700 hover:underline"
                >
                  Deshacer importación
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
