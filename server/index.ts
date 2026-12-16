import { app } from './app.js'
import { assertDbConfigured, pool } from './db.js'

const port = Number(process.env.PORT ?? 3001)

const server = app.listen(port, () => {
  console.log(`Backend DashboardColsi escuchando en http://localhost:${port}`)
  const configError = assertDbConfigured()
  if (configError) {
    console.warn(`Aviso de configuración: ${configError}`)
  }
})

const shutdown = async () => {
  server.close(async () => {
    await pool.end()
    process.exit(0)
  })
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
