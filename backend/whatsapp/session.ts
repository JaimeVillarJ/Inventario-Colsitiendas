import fs from 'node:fs'
import path from 'node:path'
import type { WASocket } from '@whiskeysockets/baileys'
import { getWhatsAppConfig, normalizeColombiaPhone } from './config.js'

export type WhatsAppSessionState =
  | 'disconnected'
  | 'connecting'
  | 'qr'
  | 'connected'
  | 'error'

export type WhatsAppSessionSnapshot = {
  status: WhatsAppSessionState
  connected: boolean
  qrDataUrl: string | null
  connectedPhone: string | null
  connectedName: string | null
  hasSavedSession: boolean
  lastError: string | null
  serverless: boolean
}

export type DirectWhatsAppSendInput = {
  base64?: string
  mimeType?: string
  caption: string
  to?: string
}

export type DirectWhatsAppSendResult = {
  ok: true
  provider: 'baileys'
  from: string
  to: string
  messageId: string | null
  hasImage: boolean
}

const MAX_IMAGE_CAPTION_LEN = 1000
const MAX_RECONNECT_ATTEMPTS = 5

let sock: WASocket | null = null
let status: WhatsAppSessionState = 'disconnected'
let qrDataUrl: string | null = null
let connectedPhone: string | null = null
let connectedName: string | null = null
let lastError: string | null = null
let connectPromise: Promise<WhatsAppSessionSnapshot> | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let reconnectAttempts = 0
let manualDisconnect = false

const clearReconnectTimer = () => {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
}

export const hasSavedWhatsAppSession = (): boolean => {
  const { authDir } = getWhatsAppConfig()
  return fs.existsSync(path.join(authDir, 'creds.json'))
}

export const getWhatsAppSessionSnapshot = (): WhatsAppSessionSnapshot => {
  const cfg = getWhatsAppConfig()
  return {
    status,
    connected: status === 'connected' && Boolean(sock),
    qrDataUrl,
    connectedPhone,
    connectedName,
    hasSavedSession: !cfg.isServerless && hasSavedWhatsAppSession(),
    lastError,
    serverless: cfg.isServerless,
  }
}

const removeSavedAuth = (authDir: string) => {
  try {
    fs.rmSync(authDir, { recursive: true, force: true })
  } catch {
    // Ignore cleanup errors
  }
}

const extractPhoneFromJid = (jid?: string | null): string | null => {
  if (!jid) return null
  const localPart = jid.split('@')[0] ?? ''
  const phone = localPart.split(':')[0]?.replace(/\D/g, '') ?? ''
  return phone || null
}

const getStatusCode = (err: unknown): number | undefined => {
  if (!err || typeof err !== 'object') return undefined
  const maybeBoom = err as { output?: { statusCode?: number } }
  return maybeBoom.output?.statusCode
}

export const connectWhatsAppSession = async (): Promise<WhatsAppSessionSnapshot> => {
  const cfg = getWhatsAppConfig()
  if (cfg.isServerless) {
    status = 'error'
    lastError =
      'La sesión directa por QR requiere el servidor Node activo (npm run dev:server o VPS), no Vercel serverless.'
    return getWhatsAppSessionSnapshot()
  }

  if (status === 'connected' && sock) {
    return getWhatsAppSessionSnapshot()
  }

  if (connectPromise) {
    return connectPromise
  }

  manualDisconnect = false
  clearReconnectTimer()

  connectPromise = (async () => {
    try {
      status = 'connecting'
      lastError = null
      qrDataUrl = null

      fs.mkdirSync(cfg.authDir, { recursive: true })

      const [baileys, qrcodeModule, pinoModule] = await Promise.all([
        import('@whiskeysockets/baileys'),
        import('qrcode'),
        import('pino'),
      ])

      const makeWASocket = baileys.default
      const QRCode = qrcodeModule.default
      const pino = pinoModule.default
      const {
        Browsers,
        DisconnectReason,
        fetchLatestBaileysVersion,
        jidNormalizedUser,
        makeCacheableSignalKeyStore,
        useMultiFileAuthState,
      } = baileys

      const logger = pino({ level: 'silent' })
      const { state, saveCreds } = await useMultiFileAuthState(cfg.authDir)

      let version: [number, number, number] | undefined
      try {
        const latest = await fetchLatestBaileysVersion()
        version = latest.version
      } catch {
        // Fallback to Baileys bundled WA Web version if version check fails
      }

      const currentSock = makeWASocket({
        ...(version ? { version } : {}),
        logger,
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, logger),
        },
        browser: Browsers.ubuntu('DashboardColsi'),
        markOnlineOnConnect: false,
        syncFullHistory: false,
      })

      sock = currentSock

      currentSock.ev.on('creds.update', saveCreds)

      currentSock.ev.on('connection.update', async (update) => {
        if (sock !== currentSock) return
        const { connection, lastDisconnect, qr } = update

        if (qr) {
          status = 'qr'
          lastError = null
          try {
            qrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 2 })
            const terminalQr = await QRCode.toString(qr, { type: 'terminal', small: true })
            console.log(
              '\nEscanea este código QR en WhatsApp (314 303 6317 -> Dispositivos vinculados):\n'
            )
            console.log(terminalQr)
          } catch (err) {
            console.error('No se pudo generar el QR de WhatsApp:', err)
          }
        }

        if (connection === 'open') {
          status = 'connected'
          qrDataUrl = null
          lastError = null
          reconnectAttempts = 0
          const normalized = currentSock.user?.id ? jidNormalizedUser(currentSock.user.id) : null
          connectedPhone = extractPhoneFromJid(normalized) ?? cfg.from
          connectedName = currentSock.user?.name ?? null
          console.log(
            `WhatsApp conectado directamente como ${connectedPhone}${connectedName ? ` (${connectedName})` : ''}.`
          )
        }

        if (connection === 'close') {
          const code = getStatusCode(lastDisconnect?.error)
          sock = null
          qrDataUrl = null

          if (manualDisconnect) {
            status = 'disconnected'
            connectedPhone = null
            connectedName = null
            return
          }

          const isLoggedOut =
            code === DisconnectReason.loggedOut ||
            code === 401 ||
            code === DisconnectReason.badSession

          if (isLoggedOut) {
            removeSavedAuth(cfg.authDir)
            status = 'disconnected'
            connectedPhone = null
            connectedName = null
            lastError =
              'La sesión de WhatsApp se cerró o expiró. Presiona "Conectar WhatsApp" y vuelve a escanear el QR.'
            return
          }

          const isRestartRequired = code === DisconnectReason.restartRequired || code === 515

          if (isRestartRequired || reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
            reconnectAttempts = isRestartRequired ? 0 : reconnectAttempts + 1
            status = 'connecting'
            const delayMs = isRestartRequired ? 1000 : 2500 * reconnectAttempts
            clearReconnectTimer()
            reconnectTimer = setTimeout(() => {
              void connectWhatsAppSession()
            }, delayMs)
            return
          }

          status = 'error'
          lastError =
            lastDisconnect?.error instanceof Error
              ? lastDisconnect.error.message
              : 'Se perdió la conexión con WhatsApp. Intenta conectar nuevamente.'
        }
      })

      return getWhatsAppSessionSnapshot()
    } catch (err) {
      sock = null
      status = 'error'
      qrDataUrl = null
      lastError =
        err instanceof Error ? err.message : 'No se pudo iniciar la sesión de WhatsApp.'
      return getWhatsAppSessionSnapshot()
    } finally {
      connectPromise = null
    }
  })()

  return connectPromise
}

export const disconnectWhatsAppSession = async (clearAuth = false): Promise<WhatsAppSessionSnapshot> => {
  const cfg = getWhatsAppConfig()
  manualDisconnect = true
  clearReconnectTimer()

  const activeSock = sock
  sock = null

  if (activeSock) {
    try {
      if (clearAuth) {
        await activeSock.logout()
      } else {
        activeSock.end(undefined)
      }
    } catch {
      try {
        activeSock.end(undefined)
      } catch {
        // Ignore socket close error
      }
    }
  }

  if (clearAuth) {
    removeSavedAuth(cfg.authDir)
  }

  status = 'disconnected'
  qrDataUrl = null
  connectedPhone = null
  connectedName = null
  lastError = null
  reconnectAttempts = 0

  return getWhatsAppSessionSnapshot()
}

export const sendViaWhatsAppSession = async (
  input: DirectWhatsAppSendInput
): Promise<DirectWhatsAppSendResult> => {
  const cfg = getWhatsAppConfig()

  if (status !== 'connected' || !sock) {
    throw new Error(
      'WhatsApp no está conectado. Presiona "Vincular WhatsApp" y escanea el código QR desde el 314 303 6317.'
    )
  }

  const { jidNormalizedUser } = await import('@whiskeysockets/baileys')

  const targetDigits = normalizeColombiaPhone(input.to ?? cfg.to)
  const selfJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : null
  const selfDigits = extractPhoneFromJid(selfJid)

  let recipientJid: string

  if (selfJid && selfDigits === targetDigits) {
    // Envío al mismo número conectado (chat "Tú" del 3143036317)
    recipientJid = selfJid
  } else {
    recipientJid = `${targetDigits}@s.whatsapp.net`
    try {
      const lookup = await sock.onWhatsApp(targetDigits)
      const match = lookup?.find((entry) => entry.exists)
      if (match?.jid) {
        recipientJid = match.jid
      }
    } catch {
      // Continuar con el JID estándar si la consulta falla
    }
  }

  const caption = input.caption.trim()
  const base64 = input.base64?.trim()
  const mimeType = input.mimeType?.trim() || 'image/jpeg'

  let messageId: string | null
  let hasImage = false

  if (base64) {
    const buffer = Buffer.from(base64, 'base64')
    hasImage = true

    if (caption.length <= MAX_IMAGE_CAPTION_LEN) {
      const sent = await sock.sendMessage(recipientJid, {
        image: buffer,
        mimetype: mimeType,
        caption,
      })
      messageId = sent?.key?.id ?? null
    } else {
      // Si el reporte es muy largo, enviamos la foto con el encabezado y enseguida el reporte completo
      const firstLine = caption.split('\n')[0] || 'Factura de ingreso'
      const sentImage = await sock.sendMessage(recipientJid, {
        image: buffer,
        mimetype: mimeType,
        caption: firstLine,
      })
      const sentText = await sock.sendMessage(recipientJid, {
        text: caption,
      })
      messageId = sentText?.key?.id ?? sentImage?.key?.id ?? null
    }
  } else {
    const sent = await sock.sendMessage(recipientJid, {
      text: caption,
    })
    messageId = sent?.key?.id ?? null
  }

  return {
    ok: true,
    provider: 'baileys',
    from: selfDigits ?? cfg.from,
    to: targetDigits,
    messageId,
    hasImage,
  }
}
