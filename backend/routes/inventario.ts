import { Router } from 'express'
import { assertDbConfigured, pool } from '../db.js'

interface PacaDbRow {
  codigo: string
  nombre: string
  precio: number | string
  unidades_por_paca: number | string
  stock_inicial_pacas: number | string
  stock_inicial_unidades: number | string
  precio_estimado: boolean
  cruce_aproximado: boolean
  nota: string | null
  orden: number | string
}

interface UnidadDbRow {
  codigo: string
  paca_codigo: string
  nombre: string
  precio: number | string
  precio_estimado: boolean
  orden: number | string
}

interface VentaDbRow {
  id: number | string
  hora: string
  tipo: 'paca' | 'unidad'
  codigo: string
  nombre: string
  cantidad: number | string
  precio: number | string
  paca_codigo: string
  unidades_descontadas: number | string
  origen: 'manual' | 'importado'
  lote: number | string | null
  creado_en?: Date | string | null
}

interface IngresoDbRow {
  id: number | string
  lote: number | string
  hora: string
  paca_codigo: string
  nombre: string
  cantidad_pacas: number | string
  unidades_sueltas: number | string
  unidades_por_paca: number | string
  unidades_agregadas: number | string
  costo_paca: number | string | null
  origen: 'factura' | 'manual'
  creado_en?: Date | string | null
}

interface LoteImportacionDbRow {
  lote: number | string
  hora: string
  filas: number | string
  omitidas: number | string
  dinero: number | string
  firma: string
}

interface LoteIngresoDbRow {
  lote: number | string
  hora: string
  filas: number | string
  pacas: number | string
  unidades: number | string
  costo_total: number | string
  pacas_nuevas: string[] | null
}

interface AliasDbRow {
  nombre_normalizado: string
  paca_codigo: string
}

export interface UnidadApi {
  codigo: string
  nombre: string
  precio: number
  precioEstimado?: boolean
}

export interface PacaApi {
  codigo: string
  nombre: string
  precio: number
  unidadesPorPaca: number
  stockInicialPacas: number
  stockInicialUnidades?: number
  precioEstimado?: boolean
  cruceAproximado?: boolean
  nota?: string
  unidades: UnidadApi[]
}

const toIso = (d?: Date | string | null): string | undefined => {
  if (!d) return undefined
  return d instanceof Date ? d.toISOString() : new Date(d).toISOString()
}

const mapVenta = (v: VentaDbRow) => ({
  id: Number(v.id),
  hora: v.hora,
  tipo: v.tipo,
  codigo: v.codigo,
  nombre: v.nombre,
  cantidad: Number(v.cantidad),
  precio: Number(v.precio),
  pacaCodigo: v.paca_codigo,
  unidadesDescontadas: Number(v.unidades_descontadas),
  origen: v.origen,
  ...(v.lote !== null ? { lote: Number(v.lote) } : {}),
  ...(v.creado_en ? { creadoEn: toIso(v.creado_en) } : {}),
})

const mapIngreso = (e: IngresoDbRow) => ({
  id: Number(e.id),
  hora: e.hora,
  pacaCodigo: e.paca_codigo,
  nombre: e.nombre,
  cantidadPacas: Number(e.cantidad_pacas),
  unidadesSueltas: Number(e.unidades_sueltas),
  unidadesPorPaca: Number(e.unidades_por_paca),
  unidadesAgregadas: Number(e.unidades_agregadas),
  costoPaca: e.costo_paca === null ? null : Number(e.costo_paca),
  origen: e.origen,
  lote: Number(e.lote),
  ...(e.creado_en ? { creadoEn: toIso(e.creado_en) } : {}),
})

const mapLoteImportacion = (b: LoteImportacionDbRow) => ({
  lote: Number(b.lote),
  hora: b.hora,
  filas: Number(b.filas),
  omitidas: Number(b.omitidas),
  dinero: Number(b.dinero),
  firma: b.firma,
})

const mapLoteIngreso = (b: LoteIngresoDbRow) => ({
  lote: Number(b.lote),
  hora: b.hora,
  filas: Number(b.filas),
  pacas: Number(b.pacas),
  unidades: Number(b.unidades),
  costoTotal: Number(b.costo_total),
  pacasNuevas: Array.isArray(b.pacas_nuevas) ? b.pacas_nuevas : [],
})

export const inventarioRouter = Router()

/**
 * GET /api/inventario
 * Devuelve el estado completo persistido en Supabase:
 * pacas (+ unidades), ventas, ingresos, lotes de importación, lotes de ingreso y aliases.
 */
inventarioRouter.get('/', async (_req, res) => {
  const configError = assertDbConfigured()
  if (configError) {
    return res.status(500).json({ error: configError })
  }

  try {
    const [
      pacasRes,
      unidadesRes,
      ventasRes,
      ingresosRes,
      lotesImpRes,
      lotesIngRes,
      aliasesRes,
    ] = await Promise.all([
      pool.query<PacaDbRow>(
        `select
           codigo, nombre, precio, unidades_por_paca,
           stock_inicial_pacas, stock_inicial_unidades,
           precio_estimado, cruce_aproximado, nota, orden
         from public.pacas
         order by orden asc, codigo asc`
      ),
      pool.query<UnidadDbRow>(
        `select codigo, paca_codigo, nombre, precio, precio_estimado, orden
         from public.paca_unidades
         order by paca_codigo asc, orden asc, codigo asc`
      ),
      pool.query<VentaDbRow>(
        `select
           id, hora, tipo, codigo, nombre, cantidad, precio,
           paca_codigo, unidades_descontadas, origen, lote, creado_en
         from public.ventas_inventario
         order by id asc`
      ),
      pool.query<IngresoDbRow>(
        `select
           id, lote, hora, paca_codigo, nombre,
           cantidad_pacas, unidades_sueltas, unidades_por_paca,
           unidades_agregadas, costo_paca, origen, creado_en
         from public.ingresos_inventario
         order by id asc`
      ),
      pool.query<LoteImportacionDbRow>(
        `select lote, hora, filas, omitidas, dinero, firma
         from public.lotes_importacion
         order by lote asc`
      ),
      pool.query<LoteIngresoDbRow>(
        `select lote, hora, filas, pacas, unidades, costo_total, pacas_nuevas
         from public.lotes_ingreso
         order by lote asc`
      ),
      pool.query<AliasDbRow>(
        `select nombre_normalizado, paca_codigo from public.factura_aliases`
      ),
    ])

    const unidadesPorPacaMap = new Map<string, UnidadApi[]>()
    for (const u of unidadesRes.rows) {
      const list = unidadesPorPacaMap.get(u.paca_codigo) ?? []
      const item: UnidadApi = {
        codigo: u.codigo,
        nombre: u.nombre,
        precio: Number(u.precio),
      }
      if (u.precio_estimado) item.precioEstimado = true
      list.push(item)
      unidadesPorPacaMap.set(u.paca_codigo, list)
    }

    const pacas: PacaApi[] = pacasRes.rows.map((p) => {
      const stockUnidades = Number(p.stock_inicial_unidades)
      const item: PacaApi = {
        codigo: p.codigo,
        nombre: p.nombre,
        precio: Number(p.precio),
        unidadesPorPaca: Number(p.unidades_por_paca),
        stockInicialPacas: Number(p.stock_inicial_pacas),
        unidades: unidadesPorPacaMap.get(p.codigo) ?? [],
      }
      if (stockUnidades > 0) item.stockInicialUnidades = stockUnidades
      if (p.precio_estimado) item.precioEstimado = true
      if (p.cruce_aproximado) item.cruceAproximado = true
      if (p.nota) item.nota = p.nota
      return item
    })

    const aliases: Record<string, string> = {}
    for (const a of aliasesRes.rows) {
      aliases[a.nombre_normalizado] = a.paca_codigo
    }

    return res.json({
      pacas,
      records: ventasRes.rows.map(mapVenta),
      entries: ingresosRes.rows.map(mapIngreso),
      imports: lotesImpRes.rows.map(mapLoteImportacion),
      invoiceBatches: lotesIngRes.rows.map(mapLoteIngreso),
      aliases,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error consultando Supabase.'
    console.error('Error en GET /api/inventario:', message)
    return res.status(500).json({
      error: `No se pudo cargar el inventario desde Supabase: ${message}`,
    })
  }
})

/**
 * POST /api/inventario/ventas
 * Registra una venta manual en public.ventas_inventario validando el stock disponible.
 */
inventarioRouter.post('/ventas', async (req, res) => {
  const configError = assertDbConfigured()
  if (configError) {
    return res.status(500).json({ error: configError })
  }

  const body = req.body as Partial<{
    hora: string
    tipo: 'paca' | 'unidad'
    codigo: string
    nombre: string
    cantidad: number
    precio: number
    pacaCodigo: string
    unidadesDescontadas: number
    origen: 'manual' | 'importado'
  }>

  if (
    !body?.codigo?.trim() ||
    !body?.nombre?.trim() ||
    !body?.pacaCodigo?.trim() ||
    (body.tipo !== 'paca' && body.tipo !== 'unidad')
  ) {
    return res.status(400).json({ error: 'Datos de venta incompletos.' })
  }

  const cantidad = Number(body.cantidad)
  const precio = Number(body.precio)
  const unidadesDescontadas = Number(body.unidadesDescontadas)
  if (!Number.isInteger(cantidad) || cantidad < 1 || !Number.isInteger(unidadesDescontadas) || unidadesDescontadas < 1) {
    return res.status(400).json({ error: 'Cantidad o unidades descontadas inválidas.' })
  }

  const client = await pool.connect()
  try {
    await client.query('begin')

    const { rows: stockRows } = await client.query<{
      nombre: string
      unidades_por_paca: number
      stock_actual_unidades: string
    }>(
      `select nombre, unidades_por_paca, stock_actual_unidades::text
       from public.vista_inventario_actual
       where codigo = $1`,
      [body.pacaCodigo.trim()]
    )

    if (stockRows.length === 0) {
      await client.query('rollback')
      return res.status(404).json({ error: `Paca "${body.pacaCodigo}" no encontrada.` })
    }

    const disponible = Number(stockRows[0].stock_actual_unidades)
    if (unidadesDescontadas > disponible) {
      await client.query('rollback')
      const pacasDisp = Math.floor(disponible / Number(stockRows[0].unidades_por_paca))
      return res.status(409).json({
        error: `No hay suficiente inventario en "${stockRows[0].nombre}". Disponible: ${pacasDisp} pacas (${disponible} und).`,
      })
    }

    const { rows } = await client.query<VentaDbRow>(
      `insert into public.ventas_inventario (
         hora, tipo, codigo, nombre, cantidad, precio,
         paca_codigo, unidades_descontadas, origen
       ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       returning
         id, hora, tipo, codigo, nombre, cantidad, precio,
         paca_codigo, unidades_descontadas, origen, lote, creado_en`,
      [
        body.hora || new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
        body.tipo,
        body.codigo.trim(),
        body.nombre.trim(),
        cantidad,
        Math.max(0, Number.isNaN(precio) ? 0 : precio),
        body.pacaCodigo.trim(),
        unidadesDescontadas,
        body.origen === 'importado' ? 'importado' : 'manual',
      ]
    )

    await client.query('commit')
    return res.status(201).json(mapVenta(rows[0]))
  } catch (err) {
    await client.query('rollback')
    const message = err instanceof Error ? err.message : 'Error guardando la venta.'
    console.error('Error en POST /api/inventario/ventas:', message)
    return res.status(500).json({ error: message })
  } finally {
    client.release()
  }
})

/**
 * DELETE /api/inventario/ventas/:id
 * Elimina un registro de venta de public.ventas_inventario.
 */
inventarioRouter.delete('/ventas/:id', async (req, res) => {
  const configError = assertDbConfigured()
  if (configError) {
    return res.status(500).json({ error: configError })
  }

  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ error: 'ID de venta inválido.' })
  }

  try {
    await pool.query('delete from public.ventas_inventario where id = $1', [id])
    return res.json({ ok: true })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error eliminando venta.'
    console.error(`Error en DELETE /api/inventario/ventas/${id}:`, message)
    return res.status(500).json({ error: message })
  }
})

/**
 * POST /api/inventario/importaciones
 * Guarda un lote completo de ventas importadas desde Google Sheets / CSV.
 */
inventarioRouter.post('/importaciones', async (req, res) => {
  const configError = assertDbConfigured()
  if (configError) {
    return res.status(500).json({ error: configError })
  }

  const body = req.body as Partial<{
    hora: string
    omitidas: number
    firma: string
    rows: Array<{
      tipo: 'paca' | 'unidad'
      codigo: string
      nombre: string
      cantidad: number
      precio: number
      pacaCodigo: string
      unidadesDescontadas: number
    }>
  }>

  const rows = Array.isArray(body?.rows) ? body.rows : []
  if (rows.length === 0) {
    return res.status(400).json({ error: 'No hay filas para importar.' })
  }

  const hora =
    body?.hora || new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })
  const omitidas = Math.max(0, Math.round(Number(body?.omitidas ?? 0)))
  const firma = body?.firma ?? ''
  const dinero = rows.reduce((s, r) => s + Number(r.cantidad) * Number(r.precio), 0)

  const client = await pool.connect()
  try {
    await client.query('begin')

    const { rows: batchRows } = await client.query<LoteImportacionDbRow>(
      `insert into public.lotes_importacion (hora, filas, omitidas, dinero, firma)
       values ($1, $2, $3, $4, $5)
       returning lote, hora, filas, omitidas, dinero, firma`,
      [hora, rows.length, omitidas, dinero, firma]
    )
    const batch = mapLoteImportacion(batchRows[0])

    const insertedRecords = []
    for (const r of rows) {
      const { rows: ventaRows } = await client.query<VentaDbRow>(
        `insert into public.ventas_inventario (
           hora, tipo, codigo, nombre, cantidad, precio,
           paca_codigo, unidades_descontadas, origen, lote
         ) values ($1, $2, $3, $4, $5, $6, $7, $8, 'importado', $9)
         returning
           id, hora, tipo, codigo, nombre, cantidad, precio,
           paca_codigo, unidades_descontadas, origen, lote, creado_en`,
        [
          hora,
          r.tipo,
          r.codigo,
          r.nombre,
          Number(r.cantidad),
          Number(r.precio),
          r.pacaCodigo,
          Number(r.unidadesDescontadas),
          batch.lote,
        ]
      )
      insertedRecords.push(mapVenta(ventaRows[0]))
    }

    await client.query('commit')
    return res.status(201).json({ batch, records: insertedRecords })
  } catch (err) {
    await client.query('rollback')
    const message = err instanceof Error ? err.message : 'Error guardando importación.'
    console.error('Error en POST /api/inventario/importaciones:', message)
    return res.status(500).json({ error: message })
  } finally {
    client.release()
  }
})

/**
 * DELETE /api/inventario/importaciones/:lote
 * Deshace una importación completa (borra en cascada sus ventas).
 */
inventarioRouter.delete('/importaciones/:lote', async (req, res) => {
  const configError = assertDbConfigured()
  if (configError) {
    return res.status(500).json({ error: configError })
  }

  const lote = Number(req.params.lote)
  if (!Number.isInteger(lote) || lote < 1) {
    return res.status(400).json({ error: 'Número de lote inválido.' })
  }

  try {
    await pool.query('delete from public.lotes_importacion where lote = $1', [lote])
    return res.json({ ok: true })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error deshaciendo importación.'
    console.error(`Error en DELETE /api/inventario/importaciones/${lote}:`, message)
    return res.status(500).json({ error: message })
  }
})

/**
 * POST /api/inventario/ingresos
 * Persiste en una sola transacción:
 *   1) nuevas pacas y sus unidades (si se crearon desde la factura)
 *   2) el lote en public.lotes_ingreso
 *   3) las filas en public.ingresos_inventario (sumando al stock persistido)
 *   4) los aliases aprendidos en public.factura_aliases
 */
inventarioRouter.post('/ingresos', async (req, res) => {
  const configError = assertDbConfigured()
  if (configError) {
    return res.status(500).json({ error: configError })
  }

  const body = req.body as Partial<{
    hora: string
    newPacas: PacaApi[]
    entries: Array<{
      pacaCodigo: string
      nombre: string
      cantidadPacas: number
      unidadesSueltas: number
      unidadesPorPaca: number
      unidadesAgregadas: number
      costoPaca: number | null
      origen: 'factura' | 'manual'
    }>
    aliases: Record<string, string>
  }>

  const entriesInput = Array.isArray(body?.entries) ? body.entries : []
  if (entriesInput.length === 0) {
    return res.status(400).json({ error: 'No hay filas válidas para agregar al inventario.' })
  }

  const hora =
    body?.hora || new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })
  const newPacas = Array.isArray(body?.newPacas) ? body.newPacas : []
  const aliasesInput = body?.aliases && typeof body.aliases === 'object' ? body.aliases : {}

  const client = await pool.connect()
  try {
    await client.query('begin')

    // 1. Guardar pacas nuevas (si hay)
    if (newPacas.length > 0) {
      const { rows: maxRows } = await client.query<{ next_orden: number }>(
        'select coalesce(max(orden), 0) + 1 as next_orden from public.pacas'
      )
      let nextOrden = Number(maxRows[0]?.next_orden ?? 1)

      for (const p of newPacas) {
        await client.query(
          `insert into public.pacas (
             codigo, nombre, precio, unidades_por_paca,
             stock_inicial_pacas, stock_inicial_unidades,
             precio_estimado, cruce_aproximado, nota, orden
           ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           on conflict (codigo) do update set
             nombre = excluded.nombre,
             precio = excluded.precio,
             unidades_por_paca = excluded.unidades_por_paca,
             precio_estimado = excluded.precio_estimado,
             cruce_aproximado = excluded.cruce_aproximado,
             nota = excluded.nota`,
          [
            p.codigo.trim(),
            p.nombre.trim(),
            Math.max(0, Number(p.precio ?? 0)),
            Math.max(1, Math.round(Number(p.unidadesPorPaca ?? 1))),
            Math.max(0, Math.round(Number(p.stockInicialPacas ?? 0))),
            Math.max(0, Math.round(Number(p.stockInicialUnidades ?? 0))),
            Boolean(p.precioEstimado),
            Boolean(p.cruceAproximado),
            p.nota ?? null,
            nextOrden++,
          ]
        )

        const unidades = Array.isArray(p.unidades) ? p.unidades : []
        for (let i = 0; i < unidades.length; i++) {
          const u = unidades[i]
          await client.query(
            `insert into public.paca_unidades (
               codigo, paca_codigo, nombre, precio, precio_estimado, orden
             ) values ($1, $2, $3, $4, $5, $6)
             on conflict (codigo) do update set
               paca_codigo = excluded.paca_codigo,
               nombre = excluded.nombre,
               precio = excluded.precio,
               precio_estimado = excluded.precio_estimado`,
            [
              u.codigo.trim(),
              p.codigo.trim(),
              u.nombre.trim(),
              Math.max(0, Number(u.precio ?? 0)),
              Boolean(u.precioEstimado),
              i + 1,
            ]
          )
        }
      }
    }

    // 2. Crear lote de ingreso
    const totalPacas = entriesInput.reduce((s, e) => s + Number(e.cantidadPacas || 0), 0)
    const totalUnidades = entriesInput.reduce((s, e) => s + Number(e.unidadesAgregadas || 0), 0)
    const costoTotal = entriesInput.reduce((s, e) => {
      const c = e.costoPaca === null ? 0 : Number(e.costoPaca)
      return s + (c > 0 ? Number(e.cantidadPacas || 0) * c : 0)
    }, 0)
    const pacasNuevasCodes = newPacas.map((p) => p.codigo.trim())

    const { rows: batchRows } = await client.query<LoteIngresoDbRow>(
      `insert into public.lotes_ingreso (hora, filas, pacas, unidades, costo_total, pacas_nuevas)
       values ($1, $2, $3, $4, $5, $6)
       returning lote, hora, filas, pacas, unidades, costo_total, pacas_nuevas`,
      [hora, entriesInput.length, totalPacas, totalUnidades, costoTotal, pacasNuevasCodes]
    )
    const batch = mapLoteIngreso(batchRows[0])

    // 3. Insertar cada entrada de inventario
    const insertedEntries = []
    for (const e of entriesInput) {
      const costo =
        e.costoPaca !== null && e.costoPaca !== undefined && Number(e.costoPaca) > 0
          ? Number(e.costoPaca)
          : null
      const { rows: entryRows } = await client.query<IngresoDbRow>(
        `insert into public.ingresos_inventario (
           lote, hora, paca_codigo, nombre,
           cantidad_pacas, unidades_sueltas, unidades_por_paca,
           unidades_agregadas, costo_paca, origen
         ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         returning
           id, lote, hora, paca_codigo, nombre,
           cantidad_pacas, unidades_sueltas, unidades_por_paca,
           unidades_agregadas, costo_paca, origen, creado_en`,
        [
          batch.lote,
          hora,
          e.pacaCodigo.trim(),
          e.nombre.trim(),
          Math.max(0, Math.round(Number(e.cantidadPacas || 0))),
          Math.max(0, Math.round(Number(e.unidadesSueltas || 0))),
          Math.max(1, Math.round(Number(e.unidadesPorPaca || 1))),
          Math.max(1, Math.round(Number(e.unidadesAgregadas || 1))),
          costo,
          e.origen === 'manual' ? 'manual' : 'factura',
        ]
      )
      insertedEntries.push(mapIngreso(entryRows[0]))
    }

    // 4. Guardar aliases aprendidos
    for (const [nombreNorm, pacaCodigo] of Object.entries(aliasesInput)) {
      if (!nombreNorm.trim() || !pacaCodigo.trim()) continue
      await client.query(
        `insert into public.factura_aliases (nombre_normalizado, paca_codigo, actualizado_en)
         values ($1, $2, now())
         on conflict (nombre_normalizado) do update set
           paca_codigo = excluded.paca_codigo,
           actualizado_en = now()`,
        [nombreNorm.trim(), pacaCodigo.trim()]
      )
    }

    await client.query('commit')
    return res.status(201).json({ batch, entries: insertedEntries, newPacas })
  } catch (err) {
    await client.query('rollback')
    const message = err instanceof Error ? err.message : 'Error guardando el ingreso de inventario.'
    console.error('Error en POST /api/inventario/ingresos:', message)
    return res.status(500).json({ error: message })
  } finally {
    client.release()
  }
})

/**
 * DELETE /api/inventario/ingresos/:lote
 * Deshace un ingreso de inventario si el stock restante no queda negativo.
 */
inventarioRouter.delete('/ingresos/:lote', async (req, res) => {
  const configError = assertDbConfigured()
  if (configError) {
    return res.status(500).json({ error: configError })
  }

  const lote = Number(req.params.lote)
  if (!Number.isInteger(lote) || lote < 1) {
    return res.status(400).json({ error: 'Número de lote inválido.' })
  }

  const client = await pool.connect()
  try {
    await client.query('begin')

    const { rows: batchRows } = await client.query<LoteIngresoDbRow>(
      `select lote, hora, filas, pacas, unidades, costo_total, pacas_nuevas
       from public.lotes_ingreso
       where lote = $1`,
      [lote]
    )
    if (batchRows.length === 0) {
      await client.query('rollback')
      return res.json({ ok: true, removedPacas: [] })
    }
    const batch = mapLoteIngreso(batchRows[0])

    const { rows: checkRows } = await client.query<{
      paca_codigo: string
      nombre: string
      unidades_lote: string
      stock_actual_unidades: string
    }>(
      `select
         i.paca_codigo,
         v.nombre,
         sum(i.unidades_agregadas)::text as unidades_lote,
         v.stock_actual_unidades::text as stock_actual_unidades
       from public.ingresos_inventario i
       join public.vista_inventario_actual v on v.codigo = i.paca_codigo
       where i.lote = $1
       group by i.paca_codigo, v.nombre, v.stock_actual_unidades`,
      [lote]
    )

    for (const row of checkRows) {
      if (Number(row.stock_actual_unidades) - Number(row.unidades_lote) < 0) {
        await client.query('rollback')
        return res.status(409).json({
          error: `No se puede deshacer el ingreso #${lote} porque ya se vendieron unidades de "${row.nombre}". Quita primero esas ventas.`,
        })
      }
    }

    await client.query('delete from public.lotes_ingreso where lote = $1', [lote])

    const removedPacas: string[] = []
    for (const code of batch.pacasNuevas) {
      const { rows: refRows } = await client.query<{ refs: string }>(
        `select (
           (select count(*) from public.ventas_inventario where paca_codigo = $1) +
           (select count(*) from public.ingresos_inventario where paca_codigo = $1)
         )::text as refs`,
        [code]
      )
      if (Number(refRows[0]?.refs ?? 0) === 0) {
        await client.query('delete from public.pacas where codigo = $1', [code])
        removedPacas.push(code)
      }
    }

    await client.query('commit')
    return res.json({ ok: true, removedPacas })
  } catch (err) {
    await client.query('rollback')
    const message = err instanceof Error ? err.message : 'Error deshaciendo ingreso.'
    console.error(`Error en DELETE /api/inventario/ingresos/${lote}:`, message)
    return res.status(500).json({ error: message })
  } finally {
    client.release()
  }
})

/**
 * POST /api/inventario/reiniciar
 * Limpia ventas, importaciones e ingresos en Supabase y elimina las pacas creadas desde facturas.
 */
inventarioRouter.post('/reiniciar', async (_req, res) => {
  const configError = assertDbConfigured()
  if (configError) {
    return res.status(500).json({ error: configError })
  }

  const client = await pool.connect()
  try {
    await client.query('begin')

    const { rows: newPacaRows } = await client.query<{ pacas_nuevas: string[] | null }>(
      'select pacas_nuevas from public.lotes_ingreso'
    )
    const pacasNuevas = Array.from(
      new Set(newPacaRows.flatMap((r) => (Array.isArray(r.pacas_nuevas) ? r.pacas_nuevas : [])))
    )

    await client.query('delete from public.ventas_inventario')
    await client.query('delete from public.lotes_importacion')
    await client.query('delete from public.ingresos_inventario')
    await client.query('delete from public.lotes_ingreso')

    if (pacasNuevas.length > 0) {
      await client.query('delete from public.pacas where codigo = any($1::text[])', [pacasNuevas])
    }

    await client.query('commit')
    return res.json({ ok: true })
  } catch (err) {
    await client.query('rollback')
    const message = err instanceof Error ? err.message : 'Error reiniciando movimientos.'
    console.error('Error en POST /api/inventario/reiniciar:', message)
    return res.status(500).json({ error: message })
  } finally {
    client.release()
  }
})

/**
 * POST /api/inventario/pacas
 * Crea o actualiza una paca y sus unidades asociadas en Supabase.
 */
inventarioRouter.post('/pacas', async (req, res) => {
  const configError = assertDbConfigured()
  if (configError) {
    return res.status(500).json({ error: configError })
  }

  const body = req.body as Partial<PacaApi> | undefined
  if (!body?.codigo?.trim() || !body?.nombre?.trim()) {
    return res.status(400).json({ error: 'codigo y nombre son obligatorios.' })
  }

  const precio = Number(body.precio ?? 0)
  const unidadesPorPaca = Number(body.unidadesPorPaca ?? 0)
  const stockInicialPacas = Number(body.stockInicialPacas ?? 0)
  const stockInicialUnidades = Number(body.stockInicialUnidades ?? 0)

  if (!Number.isInteger(unidadesPorPaca) || unidadesPorPaca < 1) {
    return res.status(400).json({ error: 'unidadesPorPaca debe ser un entero mayor a 0.' })
  }
  if (Number.isNaN(precio) || precio < 0) {
    return res.status(400).json({ error: 'precio debe ser mayor o igual a 0.' })
  }

  const client = await pool.connect()
  try {
    await client.query('begin')

    const { rows: maxRows } = await client.query<{ next_orden: number }>(
      'select coalesce(max(orden), 0) + 1 as next_orden from public.pacas'
    )
    const nextOrden = Number(maxRows[0]?.next_orden ?? 1)

    await client.query(
      `insert into public.pacas (
         codigo, nombre, precio, unidades_por_paca,
         stock_inicial_pacas, stock_inicial_unidades,
         precio_estimado, cruce_aproximado, nota, orden
       ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       on conflict (codigo) do update set
         nombre = excluded.nombre,
         precio = excluded.precio,
         unidades_por_paca = excluded.unidades_por_paca,
         stock_inicial_pacas = excluded.stock_inicial_pacas,
         stock_inicial_unidades = excluded.stock_inicial_unidades,
         precio_estimado = excluded.precio_estimado,
         cruce_aproximado = excluded.cruce_aproximado,
         nota = excluded.nota`,
      [
        body.codigo.trim(),
        body.nombre.trim(),
        precio,
        unidadesPorPaca,
        Math.max(0, Math.round(stockInicialPacas)),
        Math.max(0, Math.round(stockInicialUnidades)),
        Boolean(body.precioEstimado),
        Boolean(body.cruceAproximado),
        body.nota ?? null,
        nextOrden,
      ]
    )

    const unidades = Array.isArray(body.unidades) ? body.unidades : []
    for (let i = 0; i < unidades.length; i++) {
      const u = unidades[i]
      if (!u?.codigo?.trim() || !u?.nombre?.trim()) continue
      await client.query(
        `insert into public.paca_unidades (
           codigo, paca_codigo, nombre, precio, precio_estimado, orden
         ) values ($1, $2, $3, $4, $5, $6)
         on conflict (codigo) do update set
           paca_codigo = excluded.paca_codigo,
           nombre = excluded.nombre,
           precio = excluded.precio,
           precio_estimado = excluded.precio_estimado`,
        [
          u.codigo.trim(),
          body.codigo.trim(),
          u.nombre.trim(),
          Math.max(0, Number(u.precio ?? 0)),
          Boolean(u.precioEstimado),
          i + 1,
        ]
      )
    }

    await client.query('commit')
    return res.status(201).json({ ok: true, codigo: body.codigo.trim() })
  } catch (err) {
    await client.query('rollback')
    const message = err instanceof Error ? err.message : 'Error guardando paca.'
    console.error('Error en POST /api/inventario/pacas:', message)
    return res.status(500).json({ error: message })
  } finally {
    client.release()
  }
})
