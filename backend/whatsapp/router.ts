import { Router } from 'express'
import { getWhatsAppConfig, normalizeColombiaPhone } from './config.js'
import { sendInvoiceToWhatsApp } from './service.js'
import {
  connectWhatsAppSession,
  disconnectWhatsAppSession,
  getWhatsAppSessionSnapshot,
} from './session.js'

export const whatsappRouter = Router()

const buildStatusResponse = () => {
  const cfg = getWhatsAppConfig()
  const session = getWhatsAppSessionSnapshot()
  const provider = session.connected
    ? 'baileys'
    : cfg.cloudApiConfigured
      ? 'cloud_api'
      : 'none'
  const ready = session.connected || cfg.cloudApiConfigured

  return {
    provider,
    configured: ready,
    connected: ready,
    status: session.connected ? 'connected' : cfg.cloudApiConfigured ? 'connected' : session.status,
    qrDataUrl: session.qrDataUrl,
    from: session.connectedPhone ?? cfg.from,
    to: cfg.to,
    connectedPhone: session.connectedPhone,
    connectedName: session.connectedName,
    hasSavedSession: session.hasSavedSession,
    lastError: session.lastError,
    serverless: cfg.isServerless,
  }
}

/**
 * GET /api/whatsapp/estado
 * Devuelve el estado de conexión directa (QR / vinculado) y los números origen/destino.
 */
whatsappRouter.get('/estado', (_req, res) => {
  return res.json(buildStatusResponse())
})

/**
 * POST /api/whatsapp/conectar
 * Inicia la sesión directa de WhatsApp Web (Baileys) y genera el código QR para escanear con el 3143036317.
 */
whatsappRouter.post('/conectar', async (_req, res) => {
  await connectWhatsAppSession()
  return res.json(buildStatusResponse())
})

/**
 * POST /api/whatsapp/desconectar
 * Cierra la sesión actual de WhatsApp. Si clearAuth=true, borra la sesión guardada para vincular de nuevo.
 */
whatsappRouter.post('/desconectar', async (req, res) => {
  const body = req.body as Partial<{ clearAuth?: boolean }> | undefined
  await disconnectWhatsAppSession(Boolean(body?.clearAuth ?? true))
  return res.json(buildStatusResponse())
})

/**
 * POST /api/whatsapp/enviar-factura
 * Envía directamente la foto de la factura (base64) y el reporte del ingreso sin copiar ni pegar.
 */
whatsappRouter.post('/enviar-factura', async (req, res) => {
  const status = buildStatusResponse()
  if (!status.connected) {
    return res.status(503).json({
      configured: false,
      connected: false,
      to: status.to,
      from: status.from,
      error: status.serverless
        ? 'El envío directo por QR necesita el servidor backend activo (npm run dev:server) o credenciales Cloud API.'
        : 'WhatsApp no está conectado todavía. Presiona "Conectar WhatsApp" y escanea el código QR desde el 314 303 6317.',
    })
  }

  const body = req.body as Partial<{
    base64?: string
    mimeType?: string
    caption?: string
    to?: string
  }>

  const caption = body?.caption?.trim() || 'Nuevo ingreso de inventario registrado en Colsitiendas.'
  const to = body?.to ? normalizeColombiaPhone(body.to) : status.to

  try {
    const result = await sendInvoiceToWhatsApp({
      base64: body?.base64,
      mimeType: body?.mimeType,
      caption,
      to,
    })
    return res.status(200).json(result)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error al enviar la factura por WhatsApp.'
    console.error('Error en POST /api/whatsapp/enviar-factura:', message)
    return res.status(502).json({
      configured: true,
      connected: true,
      to,
      error: message,
    })
  }
})
