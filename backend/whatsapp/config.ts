import 'dotenv/config'

export const DEFAULT_WHATSAPP_NUMBER = '573143036317'

/** Normaliza un número colombiano (ej. "3143036317" -> "573143036317"). */
export const normalizeColombiaPhone = (raw?: string): string => {
  const digits = (raw ?? '').replace(/\D/g, '')
  if (!digits) return DEFAULT_WHATSAPP_NUMBER
  if (digits.length === 10 && digits.startsWith('3')) return `57${digits}`
  return digits
}

export type WhatsAppConfig = {
  token: string
  phoneNumberId: string
  to: string
  apiVersion: string
  configured: boolean
}

export const getWhatsAppConfig = (): WhatsAppConfig => {
  const token = process.env.WHATSAPP_TOKEN?.trim() ?? ''
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? ''
  const to = normalizeColombiaPhone(process.env.WHATSAPP_TO)
  const apiVersion = process.env.WHATSAPP_API_VERSION?.trim() || 'v22.0'

  return {
    token,
    phoneNumberId,
    to,
    apiVersion,
    configured: Boolean(token && phoneNumberId),
  }
}
