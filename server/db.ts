import 'dotenv/config'
import { Pool } from 'pg'

const connectionString = process.env.DATABASE_URL?.trim()

export const isPasswordPlaceholder = (url?: string) =>
  Boolean(url && url.includes('[YOUR-DATABASE-PASSWORD]'))

const useSsl = (process.env.PGSSLMODE ?? 'require').toLowerCase() !== 'disable'
const maxConnections = process.env.VERCEL ? 3 : 10

export const pool = new Pool(
  connectionString
    ? {
        connectionString,
        ssl: useSsl ? { rejectUnauthorized: false } : false,
        max: maxConnections,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 10_000,
      }
    : {
        host: process.env.PGHOST ?? 'db.sjqlitjgjwflrycffdwb.supabase.co',
        port: Number(process.env.PGPORT ?? 5432),
        database: process.env.PGDATABASE ?? 'postgres',
        user: process.env.PGUSER ?? 'postgres',
        password: process.env.PGPASSWORD,
        ssl: useSsl ? { rejectUnauthorized: false } : false,
        max: maxConnections,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 10_000,
      }
)

pool.on('error', (err) => {
  console.error('Error inesperado en el pool de PostgreSQL:', err.message)
})

export const assertDbConfigured = (): string | null => {
  if (isPasswordPlaceholder(connectionString)) {
    return 'Reemplaza [YOUR-DATABASE-PASSWORD] en DATABASE_URL dentro del archivo .env con la contraseña de tu base de datos de Supabase.'
  }
  if (!connectionString && !process.env.PGPASSWORD) {
    return 'Falta configurar DATABASE_URL (o PGPASSWORD) en el archivo .env.'
  }
  return null
}
