import type { InvoiceBatch, StockEntry } from '../types/Inventario'
import { money, num, resizeImageToBase64 } from '../utils/Inventario'

export const WHATSAPP_ORIGEN = '573143036317'
export const WHATSAPP_DESTINO = '573143036317'
export const WHATSAPP_DESTINO_LABEL = '314 303 6317'

export const formatColombiaPhone = (raw?: string | null): string => {
  const digits = (raw ?? '').replace(/\D/g, '')
  const local = digits.startsWith('57') && digits.length === 12 ? digits.slice(2) : digits
  if (local.length === 10) {
    return `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`
  }
  return local || WHATSAPP_DESTINO_LABEL
}

export type WhatsAppConnectionStatus = {
  provider: 'baileys' | 'cloud_api' | 'none'
  configured: boolean
  connected: boolean
  status: 'disconnected' | 'connecting' | 'qr' | 'connected' | 'error'
  qrDataUrl: string | null
  from: string
  to: string
  connectedPhone: string | null
  connectedName: string | null
  hasSavedSession: boolean
  lastError: string | null
  serverless: boolean
}

export type WhatsAppSendState =
  | { status: 'idle' }
  | {
      status: 'ready'
      lote: number
      batch: InvoiceBatch
      entries: StockEntry[]
      file: File | null
    }
  | {
      status: 'sending'
      lote: number
      batch: InvoiceBatch
      entries: StockEntry[]
      file: File | null
    }
  | {
      status: 'sent'
      lote: number
      from: string
      to: string
      hasImage: boolean
      batch: InvoiceBatch
      entries: StockEntry[]
      file: File | null
    }
  | {
      status: 'not_connected' | 'error'
      lote: number
      message: string
      batch: InvoiceBatch
      entries: StockEntry[]
      file: File | null
    }

export const fetchWhatsAppStatus = async (): Promise<WhatsAppConnectionStatus> => {
  const res = await fetch('/api/whatsapp/estado')
  if (!res.ok) {
    throw new Error(`No se pudo consultar el estado de WhatsApp (HTTP ${res.status}).`)
  }
  return (await res.json()) as WhatsAppConnectionStatus
}

export const connectWhatsApp = async (): Promise<WhatsAppConnectionStatus> => {
  const res = await fetch('/api/whatsapp/conectar', { method: 'POST' })
  if (!res.ok) {
    throw new Error(`No se pudo iniciar la conexión de WhatsApp (HTTP ${res.status}).`)
  }
  return (await res.json()) as WhatsAppConnectionStatus
}

export const disconnectWhatsApp = async (): Promise<WhatsAppConnectionStatus> => {
  const res = await fetch('/api/whatsapp/desconectar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clearAuth: true }),
  })
  if (!res.ok) {
    throw new Error(`No se pudo desconectar WhatsApp (HTTP ${res.status}).`)
  }
  return (await res.json()) as WhatsAppConnectionStatus
}

export const buildInvoiceWhatsAppCaption = (
  batch: InvoiceBatch,
  entries: StockEntry[]
): string => {
  const fecha = new Date().toLocaleDateString('es-CO', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })

  const itemLines = entries.map((e) => {
    const qtyParts: string[] = []
    if (e.cantidadPacas > 0) {
      qtyParts.push(`+${num.format(e.cantidadPacas)} ${e.cantidadPacas === 1 ? 'paca' : 'pacas'}`)
    }
    if (e.unidadesSueltas > 0) {
      qtyParts.push(`+${num.format(e.unidadesSueltas)} und sueltas`)
    }
    const costo =
      e.costoPaca > 0 && e.cantidadPacas > 0
        ? ` · ${money.format(e.cantidadPacas * e.costoPaca)}`
        : ''
    return `• ${e.nombre}: ${qtyParts.join(' y ')} (+${num.format(e.unidadesAgregadas)} und)${costo}`
  })

  const summaryLines = [
    `*Colsitiendas · Reporte de Ingreso #${batch.lote}*`,
    `Fecha: ${fecha} · ${batch.hora}`,
    '',
    '*Productos ingresados:*',
    ...itemLines,
    '',
    '*Resumen total:*',
    `• Pacas: +${num.format(batch.pacas)} ${batch.pacas === 1 ? 'paca' : 'pacas'}`,
    `• Unidades totales: +${num.format(batch.unidades)} und`,
  ]

  if (batch.costoTotal > 0) {
    summaryLines.push(`• Costo total compra: ${money.format(batch.costoTotal)}`)
  }

  return summaryLines.join('\n')
}

export const sendInvoiceWhatsApp = async (params: {
  file: File | null
  batch: InvoiceBatch
  entries: StockEntry[]
  to?: string
}): Promise<
  Exclude<WhatsAppSendState, { status: 'idle' } | { status: 'ready' } | { status: 'sending' }>
> => {
  const { file, batch, entries, to = WHATSAPP_DESTINO } = params
  const caption = buildInvoiceWhatsAppCaption(batch, entries)

  try {
    let base64: string | undefined
    let mimeType: string | undefined
    if (file) {
      const resized = await resizeImageToBase64(file)
      base64 = resized.base64
      mimeType = resized.mimeType
    }

    const res = await fetch('/api/whatsapp/enviar-factura', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64,
        mimeType,
        caption,
        to,
      }),
    })

    const data = (await res.json().catch(() => null)) as {
      ok?: boolean
      configured?: boolean
      connected?: boolean
      from?: string
      to?: string
      hasImage?: boolean
      error?: string
    } | null

    if (res.ok && data?.ok) {
      return {
        status: 'sent',
        lote: batch.lote,
        from: data.from ?? WHATSAPP_ORIGEN,
        to: data.to ?? to,
        hasImage: Boolean(data.hasImage),
        batch,
        entries,
        file,
      }
    }

    if (res.status === 503 || data?.connected === false || data?.configured === false) {
      return {
        status: 'not_connected',
        lote: batch.lote,
        message:
          data?.error ||
          'WhatsApp no está conectado. Vincula el 314 303 6317 con el código QR para enviar al instante.',
        batch,
        entries,
        file,
      }
    }

    return {
      status: 'error',
      lote: batch.lote,
      message: data?.error || `No se pudo enviar por WhatsApp (HTTP ${res.status}).`,
      batch,
      entries,
      file,
    }
  } catch (err) {
    return {
      status: 'error',
      lote: batch.lote,
      message: err instanceof Error ? err.message : 'Error de red al enviar por WhatsApp.',
      batch,
      entries,
      file,
    }
  }
}
