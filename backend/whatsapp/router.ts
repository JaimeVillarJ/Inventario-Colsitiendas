import { Router } from 'express'
import { getWhatsAppConfig, normalizeColombiaPhone } from './config.js'
import { sendInvoiceToWhatsApp } from './service.js'

export const whatsappRouter = Router()

/**
 * GET /api/whatsapp/estado
 * Indica si las credenciales de WhatsApp Cloud API están configuradas y el número destino.
 */
whatsappRouter.get('/estado', (_req, res) => {
  const cfg = getWhatsAppConfig()
  return res.json({
    configured: cfg.configured,
    to: cfg.to,
  })
})

/**
 * POST /api/whatsapp/enviar-factura
 * Envía la imagen de la factura (base64) y el resumen al número destino configurado (573143036317).
 */
whatsappRouter.post('/enviar-factura', async (req, res) => {
  const cfg = getWhatsAppConfig()
  if (!cfg.configured) {
    return res.status(503).json({
      configured: false,
      to: cfg.to,
      error:
        'WhatsApp automático no está configurado todavía. Agrega WHATSAPP_TOKEN y WHATSAPP_PHONE_NUMBER_ID en .env (y en Vercel).',
    })
  }

  const body = req.body as Partial<{
    base64?: string
    mimeType?: string
    caption?: string
    to?: string
  }>

  const caption = body?.caption?.trim() || 'Nuevo ingreso de inventario registrado en Colsitiendas.'
  const to = body?.to ? normalizeColombiaPhone(body.to) : cfg.to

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
      to,
      error: message,
    })
  }
})
