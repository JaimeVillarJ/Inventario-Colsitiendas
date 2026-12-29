import 'dotenv/config'
import path from 'node:path'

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
  from: string
  to: string
  apiVersion: string
  authDir: string
  isServerless: boolean
  cloudApiConfigured: boolean
}

export const getWhatsAppConfig = (): WhatsAppConfig => {
  const token = process.env.WHATSAPP_TOKEN?.trim() ?? ''
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? ''
  const from = normalizeColombiaPhone(process.env.WHATSAPP_FROM)
  const to = normalizeColombiaPhone(process.env.WHATSAPP_TO)
  const apiVersion = process.env.WHATSAPP_API_VERSION?.trim() || 'v22.0'
  const authDir = process.env.WHATSAPP_AUTH_DIR?.trim()
    ? path.resolve(process.env.WHATSAPP_AUTH_DIR.trim())
    : path.resolve(process.cwd(), '.whatsapp-auth')
  const isServerless = Boolean(process.env.VERCEL)

  return {
    token,
    phoneNumberId,
    from,
    to,
    apiVersion,
    authDir,
    isServerless,
    cloudApiConfigured: Boolean(token && phoneNumberId),
  }
}
