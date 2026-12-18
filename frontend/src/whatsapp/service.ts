import type { InvoiceBatch, StockEntry } from '../types/Inventario'
import { money, num, resizeImageToBase64 } from '../utils/Inventario'

export const WHATSAPP_DESTINO = '573143036317'
export const WHATSAPP_DESTINO_LABEL = '314 303 6317'

export type WhatsAppSendState =
  | { status: 'idle' }
  | { status: 'sending'; lote: number }
  | { status: 'sent'; lote: number; to: string; hasImage: boolean }
  | {
      status: 'not_configured' | 'error'
      lote: number
      message: string
      caption: string
      file: File | null
    }

export const buildInvoiceWhatsAppCaption = (
  batch: InvoiceBatch,
  entries: StockEntry[]
): string => {
  const lines = [
    `*Colsitiendas · Ingreso #${batch.lote}* (${batch.hora})`,
    ...entries.map((e) => {
      const qtyParts: string[] = []
      if (e.cantidadPacas > 0) {
        qtyParts.push(`+${num.format(e.cantidadPacas)} ${e.cantidadPacas === 1 ? 'paca' : 'pacas'}`)
      }
      if (e.unidadesSueltas > 0) {
        qtyParts.push(`+${num.format(e.unidadesSueltas)} und`)
      }
      const costo =
        e.costoPaca > 0 && e.cantidadPacas > 0
          ? ` · ${money.format(e.cantidadPacas * e.costoPaca)}`
          : ''
      return `• ${e.nombre}: ${qtyParts.join(' ')} (+${num.format(e.unidadesAgregadas)} und)${costo}`
    }),
    `Total: +${num.format(batch.pacas)} ${batch.pacas === 1 ? 'paca' : 'pacas'} (+${num.format(batch.unidades)} und)${
      batch.costoTotal > 0 ? ` · Compra ${money.format(batch.costoTotal)}` : ''
    }`,
  ]
  return lines.join('\n')
}

export const sendInvoiceWhatsApp = async (params: {
  file: File | null
  batch: InvoiceBatch
  entries: StockEntry[]
}): Promise<Exclude<WhatsAppSendState, { status: 'idle' } | { status: 'sending' }>> => {
  const { file, batch, entries } = params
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
        to: WHATSAPP_DESTINO,
      }),
    })

    const data = (await res.json().catch(() => null)) as {
      ok?: boolean
      configured?: boolean
      to?: string
      hasImage?: boolean
      error?: string
    } | null

    if (res.ok && data?.ok) {
      return {
        status: 'sent',
        lote: batch.lote,
        to: data.to ?? WHATSAPP_DESTINO,
        hasImage: Boolean(data.hasImage),
      }
    }

    if (res.status === 503 || data?.configured === false) {
      return {
        status: 'not_configured',
        lote: batch.lote,
        message:
          data?.error ||
          'Falta configurar WHATSAPP_TOKEN y WHATSAPP_PHONE_NUMBER_ID en .env / Vercel para el envío automático.',
        caption,
        file,
      }
    }

    return {
      status: 'error',
      lote: batch.lote,
      message: data?.error || `No se pudo enviar por WhatsApp (HTTP ${res.status}).`,
      caption,
      file,
    }
  } catch (err) {
    return {
      status: 'error',
      lote: batch.lote,
      message: err instanceof Error ? err.message : 'Error de red al enviar por WhatsApp.',
      caption,
      file,
    }
  }
}

/**
 * Respaldo manual: en móvil intenta compartir la foto + texto con Web Share API;
 * en escritorio abre WhatsApp Web hacia el 314 303 6317 con el resumen prellenado.
 */
export const openWhatsAppFallback = async (caption: string, file: File | null) => {
  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean
  }

  if (file && typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({
        title: 'Factura Colsitiendas',
        text: caption,
        files: [file],
      })
      return
    } catch {
      // Si el usuario cancela o el navegador lo bloquea, continuar con wa.me
    }
  }

  const url = `https://wa.me/${WHATSAPP_DESTINO}?text=${encodeURIComponent(caption)}`
  window.open(url, '_blank', 'noopener,noreferrer')
}
