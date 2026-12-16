import { Router } from 'express'
import { assertDbConfigured, pool } from '../db.ts'

interface ProductoDbRow {
  id: string
  nombre: string
  categoria: string
  stock_actual: number | string
  costo_unitario: number | string
  precio_venta: number | string
  meta_mensual_unidades: number | string
}

interface VentaMensualDbRow {
  producto_id: string
  mes_numero: number | string
  mes: string
  inventario_inicial: number | string
  unidades: number | string
  meta: number | string
  festividad: string
}

interface VentaPorHoraDbRow {
  producto_id: string
  franja: string
  porcentaje: number | string
}

interface CalendarioDbRow {
  producto_id: string
  mes: string
  evento: string
  anticipacion_semanas: number | string
  enfoque: string
}

export interface ProductoApiResponse {
  id: string
  nombre: string
  categoria: string
  stockActual: number
  costoUnitario: number
  precioVenta: number
  metaMensualUnidades: number
  ventasMensuales: Array<{
    mes: string
    inventarioInicial: number
    unidades: number
    meta: number
    festividad: string
  }>
  ventasPorHora: Array<{
    franja: string
    porcentaje: number
  }>
  calendarioFestividades: Array<{
    mes: string
    evento: string
    anticipacionSemanas: number
    enfoque: string
  }>
}

const mapProductos = (
  productos: ProductoDbRow[],
  ventasMensuales: VentaMensualDbRow[],
  ventasPorHora: VentaPorHoraDbRow[],
  calendario: CalendarioDbRow[]
): ProductoApiResponse[] => {
  const ventasPorProducto = new Map<string, ProductoApiResponse['ventasMensuales']>()
  for (const v of ventasMensuales) {
    const list = ventasPorProducto.get(v.producto_id) ?? []
    list.push({
      mes: v.mes,
      inventarioInicial: Number(v.inventario_inicial),
      unidades: Number(v.unidades),
      meta: Number(v.meta),
      festividad: v.festividad,
    })
    ventasPorProducto.set(v.producto_id, list)
  }

  const horasPorProducto = new Map<string, ProductoApiResponse['ventasPorHora']>()
  for (const h of ventasPorHora) {
    const list = horasPorProducto.get(h.producto_id) ?? []
    list.push({
      franja: h.franja,
      porcentaje: Number(h.porcentaje),
    })
    horasPorProducto.set(h.producto_id, list)
  }

  const festPorProducto = new Map<string, ProductoApiResponse['calendarioFestividades']>()
  for (const c of calendario) {
    const list = festPorProducto.get(c.producto_id) ?? []
    list.push({
      mes: c.mes,
      evento: c.evento,
      anticipacionSemanas: Number(c.anticipacion_semanas),
      enfoque: c.enfoque,
    })
    festPorProducto.set(c.producto_id, list)
  }

  return productos.map((p) => ({
    id: p.id,
    nombre: p.nombre,
    categoria: p.categoria,
    stockActual: Number(p.stock_actual),
    costoUnitario: Number(p.costo_unitario),
    precioVenta: Number(p.precio_venta),
    metaMensualUnidades: Number(p.meta_mensual_unidades),
    ventasMensuales: ventasPorProducto.get(p.id) ?? [],
    ventasPorHora: horasPorProducto.get(p.id) ?? [],
    calendarioFestividades: festPorProducto.get(p.id) ?? [],
  }))
}

export const productosRouter = Router()

/**
 * GET /api/productos
 * Consulta las 4 tablas de Supabase en paralelo (sin N+1) y devuelve el arreglo
 * con la misma estructura que usaba db.json.
 */
productosRouter.get('/', async (_req, res) => {
  const configError = assertDbConfigured()
  if (configError) {
    return res.status(500).json({ error: configError })
  }

  try {
    const [productosRes, ventasRes, horasRes, calRes] = await Promise.all([
      pool.query<ProductoDbRow>(
        `select id, nombre, categoria, stock_actual, costo_unitario, precio_venta, meta_mensual_unidades
         from public.productos
         order by id asc`
      ),
      pool.query<VentaMensualDbRow>(
        `select producto_id, mes_numero, mes, inventario_inicial, unidades, meta, festividad
         from public.ventas_mensuales
         order by producto_id asc, mes_numero asc`
      ),
      pool.query<VentaPorHoraDbRow>(
        `select producto_id, franja, porcentaje
         from public.ventas_por_hora
         order by producto_id asc, franja asc`
      ),
      pool.query<CalendarioDbRow>(
        `select producto_id, mes, evento, anticipacion_semanas, enfoque
         from public.calendario_festividades
         order by producto_id asc`
      ),
    ])

    const payload = mapProductos(
      productosRes.rows,
      ventasRes.rows,
      horasRes.rows,
      calRes.rows
    )

    return res.json(payload)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error consultando Supabase.'
    console.error('Error en GET /api/productos:', message)
    return res.status(500).json({
      error: `No se pudieron cargar los productos desde Supabase: ${message}`,
    })
  }
})

/**
 * GET /api/productos/:id
 * Devuelve un producto específico con sus ventas mensuales, ventas por hora y festividades.
 */
productosRouter.get('/:id', async (req, res) => {
  const configError = assertDbConfigured()
  if (configError) {
    return res.status(500).json({ error: configError })
  }

  const { id } = req.params

  try {
    const [prodRes, ventasRes, horasRes, calRes] = await Promise.all([
      pool.query<ProductoDbRow>(
        `select id, nombre, categoria, stock_actual, costo_unitario, precio_venta, meta_mensual_unidades
         from public.productos
         where id = $1`,
        [id]
      ),
      pool.query<VentaMensualDbRow>(
        `select producto_id, mes_numero, mes, inventario_inicial, unidades, meta, festividad
         from public.ventas_mensuales
         where producto_id = $1
         order by mes_numero asc`,
        [id]
      ),
      pool.query<VentaPorHoraDbRow>(
        `select producto_id, franja, porcentaje
         from public.ventas_por_hora
         where producto_id = $1
         order by franja asc`,
        [id]
      ),
      pool.query<CalendarioDbRow>(
        `select producto_id, mes, evento, anticipacion_semanas, enfoque
         from public.calendario_festividades
         where producto_id = $1`,
        [id]
      ),
    ])

    if (prodRes.rows.length === 0) {
      return res.status(404).json({ error: `Producto "${id}" no encontrado.` })
    }

    const [producto] = mapProductos(
      prodRes.rows,
      ventasRes.rows,
      horasRes.rows,
      calRes.rows
    )
    return res.json(producto)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error consultando el producto.'
    console.error(`Error en GET /api/productos/${id}:`, message)
    return res.status(500).json({ error: message })
  }
})

/**
 * PATCH /api/productos/:id/stock
 * Actualiza stock_actual de un producto en Supabase.
 */
productosRouter.patch('/:id/stock', async (req, res) => {
  const configError = assertDbConfigured()
  if (configError) {
    return res.status(500).json({ error: configError })
  }

  const { id } = req.params
  const stockActual = Number((req.body as { stockActual?: unknown } | undefined)?.stockActual)

  if (!Number.isInteger(stockActual) || stockActual < 0) {
    return res.status(400).json({ error: 'stockActual debe ser un número entero mayor o igual a 0.' })
  }

  try {
    const result = await pool.query<ProductoDbRow>(
      `update public.productos
       set stock_actual = $1
       where id = $2
       returning id, nombre, categoria, stock_actual, costo_unitario, precio_venta, meta_mensual_unidades`,
      [stockActual, id]
    )

    if (result.rows.length === 0) {
      return res.status(404).json({ error: `Producto "${id}" no encontrado.` })
    }

    const p = result.rows[0]
    return res.json({
      id: p.id,
      nombre: p.nombre,
      categoria: p.categoria,
      stockActual: Number(p.stock_actual),
      costoUnitario: Number(p.costo_unitario),
      precioVenta: Number(p.precio_venta),
      metaMensualUnidades: Number(p.meta_mensual_unidades),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error actualizando stock.'
    console.error(`Error en PATCH /api/productos/${id}/stock:`, message)
    return res.status(500).json({ error: message })
  }
})
