import { app } from './app.js'
import { assertDbConfigured, pool } from './db.js'
import {
  connectWhatsAppSession,
  disconnectWhatsAppSession,
  hasSavedWhatsAppSession,
} from './whatsapp/session.js'

const port = Number(process.env.PORT ?? 3001)

const server = app.listen(port, () => {
  console.log(`Backend DashboardColsi escuchando en http://localhost:${port}`)
  const configError = assertDbConfigured()
  if (configError) {
    console.warn(`Aviso de configuración: ${configError}`)
  }
  if (hasSavedWhatsAppSession()) {
    console.log('Sesión de WhatsApp encontrada. Reconectando automáticamente…')
    void connectWhatsAppSession()
  }
})

const shutdown = async () => {
  await disconnectWhatsAppSession(false)
  server.close(async () => {
    await pool.end()
    process.exit(0)
  })
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
