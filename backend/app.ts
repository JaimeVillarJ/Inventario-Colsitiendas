import 'dotenv/config'
import cors from 'cors'
import express from 'express'
import { assertDbConfigured, pool } from './db.js'
import leerReciboHandler from './leer-recibo.js'
import { inventarioRouter } from './routes/inventario.js'
import { productosRouter } from './routes/productos.js'
import { whatsappRouter } from './whatsapp/router.js'

export const app = express()

app.use(cors())
app.use(express.json({ limit: '10mb' }))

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

app.post('/api/leer-recibo', async (req, res) => {
  await leerReciboHandler(req, res)
})

app.use('/api/inventario', inventarioRouter)
app.use('/api/productos', productosRouter)
app.use('/api/whatsapp', whatsappRouter)

export default app
