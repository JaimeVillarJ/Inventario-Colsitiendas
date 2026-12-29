import { getWhatsAppConfig, normalizeColombiaPhone } from './config.js'
import { getWhatsAppSessionSnapshot, sendViaWhatsAppSession } from './session.js'

export type SendInvoiceWhatsAppInput = {
  base64?: string
  mimeType?: string
  caption: string
  to?: string
}

export type SendInvoiceWhatsAppResult = {
  ok: true
  provider: 'baileys' | 'cloud_api'
  from: string
  to: string
  messageId: string | null
  hasImage: boolean
}

const MAX_CAPTION_LEN = 1020

const truncateCaption = (text: string): string => {
  const clean = text.trim()
  if (clean.length <= MAX_CAPTION_LEN) return clean
  return `${clean.slice(0, MAX_CAPTION_LEN - 1)}…`
}

const uploadWhatsAppMedia = async (
  base64: string,
  mimeType: string,
  token: string,
  phoneNumberId: string,
  apiVersion: string
): Promise<string> => {
  const buffer = Buffer.from(base64, 'base64')
  const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg'
  const form = new FormData()
  form.append('messaging_product', 'whatsapp')
  form.append('type', mimeType)
  form.append('file', new Blob([buffer], { type: mimeType }), `factura.${ext}`)

  const res = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/media`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: form,
  })

  const data = (await res.json().catch(() => ({}))) as {
    id?: string
    error?: { message?: string }
  }

  if (!res.ok || !data.id) {
    throw new Error(
      data.error?.message || `No se pudo subir la imagen a WhatsApp (HTTP ${res.status}).`
    )
  }

  return data.id
}

const sendViaCloudApi = async (
  input: SendInvoiceWhatsAppInput
): Promise<SendInvoiceWhatsAppResult> => {
  const cfg = getWhatsAppConfig()
  const recipient = normalizeColombiaPhone(input.to ?? cfg.to)
  const caption = truncateCaption(input.caption)
  const base64 = input.base64?.trim()
  const mimeType = input.mimeType?.trim() || 'image/jpeg'

  let messagePayload: Record<string, unknown>
  let hasImage = false

  if (base64) {
    const mediaId = await uploadWhatsAppMedia(
      base64,
      mimeType,
      cfg.token,
      cfg.phoneNumberId,
      cfg.apiVersion
    )
    hasImage = true
    messagePayload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: recipient,
      type: 'image',
      image: {
        id: mediaId,
        caption,
      },
    }
  } else {
    messagePayload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: recipient,
      type: 'text',
      text: {
        body: caption,
      },
    }
  }

  const res = await fetch(
    `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(messagePayload),
    }
  )

  const data = (await res.json().catch(() => ({}))) as {
    messages?: Array<{ id?: string }>
    error?: { message?: string }
  }

  if (!res.ok) {
    throw new Error(
      data.error?.message || `Error enviando mensaje por WhatsApp (HTTP ${res.status}).`
    )
  }

  return {
    ok: true,
    provider: 'cloud_api',
    from: cfg.from,
    to: recipient,
    messageId: data.messages?.[0]?.id ?? null,
    hasImage,
  }
}

export const sendInvoiceToWhatsApp = async (
  input: SendInvoiceWhatsAppInput
): Promise<SendInvoiceWhatsAppResult> => {
  const cfg = getWhatsAppConfig()
  const session = getWhatsAppSessionSnapshot()

  if (session.connected) {
    return sendViaWhatsAppSession(input)
  }

  if (cfg.cloudApiConfigured) {
    return sendViaCloudApi(input)
  }

  throw new Error(
    cfg.isServerless
      ? 'WhatsApp directo por QR requiere el backend local activo (npm run dev:server) o configurar WHATSAPP_TOKEN y WHATSAPP_PHONE_NUMBER_ID en Vercel.'
      : 'WhatsApp aún no está vinculado. Presiona "Conectar WhatsApp" y escanea el código QR desde el 314 303 6317.'
  )
}
