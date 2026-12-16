import 'dotenv/config'
import cors from 'cors'
import express from 'express'
import { assertDbConfigured, pool } from './db.ts'
import { inventarioRouter } from './routes/inventario.ts'
import { productosRouter } from './routes/productos.ts'

const app = express()
const port = Number(process.env.PORT ?? 3001)

app.use(cors())
app.use(express.json())

app.get('/api/health', async (_req, res) => {
  const configError = assertDbConfigured()
  if (configError) {
    return res.status(500).json({ ok: false, error: configError })
  }

  try {
    await pool.query('select 1')
    return res.json({ ok: true, database: 'connected' })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error de conexión con Supabase.'
    return res.status(500).json({ ok: false, error: message })
  }
})

app.use('/api/inventario', inventarioRouter)
app.use('/api/productos', productosRouter)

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
