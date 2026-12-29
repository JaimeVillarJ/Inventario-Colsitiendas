import React, { useEffect, useMemo, useRef, useState } from 'react'
import type {
  GeminiInvoiceResponse,
  InvoiceBatch,
  InvoiceDraftRow,
  Paca,
  StockEntry,
} from '../types/Inventario'
import {
  analyzeInvoicePhotoWithGemini,
  ENV_GEMINI_KEY,
  findMatchingPaca,
  GEMINI_KEY_STORAGE,
  guessUnitsPerPack,
  inputClass,
  money,
  num,
  parseInvoiceRawText,
  readStorageText,
  resizeImageToBase64,
  writeStorageText,
} from '../utils/Inventario'
import {
  connectWhatsApp,
  disconnectWhatsApp,
  fetchWhatsAppStatus,
  sendInvoiceWhatsApp,
  WHATSAPP_DESTINO,
  type WhatsAppConnectionStatus,
  type WhatsAppSendState,
} from '../whatsapp/service'
import { WhatsAppConnectionBar, WhatsAppNotice } from '../whatsapp/WhatsAppNotice'

type IngresoFacturaProps = {
  pacas: Paca[]
  sortedPacas: Paca[]
  pacaByCode: Map<string, Paca>
  aliases: Record<string, string>
  entries: StockEntry[]
  invoiceBatches: InvoiceBatch[]
  hasNewPacas: boolean
  onConfirmInvoice: (
    rows: InvoiceDraftRow[]
  ) => Promise<{ error: string } | { error: null; batch: InvoiceBatch; entries: StockEntry[] }>
  onUndoInvoiceBatch: (lote: number) => Promise<string | null> | string | null
  onDownloadUpdatedJson: () => void
}

export const IngresoFactura = ({
  pacas,
  sortedPacas,
  pacaByCode,
  aliases,
  entries,
  invoiceBatches,
  hasNewPacas,
  onConfirmInvoice,
  onUndoInvoiceBatch,
  onDownloadUpdatedJson,
}: IngresoFacturaProps) => {
  const nextDraftRowId = useRef(1)

  const [geminiKey, setGeminiKey] = useState(
    () => ENV_GEMINI_KEY || readStorageText(GEMINI_KEY_STORAGE)
  )
  const [showApiConfig, setShowApiConfig] = useState(false)
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null)
  const [invoicePreviewUrl, setInvoicePreviewUrl] = useState('')
  const [invoiceLoading, setInvoiceLoading] = useState(false)
  const [invoiceError, setInvoiceError] = useState('')
  const [invoiceRows, setInvoiceRows] = useState<InvoiceDraftRow[]>([])
  const [invoiceExpectedCajas, setInvoiceExpectedCajas] = useState<number | null>(null)
  const [invoiceRawText, setInvoiceRawText] = useState('')
  const [savingInvoice, setSavingInvoice] = useState(false)
  const [whatsappState, setWhatsappState] = useState<WhatsAppSendState>({ status: 'idle' })
  const [whatsappConn, setWhatsappConn] = useState<WhatsAppConnectionStatus | null>(null)
  const [whatsappConnBusy, setWhatsappConnBusy] = useState(false)
  const [whatsappConnError, setWhatsappConnError] = useState('')
  const [invoiceFilesByLote, setInvoiceFilesByLote] = useState<Record<number, File>>({})

  const refreshWhatsAppStatus = async () => {
    try {
      const next = await fetchWhatsAppStatus()
      setWhatsappConn(next)
      setWhatsappConnError('')
    } catch (err) {
      setWhatsappConnError(
        err instanceof Error ? err.message : 'No se pudo consultar el estado de WhatsApp.'
      )
    }
  }

  useEffect(() => {
    let active = true
    fetchWhatsAppStatus()
      .then((next) => {
        if (!active) return
        setWhatsappConn(next)
        setWhatsappConnError('')
      })
      .catch((err: unknown) => {
        if (!active) return
        setWhatsappConnError(
          err instanceof Error ? err.message : 'No se pudo consultar el estado de WhatsApp.'
        )
      })
    return () => {
      active = false
    }
  }, [])

  const shouldPollWhatsApp =
    whatsappConn?.status === 'connecting' || whatsappConn?.status === 'qr'

  useEffect(() => {
    if (!shouldPollWhatsApp) return
    let active = true
    const timer = window.setInterval(() => {
      fetchWhatsAppStatus()
        .then((next) => {
          if (!active) return
          setWhatsappConn(next)
          setWhatsappConnError('')
        })
        .catch((err: unknown) => {
          if (!active) return
          setWhatsappConnError(
            err instanceof Error ? err.message : 'No se pudo consultar el estado de WhatsApp.'
          )
        })
    }, 2500)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [shouldPollWhatsApp])

  const handleConnectWhatsApp = async () => {
    if (whatsappConnBusy) return
    setWhatsappConnBusy(true)
    setWhatsappConnError('')
    try {
      const next = await connectWhatsApp()
      setWhatsappConn(next)
    } catch (err) {
      setWhatsappConnError(
        err instanceof Error ? err.message : 'No se pudo iniciar la conexión con WhatsApp.'
      )
    } finally {
      setWhatsappConnBusy(false)
    }
  }

  const handleDisconnectWhatsApp = async () => {
    if (whatsappConnBusy) return
    setWhatsappConnBusy(true)
    setWhatsappConnError('')
    try {
      const next = await disconnectWhatsApp()
      setWhatsappConn(next)
    } catch (err) {
      setWhatsappConnError(
        err instanceof Error ? err.message : 'No se pudo desvincular WhatsApp.'
      )
    } finally {
      setWhatsappConnBusy(false)
    }
  }

  const handleSendBatchWhatsApp = async (
    batch: InvoiceBatch,
    batchEntries: StockEntry[],
    file: File | null
  ) => {
    setWhatsappState({
      status: 'sending',
      lote: batch.lote,
      batch,
      entries: batchEntries,
      file,
    })
    const nextState = await sendInvoiceWhatsApp({
      file,
      batch,
      entries: batchEntries,
      to: WHATSAPP_DESTINO,
    })
    setWhatsappState(nextState)
    if (nextState.status === 'not_connected') {
      void refreshWhatsAppStatus()
    }
  }

  // Libera la vista previa de la foto anterior cuando cambia
  useEffect(() => {
    return () => {
      if (invoicePreviewUrl) URL.revokeObjectURL(invoicePreviewUrl)
    }
  }, [invoicePreviewUrl])

  const entriesByLote = useMemo(() => {
    const map = new Map<number, StockEntry[]>()
    entries.forEach((e) => {
      const list = map.get(e.lote) ?? []
      list.push(e)
      map.set(e.lote, list)
    })
    return map
  }, [entries])

  // Resumen en vivo de la factura por confirmar
  const invoiceSummary = useMemo(() => {
    let listas = 0
    let pacasLeidas = 0
    let pacasAAgregar = 0
    let unidadesAAgregar = 0
    let costoTotal = 0
    let nuevas = 0

    invoiceRows.forEach((r) => {
      const cant = Number.isInteger(r.cantidadPacas) && r.cantidadPacas >= 0 ? r.cantidadPacas : 0
      const sueltas =
        Number.isInteger(r.unidadesSueltas) && r.unidadesSueltas >= 0 ? r.unidadesSueltas : 0
      pacasLeidas += cant
      if (r.accion === 'omitir' || (cant === 0 && sueltas === 0)) return

      let undPorPaca: number
      if (r.accion === 'crear') {
        if (!r.nuevoNombre.trim() || r.nuevoUnidadesPorPaca < 1) return
        undPorPaca = r.nuevoUnidadesPorPaca
        nuevas++
      } else {
        const paca = pacaByCode.get(r.accion)
        if (!paca) return
        undPorPaca = paca.unidadesPorPaca
      }

      listas++
      pacasAAgregar += cant
      unidadesAAgregar += cant * undPorPaca + sueltas
      if (r.costoPaca > 0) costoTotal += cant * r.costoPaca
    })

    return { listas, pacasLeidas, pacasAAgregar, unidadesAAgregar, costoTotal, nuevas }
  }, [invoiceRows, pacaByCode])

  const buildDraftRows = (parsed: GeminiInvoiceResponse): InvoiceDraftRow[] => {
    return (parsed.items ?? []).map((it) => {
      const nombreFactura = (it.nombreFactura ?? '').trim()
      const cantidadPacas = Math.max(0, Math.round(Number(it.cantidadPacas) || 0))
      const unidadesSueltas = Math.max(0, Math.round(Number(it.unidadesSueltas) || 0))
      const costoPaca = Number(it.costoPaca) > 0 ? Math.round(Number(it.costoPaca)) : NaN
      const { paca, coincidencia } = findMatchingPaca(
        nombreFactura,
        pacas,
        aliases,
        it.pacaCodigoSugerido
      )
      const undPorPaca =
        it.unidadesPorPacaEstimado && it.unidadesPorPacaEstimado >= 2
          ? Math.round(it.unidadesPorPacaEstimado)
          : guessUnitsPerPack(nombreFactura)

      return {
        id: nextDraftRowId.current++,
        nombreFactura,
        cantidadPacas,
        unidadesSueltas,
        costoPaca,
        accion: paca ? paca.codigo : 'omitir',
        coincidencia,
        nuevoNombre: nombreFactura || 'PACA NUEVA',
        nuevoUnidadesPorPaca: undPorPaca,
        nuevoPrecioVenta: Number.isNaN(costoPaca) ? 0 : costoPaca,
      }
    })
  }

  const analyzeInvoiceFile = async (file: File) => {
    setInvoiceError('')
    setInvoiceLoading(true)
    try {
      const { base64, mimeType } = await resizeImageToBase64(file)
      const parsed = await analyzeInvoicePhotoWithGemini(geminiKey, base64, mimeType, pacas)
      const draft = buildDraftRows(parsed)
      if (draft.length === 0) {
        setInvoiceError('No se encontraron productos en la foto. Intenta con mejor luz o más cerca.')
      }
      setInvoiceExpectedCajas(
        typeof parsed.totalCajasFactura === 'number' ? parsed.totalCajasFactura : null
      )
      setInvoiceRows(draft)
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Ocurrió un error al analizar la foto de la factura.'
      if (/api key|api_key/i.test(msg)) setShowApiConfig(true)
      setInvoiceError(msg)
    } finally {
      setInvoiceLoading(false)
    }
  }

  const onInvoicePhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setInvoiceError('')
    setInvoiceExpectedCajas(null)
    setInvoiceRows([])
    setInvoicePreviewUrl(URL.createObjectURL(file))
    setInvoiceFile(file)
    void analyzeInvoiceFile(file)
  }

  const parsePastedInvoice = () => {
    if (!invoiceRawText.trim()) return
    setInvoiceError('')
    const parsed = parseInvoiceRawText(invoiceRawText)
    const draft = buildDraftRows(parsed)
    if (draft.length === 0) {
      setInvoiceError(
        'No pude detectar líneas con "CANT. N" o "C:N U:0". Verifica el texto pegado o agrega filas manualmente.'
      )
      return
    }
    setInvoiceExpectedCajas(
      typeof parsed.totalCajasFactura === 'number' ? parsed.totalCajasFactura : null
    )
    setInvoiceRows(draft)
  }

  const addManualInvoiceRow = () => {
    const firstPaca = sortedPacas[0]
    setInvoiceError('')
    setInvoiceRows((prev) => [
      ...prev,
      {
        id: nextDraftRowId.current++,
        nombreFactura: '',
        cantidadPacas: 1,
        unidadesSueltas: 0,
        costoPaca: NaN,
        accion: firstPaca ? firstPaca.codigo : 'crear',
        coincidencia: 'manual',
        nuevoNombre: '',
        nuevoUnidadesPorPaca: 24,
        nuevoPrecioVenta: 0,
      },
    ])
  }

  const updateInvoiceRow = (id: number, patch: Partial<InvoiceDraftRow>) => {
    setInvoiceRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  const removeInvoiceRow = (id: number) => {
    setInvoiceRows((prev) => prev.filter((r) => r.id !== id))
  }

  const clearInvoiceDraft = () => {
    setInvoicePreviewUrl('')
    setInvoiceFile(null)
    setInvoiceRows([])
    setInvoiceExpectedCajas(null)
    setInvoiceRawText('')
    setInvoiceError('')
  }

  const handleConfirm = async () => {
    if (savingInvoice) return
    const fileToSend = invoiceFile
    setSavingInvoice(true)
    try {
      const result = await onConfirmInvoice(invoiceRows)
      if (result.error !== null) {
        setInvoiceError(result.error)
        return
      }
      clearInvoiceDraft()
      if (fileToSend) {
        setInvoiceFilesByLote((prev) => ({ ...prev, [result.batch.lote]: fileToSend }))
      }
      setWhatsappState({
        status: 'ready',
        lote: result.batch.lote,
        batch: result.batch,
        entries: result.entries,
        file: fileToSend,
      })
    } finally {
      setSavingInvoice(false)
    }
  }

  const handleUndo = async (lote: number) => {
    if (savingInvoice) return
    setSavingInvoice(true)
    try {
      const err = await onUndoInvoiceBatch(lote)
      setInvoiceError(err ?? '')
      if (!err) {
        setInvoiceFilesByLote((prev) => {
          if (!(lote in prev)) return prev
          const next = { ...prev }
          delete next[lote]
          return next
        })
      }
    } finally {
      setSavingInvoice(false)
    }
  }

  return (
    <section
      aria-label="Agregar inventario desde factura"
      className="rounded-xl border border-t-4 border-stone-200 border-t-indigo-500 bg-white p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Agregar inventario por foto de factura</h2>
          <p className="mt-1 text-sm text-stone-600">
            Sube o toma la foto de la factura/tirilla de pedido. Se ignorará el bloque{' '}
            <strong>CONSOLIDADO DE PEDIDO</strong> y podrás revisar o asignar cada paca antes de
            sumarla al inventario.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowApiConfig((v) => !v)}
            className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
          >
            {geminiKey ? 'API Key configurada ✓' : 'Configurar API Key (Gemini)'}
          </button>
          {hasNewPacas && (
            <button
              type="button"
              onClick={onDownloadUpdatedJson}
              className="rounded-md border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-800 hover:bg-indigo-100"
            >
              Descargar inventario.json
            </button>
          )}
        </div>
      </div>

      {showApiConfig && (
        <div className="mt-3 rounded-lg border border-stone-200 bg-stone-50 p-3 text-sm">
          <label htmlFor="gemini-key" className="block font-medium text-stone-700">
            Gemini API Key (se guarda solo en este navegador)
          </label>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <input
              id="gemini-key"
              type="password"
              autoComplete="off"
              placeholder="AIza..."
              value={geminiKey}
              onChange={(e) => {
                setGeminiKey(e.target.value)
                writeStorageText(GEMINI_KEY_STORAGE, e.target.value.trim())
                setInvoiceError('')
              }}
              className={`${inputClass} max-w-md font-mono text-xs`}
            />
            {geminiKey && (
              <button
                type="button"
                onClick={() => {
                  setGeminiKey('')
                  writeStorageText(GEMINI_KEY_STORAGE, '')
                }}
                className="text-xs text-red-700 hover:underline"
              >
                Borrar clave
              </button>
            )}
          </div>
          <p className="mt-1 text-xs text-stone-500">
            Crea una clave gratuita en aistudio.google.com/apikey o define{' '}
            <code>VITE_GEMINI_API_KEY</code> en tu archivo <code>.env</code>.
          </p>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label className="cursor-pointer rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
          <span>{invoiceLoading ? 'Leyendo factura…' : '📷 Subir / tomar foto de factura'}</span>
          <input
            type="file"
            accept="image/*"
            capture="environment"
            disabled={invoiceLoading}
            onChange={onInvoicePhoto}
            className="hidden"
          />
        </label>

        {invoiceFile && invoiceRows.length === 0 && (
          <button
            type="button"
            onClick={() => void analyzeInvoiceFile(invoiceFile)}
            disabled={invoiceLoading}
            className="rounded-md border border-indigo-600 bg-indigo-50 px-3 py-2 text-sm font-medium text-indigo-800 hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {invoiceLoading ? 'Leyendo…' : '✨ Leer foto con IA'}
          </button>
        )}

        <button
          type="button"
          onClick={addManualInvoiceRow}
          className="rounded-md border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50"
        >
          + Agregar fila manual
        </button>

        {(invoiceRows.length > 0 || invoicePreviewUrl) && (
          <button
            type="button"
            onClick={clearInvoiceDraft}
            className="text-sm text-stone-600 hover:underline"
          >
            Limpiar
          </button>
        )}
      </div>

      {/* Alternativa sin API key: pegar texto copiado con Google Lens */}
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer select-none text-xs font-medium text-stone-600 hover:text-stone-900">
          ¿Sin API key? Pegar texto copiado de la factura (ej. con Google Lens)
        </summary>
        <div className="mt-2 space-y-2">
          <textarea
            rows={4}
            value={invoiceRawText}
            onChange={(e) => setInvoiceRawText(e.target.value)}
            placeholder={
              'FIN CONSOLIDADO DE PEDIDO\nC:4 U:0 _______________ QUATRO X12 CJ*1*1500ml\n4 X $44800 T $179.200\nCANT. 4 _______________ AGUILA LATA CJ*1*330ml\n4 X $64000 T $256.000'
            }
            className={`${inputClass} font-mono text-xs`}
          />
          <button
            type="button"
            onClick={parsePastedInvoice}
            className="rounded-md border border-indigo-600 bg-white px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-50"
          >
            Leer texto pegado
          </button>
        </div>
      </details>

      {invoiceError && (
        <p role="alert" className="mt-3 rounded-md bg-red-50 p-2.5 text-sm text-red-800">
          {invoiceError}
        </p>
      )}

      <WhatsAppConnectionBar
        connection={whatsappConn}
        connectingAction={whatsappConnBusy}
        connectionError={whatsappConnError}
        onConnect={() => void handleConnectWhatsApp()}
        onDisconnect={() => void handleDisconnectWhatsApp()}
        onRefresh={() => void refreshWhatsAppStatus()}
      />

      <WhatsAppNotice
        state={whatsappState}
        connected={Boolean(whatsappConn?.connected)}
        onSendNow={() => {
          if (whatsappState.status === 'idle' || whatsappState.status === 'sending') return
          void handleSendBatchWhatsApp(
            whatsappState.batch,
            whatsappState.entries,
            whatsappState.file
          )
        }}
        onConnect={() => void handleConnectWhatsApp()}
        onDismiss={() => setWhatsappState({ status: 'idle' })}
      />

      {invoiceLoading && (
        <p className="mt-3 text-sm text-indigo-700">
          Analizando la foto de la factura y cruzando con tu inventario…
        </p>
      )}

      {(invoiceRows.length > 0 || invoicePreviewUrl) && !invoiceLoading && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[14rem_1fr]">
          {invoicePreviewUrl && (
            <div className="rounded-lg border border-stone-200 bg-stone-50 p-2">
              <img
                src={invoicePreviewUrl}
                alt="Vista previa de la factura"
                className="max-h-96 w-full rounded object-contain"
              />
            </div>
          )}

          <div className={invoicePreviewUrl ? '' : 'lg:col-span-2'}>
            {invoiceRows.length > 0 && (
              <>
                <div
                  aria-live="polite"
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm"
                >
                  <span className="font-medium">
                    {invoiceSummary.listas} de {invoiceRows.length} filas listas para ingresar
                  </span>
                  <span className="text-stone-600">
                    +{num.format(invoiceSummary.pacasAAgregar)} pacas (
                    {num.format(invoiceSummary.unidadesAAgregar)} und)
                    {invoiceSummary.costoTotal > 0
                      ? ` · compra ${money.format(invoiceSummary.costoTotal)}`
                      : ''}
                  </span>
                  {invoiceSummary.nuevas > 0 && (
                    <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-xs font-medium text-indigo-800">
                      {invoiceSummary.nuevas}{' '}
                      {invoiceSummary.nuevas === 1 ? 'paca nueva' : 'pacas nuevas'}
                    </span>
                  )}
                </div>

                {invoiceExpectedCajas !== null && (
                  <p
                    className={`mt-2 rounded-md p-2 text-xs ${
                      invoiceExpectedCajas === invoiceSummary.pacasLeidas
                        ? 'bg-emerald-50 text-emerald-800'
                        : 'bg-amber-50 text-amber-900'
                    }`}
                  >
                    {invoiceExpectedCajas === invoiceSummary.pacasLeidas
                      ? `Verificación OK: las líneas suman ${invoiceSummary.pacasLeidas} cajas (coincide con el total de la factura).`
                      : `Ojo: la factura indica ${invoiceExpectedCajas} cajas, pero las líneas detectadas suman ${invoiceSummary.pacasLeidas}. Revisa si falta algún producto o ajusta las cantidades.`}
                  </p>
                )}

                <div className="mt-3 max-h-96 overflow-auto rounded-lg border border-stone-200">
                  <table className="w-full min-w-2xl text-left text-sm">
                    <thead className="sticky top-0 bg-stone-50 text-stone-600">
                      <tr>
                        <th className="px-3 py-2 font-medium">En factura</th>
                        <th className="w-24 px-3 py-2 text-right font-medium">Pacas</th>
                        <th className="px-3 py-2 font-medium">Asignar en inventario</th>
                        <th className="w-32 px-3 py-2 text-right font-medium">Costo/paca</th>
                        <th className="w-12 px-2 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {invoiceRows.map((row) => {
                        const paca = pacaByCode.get(row.accion)
                        const undPorPaca =
                          row.accion === 'crear'
                            ? row.nuevoUnidadesPorPaca
                            : paca?.unidadesPorPaca ?? 0
                        const unidades = row.cantidadPacas * undPorPaca + row.unidadesSueltas
                        return (
                          <tr key={row.id} className="border-t border-stone-100 align-top">
                            <td className="px-3 py-2">
                              <div className="font-medium">
                                {row.nombreFactura || (
                                  <span className="text-stone-400">Ingreso manual</span>
                                )}
                              </div>
                              {row.unidadesSueltas > 0 && (
                                <div className="text-xs text-stone-500">
                                  +{row.unidadesSueltas} und sueltas
                                </div>
                              )}
                              {row.coincidencia &&
                                row.accion !== 'omitir' &&
                                row.accion !== 'crear' && (
                                  <span className="mt-1 inline-block rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                                    Cruce por {row.coincidencia}
                                  </span>
                                )}
                              {row.accion === 'omitir' && (
                                <span className="mt-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                                  No encontrado (elige una paca o créala)
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2">
                              <input
                                type="number"
                                min={0}
                                step={1}
                                aria-label="Cantidad de pacas"
                                value={row.cantidadPacas}
                                onChange={(e) =>
                                  updateInvoiceRow(row.id, {
                                    cantidadPacas: Math.max(
                                      0,
                                      Math.round(Number(e.target.value) || 0)
                                    ),
                                  })
                                }
                                className={`${inputClass} py-1 text-right tabular-nums`}
                              />
                              {unidades > 0 && (
                                <div className="mt-1 text-right text-[11px] text-stone-500">
                                  +{num.format(unidades)} und
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2">
                              <select
                                aria-label="Paca del inventario"
                                value={row.accion}
                                onChange={(e) =>
                                  updateInvoiceRow(row.id, {
                                    accion: e.target.value,
                                    coincidencia: 'manual',
                                  })
                                }
                                className={`${inputClass} py-1.5 text-xs`}
                              >
                                <option value="omitir">— Omitir esta fila —</option>
                                <option value="crear">
                                  + Crear como paca nueva en el catálogo
                                </option>
                                {sortedPacas.map((p) => (
                                  <option key={p.codigo} value={p.codigo}>
                                    {p.nombre} ({p.unidadesPorPaca} und)
                                  </option>
                                ))}
                              </select>

                              {row.accion === 'crear' && (
                                <div className="mt-2 grid gap-2 rounded-md bg-indigo-50 p-2 text-xs sm:grid-cols-3">
                                  <label className="block sm:col-span-3">
                                    <span className="text-[11px] text-stone-600">
                                      Nombre de la nueva paca
                                    </span>
                                    <input
                                      type="text"
                                      value={row.nuevoNombre}
                                      onChange={(e) =>
                                        updateInvoiceRow(row.id, { nuevoNombre: e.target.value })
                                      }
                                      className={`${inputClass} mt-0.5 py-1 text-xs`}
                                    />
                                  </label>
                                  <label className="block">
                                    <span className="text-[11px] text-stone-600">Und / paca</span>
                                    <input
                                      type="number"
                                      min={1}
                                      value={row.nuevoUnidadesPorPaca}
                                      onChange={(e) =>
                                        updateInvoiceRow(row.id, {
                                          nuevoUnidadesPorPaca: Math.max(
                                            1,
                                            Math.round(Number(e.target.value) || 1)
                                          ),
                                        })
                                      }
                                      className={`${inputClass} mt-0.5 py-1 text-xs`}
                                    />
                                  </label>
                                  <label className="block sm:col-span-2">
                                    <span className="text-[11px] text-stone-600">
                                      Precio de venta de la paca (COP)
                                    </span>
                                    <input
                                      type="number"
                                      min={0}
                                      step={100}
                                      value={row.nuevoPrecioVenta}
                                      onChange={(e) =>
                                        updateInvoiceRow(row.id, {
                                          nuevoPrecioVenta: Math.max(
                                            0,
                                            Number(e.target.value) || 0
                                          ),
                                        })
                                      }
                                      className={`${inputClass} mt-0.5 py-1 text-xs`}
                                    />
                                  </label>
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2">
                              <input
                                type="number"
                                min={0}
                                step={100}
                                placeholder="Opcional"
                                aria-label="Costo por paca"
                                value={Number.isNaN(row.costoPaca) ? '' : row.costoPaca}
                                onChange={(e) =>
                                  updateInvoiceRow(row.id, {
                                    costoPaca:
                                      e.target.value.trim() === ''
                                        ? NaN
                                        : Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                className={`${inputClass} py-1 text-right tabular-nums`}
                              />
                            </td>
                            <td className="px-2 py-2 text-right">
                              <button
                                type="button"
                                onClick={() => removeInvoiceRow(row.id)}
                                className="text-xs text-red-700 hover:underline"
                              >
                                Quitar
                              </button>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>

                <button
                  type="button"
                  onClick={() => void handleConfirm()}
                  disabled={invoiceSummary.listas === 0 || savingInvoice}
                  className="mt-3 rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {savingInvoice
                    ? 'Guardando en Supabase…'
                    : `Agregar ${num.format(invoiceSummary.pacasAAgregar)} ${invoiceSummary.pacasAAgregar === 1 ? 'paca' : 'pacas'} al inventario`}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {invoiceBatches.length > 0 && (
        <div className="mt-5 border-t border-stone-200 pt-4">
          <h3 className="text-sm font-semibold">Ingresos de inventario realizados</h3>
          <ul className="mt-3 space-y-3 text-sm">
            {[...invoiceBatches].reverse().map((b) => {
              const items = entriesByLote.get(b.lote) ?? []
              return (
                <li
                  key={b.lote}
                  className="rounded-lg border border-stone-200 bg-stone-50/70 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-semibold text-stone-900">Ingreso #{b.lote}</span>
                      <span className="text-xs text-stone-500">· {b.hora}</span>
                      <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-xs font-medium text-indigo-800">
                        +{num.format(b.pacas)} {b.pacas === 1 ? 'paca' : 'pacas'} (+
                        {num.format(b.unidades)} und)
                      </span>
                      {b.costoTotal > 0 && (
                        <span className="text-xs font-medium text-stone-700 tabular-nums">
                          · {money.format(b.costoTotal)}
                        </span>
                      )}
                      {b.pacasNuevas.length > 0 && (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-medium text-emerald-800">
                          {b.pacasNuevas.length}{' '}
                          {b.pacasNuevas.length === 1 ? 'paca nueva' : 'pacas nuevas'}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!invoiceFilesByLote[b.lote] && (
                        <label className="cursor-pointer rounded border border-stone-300 bg-white px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100">
                          <span>📷 Adjuntar factura</span>
                          <input
                            type="file"
                            accept="image/*"
                            capture="environment"
                            onChange={(e) => {
                              const picked = e.target.files?.[0]
                              e.target.value = ''
                              if (!picked) return
                              setInvoiceFilesByLote((prev) => ({ ...prev, [b.lote]: picked }))
                            }}
                            className="hidden"
                          />
                        </label>
                      )}
                      {invoiceFilesByLote[b.lote] && (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                          Factura lista
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={
                          whatsappState.status === 'sending' && whatsappState.lote === b.lote
                        }
                        onClick={() =>
                          void handleSendBatchWhatsApp(
                            b,
                            items,
                            invoiceFilesByLote[b.lote] ?? null
                          )
                        }
                        className="rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {whatsappState.status === 'sending' && whatsappState.lote === b.lote
                          ? 'Enviando…'
                          : 'Enviar por WhatsApp'}
                      </button>
                      <button
                        type="button"
                        disabled={savingInvoice}
                        onClick={() => void handleUndo(b.lote)}
                        className="text-xs font-medium text-red-700 hover:underline disabled:opacity-50"
                      >
                        Deshacer ingreso
                      </button>
                    </div>
                  </div>

                  {items.length > 0 && (
                    <ul className="mt-2 divide-y divide-stone-200/80 rounded-md border border-stone-200 bg-white">
                      {items.map((e) => {
                        const qtyParts: string[] = []
                        if (e.cantidadPacas > 0) {
                          qtyParts.push(
                            `+${num.format(e.cantidadPacas)} ${e.cantidadPacas === 1 ? 'paca' : 'pacas'}`
                          )
                        }
                        if (e.unidadesSueltas > 0) {
                          qtyParts.push(
                            `+${num.format(e.unidadesSueltas)} und ${e.unidadesSueltas === 1 ? 'suelta' : 'sueltas'}`
                          )
                        }
                        return (
                          <li
                            key={e.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <span className="font-medium text-stone-900">{e.nombre}</span>
                              <span className="ml-1.5 text-stone-400">· {e.pacaCodigo}</span>
                              {b.pacasNuevas.includes(e.pacaCodigo) && (
                                <span className="ml-1.5 rounded bg-emerald-100 px-1 py-0.5 text-[10px] font-medium text-emerald-800">
                                  Nueva
                                </span>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-2 tabular-nums">
                              <span className="font-semibold text-indigo-800">
                                {qtyParts.join(' · ')}
                              </span>
                              <span className="text-stone-500">
                                (+{num.format(e.unidadesAgregadas)} und)
                              </span>
                              {e.costoPaca > 0 && e.cantidadPacas > 0 && (
                                <span className="text-stone-600">
                                  · {money.format(e.cantidadPacas * e.costoPaca)}
                                </span>
                              )}
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </section>
  )
}
