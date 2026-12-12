import React, { useEffect, useMemo, useRef, useState } from 'react'

/* ------------------------------------------------------------------ */
/* Tipos (reflejan la estructura de inventario.json)                   */
/*                                                                     */
/* Cualquier producto solo necesita: codigo, nombre y precio.          */
/* Una paca además indica cuántas unidades trae, su inventario inicial */
/* y la lista de unidades (sabores/presentaciones) que salen de ella.  */
/* ------------------------------------------------------------------ */

type Producto = {
  codigo: string
  nombre: string
  precio: number
  /** true si el precio no venía en el listado original */
  precioEstimado?: boolean
}

type Paca = Producto & {
  unidadesPorPaca: number
  stockInicialPacas: number
  /** unidades sueltas (sin paca cerrada) que hay al inicio; comparten inventario entre todos los sabores */
  stockInicialUnidades?: number
  unidades: Producto[]
  cruceAproximado?: boolean
  nota?: string
  /** entrada de recibo que creó este producto (solo existe durante la sesión) */
  creadaEnLote?: number
}

type Database = { pacas: Paca[] }

/** Existencia de una paca: pacas cerradas + unidades sueltas (un solo conjunto para todos sus sabores) */
type Existencia = { pacas: number; sueltas: number }

/**
 * Resultado de vender `cantidad` de una paca o de una unidad.
 * - Paca: sale de las pacas cerradas.
 * - Unidad: primero salen las sueltas; si no alcanzan, se abren las pacas necesarias.
 * Si el resultado trae `pacas < 0`, no había inventario suficiente.
 */
const descontar = (
  e: Existencia,
  tipo: 'paca' | 'unidad',
  cantidad: number,
  unidadesPorPaca: number
): Existencia => {
  if (tipo === 'paca') return { pacas: e.pacas - cantidad, sueltas: e.sueltas }
  if (cantidad <= e.sueltas) return { pacas: e.pacas, sueltas: e.sueltas - cantidad }
  const abrir = Math.ceil((cantidad - e.sueltas) / unidadesPorPaca)
  return { pacas: e.pacas - abrir, sueltas: e.sueltas + abrir * unidadesPorPaca - cantidad }
}

type CatalogItem = {
  tipo: 'paca' | 'unidad'
  codigo: string
  nombre: string
  precio: number
  precioEstimado?: boolean
  paca: Paca // la paca de la que se descuenta el inventario
  texto: string // código + nombre normalizados, para buscar
}

type SaleRecord = {
  id: number
  hora: string
  tipo: 'paca' | 'unidad'
  codigo: string
  nombre: string
  cantidad: number
  precio: number // precio de una paca o de una unidad al momento de la venta
  pacaCodigo: string
  unidadesDescontadas: number
  origen?: 'manual' | 'importado'
  /** número de la importación, para poder deshacerla completa */
  lote?: number
}

/* Entrada de inventario leyendo un recibo con la API de Claude (ver server/app.ts) */

type ReciboLinea = { cantidad: number; nombre: string; precioUnitario: number; total: number }

type ReciboLeido = {
  items: ReciboLinea[]
  totalRecibo: number | null
  advertencias: string[]
}

type EntradaLinea = {
  key: number
  nombre: string // como se leyó en el recibo
  cantidad: string // cajas (editable)
  precioUnitario: number
  total: number
  destino: string // código de la paca elegida, o NUEVA
  unidadesPorPaca: string // solo para productos nuevos
  precioVenta: string // solo para productos nuevos
  incluir: boolean
}

type EntradaFila = EntradaLinea & { cant: number; error: string; avisos: string[] }

type EntryRecord = {
  id: number
  lote: number
  hora: string
  pacaCodigo: string
  nombre: string
  cantidad: number // pacas
  costo: number // precio de compra por paca
  unidadesAgregadas: number
}

type EntryBatch = { lote: number; hora: string; lineas: number; pacas: number; costo: number }

type ImportEstado ='ok' | 'sin_coincidencia' | 'ambiguo' | 'cantidad_invalida' | 'sin_inventario'

type ImportRow = {
  fila: number
  cantidad: number // NaN si no se pudo leer
  codigoHoja: string
  nombreHoja: string
  precioHoja: number
  ventaHoja: number
  item?: CatalogItem
  coincidencia?: 'código' | 'nombre'
  estado: ImportEstado
  precio: number // precio con el que se registra la venta
  unidadesDescontadas: number
  avisos: string[]
}

type ImportAnalysis = {
  error: string
  rows: ImportRow[]
  /** texto normalizado: sirve para detectar la misma tabla importada dos veces */
  firma: string
  repetidaDe: number | null
}

type ImportBatch = {
  lote: number
  hora: string
  filas: number
  omitidas: number
  dinero: number
  firma: string
}

/* ------------------------------------------------------------------ */
/* Constantes y utilidades                                             */
/* ------------------------------------------------------------------ */

// El archivo debe estar en la carpeta public/ del proyecto
const DB_URL = '/inventario.json'

const money = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
})
const num = new Intl.NumberFormat('es-CO')

/** Minúsculas y sin tildes: "PIÑA" y "pina" se buscan igual. */
const norm = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Convierte el texto de un input en un entero >= 0 (o NaN si es inválido). */
const parseQty = (value: string): number => {
  if (value.trim() === '') return 0
  const n = Number(value)
  return Number.isInteger(n) && n >= 0 ? n : NaN
}

const normName = (s: string) => norm(s).replace(/\s+/g, ' ').trim()
const normCode = (s: string) => norm(s).replace(/\s+/g, '')

/**
 * Números como los muestra Google Sheets en Colombia:
 * "2,000" = 2 (coma decimal) y "10.700" = 10700 (punto de miles).
 */
const parseNumber = (raw: string): number => {
  let s = raw.replace(/[^\d.,-]/g, '')
  if (s === '' || s === '-') return NaN
  const comma = s.lastIndexOf(',')
  const dot = s.lastIndexOf('.')
  if (comma >= 0 && dot >= 0) {
    // el último separador es el decimal
    s = comma > dot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  } else if (comma >= 0) {
    s = s.split(',').length > 2 ? s.replace(/,/g, '') : s.replace(',', '.')
  } else if (dot >= 0 && /^-?\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '')
  }
  return Number(s)
}

/** Lee texto separado por tabulaciones (copiado de Sheets) o por comas / punto y coma (CSV). */
const parseDelimited = (text: string, delim: string): string[][] => {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === delim) {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }
  row.push(field)
  rows.push(row)
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

// Nombres de columna aceptados en la primera fila de la tabla (sin tildes, en minúsculas)
const HEADERS: Record<'cantidad' | 'codigo' | 'nombre' | 'precio' | 'venta', string[]> = {
  cantidad: ['cantidad', 'cant', 'cantidades', 'qty'],
  codigo: ['referencia', 'codigo', 'cod', 'ref', 'sku'],
  nombre: ['articulo', 'producto', 'nombre', 'descripcion'],
  precio: ['precio', 'precio unitario', 'precio unidad', 'valor unitario'],
  venta: ['venta', 'total', 'subtotal', 'valor venta', 'valor total'],
}

const ESTADO_LABEL: Record<ImportEstado, { texto: string; clase: string }> = {
  ok: { texto: 'Lista', clase: 'bg-emerald-100 text-emerald-800' },
  sin_coincidencia: { texto: 'No encontrado', clase: 'bg-red-100 text-red-800' },
  ambiguo: { texto: 'Nombre repetido', clase: 'bg-red-100 text-red-800' },
  cantidad_invalida: { texto: 'Cantidad inválida', clase: 'bg-red-100 text-red-800' },
  sin_inventario: { texto: 'Sin inventario', clase: 'bg-amber-100 text-amber-800' },
}

// Endpoint que lee el recibo con la API de Claude. En desarrollo apunta al servidor de server/
// mediante un proxy de Vite (ver vite.config.ts) para no exponer la clave ni configurar CORS.
const RECIBO_API_URL = '/api/leer-recibo'
const MAX_SIDE = 1568 // lado mayor de la foto enviada: la API no aprovecha más resolución
const NUEVA = '__nueva__'

/** Reduce la foto a un JPEG de máximo MAX_SIDE px y la devuelve en base64 (sin el prefijo data:). */
const fileToJpegBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(img.width * scale))
      canvas.height = Math.max(1, Math.round(img.height * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) return reject(new Error('El navegador no pudo procesar la imagen.'))
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      resolve(canvas.toDataURL('image/jpeg', 0.85).split(',')[1] ?? '')
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('No se pudo abrir la imagen. Usa una foto JPG o PNG.'))
    }
    img.src = url
  })

const findDuplicateCodes = (db: Database): string[] => {
  const seen = new Set<string>()
  const dup = new Set<string>()
  db.pacas.forEach((p) =>
    [p as Producto, ...p.unidades].forEach((x) => {
      if (seen.has(x.codigo)) dup.add(x.codigo)
      else seen.add(x.codigo)
    })
  )
  return Array.from(dup)
}

const inputClass =
  'w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 ' +
  'placeholder:text-stone-400 focus:border-stone-500 focus:outline-none focus:ring-2 focus:ring-stone-300'

/* ------------------------------------------------------------------ */
/* Componente                                                          */
/* ------------------------------------------------------------------ */

export const Inventario = () => {
  const [db, setDb] = useState<Database | null>(null)
  const [loadError, setLoadError] = useState('')

  const [records, setRecords] = useState<SaleRecord[]>([])
  const nextId = useRef(1)
  const nextLote = useRef(1)

  const [query, setQuery] = useState('')
  const [selectedCode, setSelectedCode] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [qtyText, setQtyText] = useState('1')
  const [error, setError] = useState('')
  const [showReport, setShowReport] = useState(false)

  // Importación de informes (Google Sheets / CSV)
  const [showImport, setShowImport] = useState(false)
  const [importText, setImportText] = useState('')
  const [importFileError, setImportFileError] = useState('')
  const [imports, setImports] = useState<ImportBatch[]>([])

  // Entrada de inventario desde un recibo (foto) y productos creados a partir de él
  const [showEntrada, setShowEntrada] = useState(false)
  const [extraPacas, setExtraPacas] = useState<Paca[]>([])
  const [entries, setEntries] = useState<EntryRecord[]>([])
  const [entryBatches, setEntryBatches] = useState<EntryBatch[]>([])
  const [lineas, setLineas] = useState<EntradaLinea[]>([])
  const [totalRecibo, setTotalRecibo] = useState<number | null>(null)
  const [advertencias, setAdvertencias] = useState<string[]>([])
  const [fotoUrl, setFotoUrl] = useState('')
  const [leyendo, setLeyendo] = useState(false)
  const [entradaError, setEntradaError] = useState('')
  const nextLinea = useRef(1)

  const searchRef = useRef<HTMLInputElement>(null)
  const qtyRef = useRef<HTMLInputElement>(null)

  /* --------------------------- Carga del JSON ------------------------ */

  useEffect(() => {
    let cancelled = false
    fetch(DB_URL)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return res.json() as Promise<Database>
      })
      .then((data) => {
        if (cancelled) return
        const dup = findDuplicateCodes(data)
        if (dup.length > 0) {
          setLoadError(`Hay códigos repetidos en ${DB_URL}: ${dup.join(', ')}.`)
        } else {
          setDb(data)
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setLoadError(`No se pudo cargar ${DB_URL} (${err.message}).`)
      })
    return () => {
      cancelled = true
    }
  }, [])

  /* ----------------------------- Derivados --------------------------- */

  // Pacas del JSON + las creadas desde recibos durante esta sesión
  const allPacas = useMemo<Paca[]>(() => (db ? [...db.pacas, ...extraPacas] : []), [db, extraPacas])
  const pacasByCode = useMemo(() => new Map(allPacas.map((p) => [p.codigo, p] as const)), [allPacas])

  // Todos los productos vendibles (pacas y unidades) en una sola lista
  const catalog = useMemo<CatalogItem[]>(() => {
    return allPacas.flatMap((p) => [
      {
        tipo: 'paca' as const,
        codigo: p.codigo,
        nombre: p.nombre,
        precio: p.precio,
        precioEstimado: p.precioEstimado,
        paca: p,
        texto: norm(`${p.codigo} ${p.nombre}`),
      },
      ...p.unidades.map((u) => ({
        tipo: 'unidad' as const,
        codigo: u.codigo,
        nombre: u.nombre,
        precio: u.precio,
        precioEstimado: u.precioEstimado,
        paca: p,
        texto: norm(`${u.codigo} ${u.nombre}`),
      })),
    ])
  }, [allPacas])

  const byCode = useMemo(() => new Map(catalog.map((c) => [c.codigo, c] as const)), [catalog])

  // Inventario inicial por paca: pacas cerradas + unidades sueltas
  // (todas las unidades/sabores de una paca comparten el mismo inventario)
  const baseStock = useMemo(() => {
    const base: Record<string, Existencia> = {}
    allPacas.forEach((p) => {
      base[p.codigo] = { pacas: p.stockInicialPacas, sueltas: p.stockInicialUnidades ?? 0 }
    })
    return base
  }, [allPacas])

  // Existencia actual = inicial + entradas de recibos - lo vendido en los registros
  const existencia = useMemo(() => {
    const left: Record<string, Existencia> = {}
    Object.keys(baseStock).forEach((c) => {
      left[c] = { ...baseStock[c] }
    })
    entries.forEach((e) => {
      const x = left[e.pacaCodigo] ?? { pacas: 0, sueltas: 0 }
      left[e.pacaCodigo] = { pacas: x.pacas + e.cantidad, sueltas: x.sueltas }
    })
    records.forEach((r) => {
      const p = pacasByCode.get(r.pacaCodigo)
      if (!p) return
      left[r.pacaCodigo] = descontar(
        left[r.pacaCodigo] ?? { pacas: 0, sueltas: 0 },
        r.tipo,
        r.cantidad,
        p.unidadesPorPaca
      )
    })
    return left
  }, [baseStock, entries, records, pacasByCode])

  // Unidades totales por paca = pacas cerradas × unidades por paca + sueltas
  const stock = useMemo(() => {
    const total: Record<string, number> = {}
    allPacas.forEach((p) => {
      const e = existencia[p.codigo] ?? { pacas: 0, sueltas: 0 }
      total[p.codigo] = e.pacas * p.unidadesPorPaca + e.sueltas
    })
    return total
  }, [allPacas, existencia])

  const totals = useMemo(() => {
    // Las pacas se venden completas: solo cuentan las pacas cerradas
    const packs = allPacas.reduce((s, p) => s + (existencia[p.codigo]?.pacas ?? 0), 0)
    const units = allPacas.reduce((s, p) => s + (stock[p.codigo] ?? 0), 0)
    const entradasPacas = entries.reduce((s, e) => s + e.cantidad, 0)
    const entradasUnidades = entries.reduce((s, e) => s + e.unidadesAgregadas, 0)
    const initPacks = allPacas.reduce((s, p) => s + p.stockInicialPacas, 0) + entradasPacas
    const initUnits =
      allPacas.reduce(
        (s, p) => s + p.stockInicialPacas * p.unidadesPorPaca + (p.stockInicialUnidades ?? 0),
        0
      ) + entradasUnidades
    return { packs, units, initPacks, initUnits, entradasPacas }
  }, [allPacas, existencia, stock, entries])

  const report = useMemo(() => {
    const map = new Map<
      string,
      { tipo: SaleRecord['tipo']; codigo: string; nombre: string; cantidad: number; dinero: number }
    >()
    records.forEach((r) => {
      const prev = map.get(r.codigo) ?? {
        tipo: r.tipo,
        codigo: r.codigo,
        nombre: r.nombre,
        cantidad: 0,
        dinero: 0,
      }
      prev.cantidad += r.cantidad
      prev.dinero += r.cantidad * r.precio
      map.set(r.codigo, prev)
    })
    const rows = Array.from(map.values()).sort((a, b) =>
      a.tipo === b.tipo ? a.nombre.localeCompare(b.nombre) : a.tipo === 'paca' ? -1 : 1
    )
    const pacasVendidas = rows.filter((r) => r.tipo === 'paca').reduce((s, r) => s + r.cantidad, 0)
    const unidadesVendidas = rows
      .filter((r) => r.tipo === 'unidad')
      .reduce((s, r) => s + r.cantidad, 0)
    const dinero = rows.reduce((s, r) => s + r.dinero, 0)
    const unidadesDescontadas = records.reduce((s, r) => s + r.unidadesDescontadas, 0)
    return { rows, pacasVendidas, unidadesVendidas, dinero, unidadesDescontadas }
  }, [records])

  // Resultados de la búsqueda: por código o por nombre (todas las palabras deben aparecer)
  const results = useMemo(() => {
    const q = query.trim()
    const tokens = norm(q).split(/\s+/).filter(Boolean)
    const list = tokens.length === 0 ? catalog : catalog.filter((c) => tokens.every((t) => c.texto.includes(t)))
    return [...list].sort((a, b) => Number(b.codigo === q) - Number(a.codigo === q))
  }, [catalog, query])

  // Índices para cruzar la tabla importada: por código y por nombre (sin tildes ni espacios extra)
  const importLookup = useMemo(() => {
    const byCodeN = new Map<string, CatalogItem>()
    const byNameN = new Map<string, CatalogItem[]>()
    catalog.forEach((c) => {
      const code = normCode(c.codigo)
      if (code && !byCodeN.has(code)) byCodeN.set(code, c)
      const name = normName(c.nombre)
      byNameN.set(name, [...(byNameN.get(name) ?? []), c])
    })
    return { byCodeN, byNameN }
  }, [catalog])

  // Revisión en vivo de la tabla pegada: qué filas se pueden importar y cuáles no
  const analysis = useMemo<ImportAnalysis>(() => {
    const vacio: ImportAnalysis = { error: '', rows: [], firma: '', repetidaDe: null }
    const text = importText.replace(/^﻿/, '').replace(/^[\r\n]+/, '')
    if (text.trim() === '') return vacio

    const firstLine = text.split(/\r?\n/, 1)[0]
    const count = (ch: string) => firstLine.split(ch).length - 1
    const delim = count('\t') > 0 ? '\t' : count(';') > count(',') ? ';' : ','
    const table = parseDelimited(text, delim)
    if (table.length === 0) return vacio

    const headers = table[0].map(normName)
    const col = (key: keyof typeof HEADERS) => headers.findIndex((h) => HEADERS[key].includes(h))
    const iCant = col('cantidad')
    const iCod = col('codigo')
    const iNom = col('nombre')
    const iPre = col('precio')
    const iVen = col('venta')
    if (iCant < 0 || (iCod < 0 && iNom < 0)) {
      return {
        ...vacio,
        error:
          'No encontré las columnas «cantidad» y «referencia» (o «articulo») en la primera fila. Copia la tabla incluyendo los encabezados.',
      }
    }

    const firma = normName(text)
    // existencia que va quedando a medida que se aceptan filas
    const left: Record<string, Existencia> = { ...existencia }
    const rows: ImportRow[] = []

    table.slice(1).forEach((cells) => {
      const get = (i: number) => (i >= 0 ? (cells[i] ?? '').trim() : '')
      const codigoHoja = get(iCod)
      const nombreHoja = get(iNom)
      if (!codigoHoja && !nombreHoja) return // fila vacía o de totales

      const cantidad = parseNumber(get(iCant))
      const precioHoja = parseNumber(get(iPre))
      const ventaHoja = parseNumber(get(iVen))
      const avisos: string[] = []

      let item: CatalogItem | undefined
      let coincidencia: ImportRow['coincidencia']
      let ambiguo = false
      const porCodigo = codigoHoja ? importLookup.byCodeN.get(normCode(codigoHoja)) : undefined
      if (porCodigo) {
        item = porCodigo
        coincidencia = 'código'
      } else if (nombreHoja) {
        const candidatos = importLookup.byNameN.get(normName(nombreHoja)) ?? []
        if (candidatos.length === 1) {
          item = candidatos[0]
          coincidencia = 'nombre'
        } else if (candidatos.length > 1) {
          ambiguo = true
        }
      }

      let estado: ImportEstado = 'ok'
      let precio = precioHoja
      let unidadesDescontadas = 0

      if (!item) {
        estado = ambiguo ? 'ambiguo' : 'sin_coincidencia'
      } else {
        precio = precioHoja > 0 ? precioHoja : item.precio
        if (!Number.isInteger(cantidad) || cantidad < 1) {
          estado = 'cantidad_invalida'
        } else {
          unidadesDescontadas = item.tipo === 'paca' ? cantidad * item.paca.unidadesPorPaca : cantidad
          const disponible = left[item.paca.codigo] ?? { pacas: 0, sueltas: 0 }
          const resultado = descontar(disponible, item.tipo, cantidad, item.paca.unidadesPorPaca)
          if (resultado.pacas < 0) {
            estado = 'sin_inventario'
          } else {
            left[item.paca.codigo] = resultado
          }
          if (precioHoja > 0 && precioHoja !== item.precio) {
            avisos.push(
              `Precio del Sheet ${money.format(precioHoja)} distinto al del catálogo (${money.format(item.precio)}); se usa el del Sheet.`
            )
          }
          if (!Number.isNaN(ventaHoja) && Math.abs(ventaHoja - cantidad * precio) > 1) {
            avisos.push(
              `La venta del Sheet (${money.format(ventaHoja)}) no coincide con cantidad × precio (${money.format(cantidad * precio)}).`
            )
          }
        }
      }

      rows.push({
        fila: rows.length + 1,
        cantidad,
        codigoHoja,
        nombreHoja,
        precioHoja,
        ventaHoja,
        item,
        coincidencia,
        estado,
        precio,
        unidadesDescontadas,
        avisos,
      })
    })

    const repetida = imports.find((b) => b.firma === firma)
    return { error: '', rows, firma, repetidaDe: repetida ? repetida.lote : null }
  }, [importText, importLookup, existencia, imports])

  const importSummary = useMemo(() => {
    const listas = analysis.rows.filter((r) => r.estado === 'ok')
    return {
      listas: listas.length,
      problemas: analysis.rows.length - listas.length,
      pacas: listas.filter((r) => r.item?.tipo === 'paca').reduce((s, r) => s + r.cantidad, 0),
      unidades: listas.filter((r) => r.item?.tipo === 'unidad').reduce((s, r) => s + r.cantidad, 0),
      dinero: listas.reduce((s, r) => s + r.cantidad * r.precio, 0),
    }
  }, [analysis])

  // Revisión de las líneas leídas del recibo: qué falta o está mal antes de agregarlas
  const entradaFilas = useMemo<EntradaFila[]>(
    () =>
      lineas.map((l) => {
        const cant = Number(l.cantidad)
        const cantidadValida = l.cantidad.trim() !== '' && Number.isInteger(cant) && cant >= 1
        const avisos: string[] = []
        let error = ''
        if (l.incluir) {
          if (!cantidadValida) {
            error = 'Cantidad inválida'
          } else if (l.destino === NUEVA) {
            const upp = Number(l.unidadesPorPaca)
            const pv = Number(l.precioVenta)
            if (l.unidadesPorPaca.trim() === '' || !Number.isInteger(upp) || upp < 1) {
              error = 'Indica cuántas unidades trae cada caja'
            } else if (l.precioVenta.trim() === '' || !(pv > 0)) {
              error = 'Indica el precio de venta de la caja'
            }
          } else if (!pacasByCode.has(l.destino)) {
            error = 'Producto no encontrado'
          }
        }
        if (cantidadValida && Math.abs(l.total - cant * l.precioUnitario) > 1) {
          avisos.push(
            `El total leído (${money.format(l.total)}) no coincide con cantidad × precio (${money.format(cant * l.precioUnitario)}).`
          )
        }
        return { ...l, cant, error, avisos }
      }),
    [lineas, pacasByCode]
  )

  const entradaResumen = useMemo(() => {
    const incluidas = entradaFilas.filter((f) => f.incluir)
    const validas = incluidas.filter((f) => f.error === '')
    const suma = validas.reduce((s, f) => s + f.cant * f.precioUnitario, 0)
    return {
      incluidas: incluidas.length,
      conError: incluidas.length - validas.length,
      pacas: incluidas.reduce((s, f) => s + (Number.isInteger(f.cant) && f.cant >= 1 ? f.cant : 0), 0),
      suma,
      cuadra: totalRecibo !== null && Math.abs(suma - totalRecibo) <= 1,
    }
  }, [entradaFilas, totalRecibo])

  // Productos creados desde recibos, listos para pegar en inventario.json
  const productosNuevosJson = useMemo(
    () =>
      JSON.stringify(
        extraPacas.map((p) => ({
          codigo: p.codigo,
          nombre: p.nombre,
          precio: p.precio,
          precioEstimado: true,
          unidadesPorPaca: p.unidadesPorPaca,
          stockInicialPacas: entries
            .filter((e) => e.pacaCodigo === p.codigo)
            .reduce((s, e) => s + e.cantidad, 0),
          stockInicialUnidades: 0,
          nota: p.nota,
          unidades: p.unidades,
        })),
        null,
        2
      ),
    [extraPacas, entries]
  )

  // La miniatura de la foto es una URL temporal: se libera al cambiarla o al cerrar el componente
  useEffect(() => {
    return () => {
      if (fotoUrl) URL.revokeObjectURL(fotoUrl)
    }
  }, [fotoUrl])

  const selected = selectedCode ? byCode.get(selectedCode) : undefined
  const qty = parseQty(qtyText)
  const previewTotal = selected && !Number.isNaN(qty) ? qty * selected.precio : 0

  useEffect(() => {
    if (open) document.getElementById(`opt-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  /* ----------------------------- Acciones ---------------------------- */

  const describeStock = (p: Paca) => {
    const e = existencia[p.codigo] ?? { pacas: 0, sueltas: 0 }
    const sueltas = e.sueltas > 0 ? ` + ${num.format(e.sueltas)} sueltas` : ''
    return `${num.format(e.pacas)} pacas${sueltas} (${num.format(stock[p.codigo] ?? 0)} und)`
  }

  const chooseItem = (item: CatalogItem) => {
    setSelectedCode(item.codigo)
    setQuery(item.nombre)
    setOpen(false)
    setError('')
    qtyRef.current?.focus()
    qtyRef.current?.select()
  }

  const onSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      setActive((i) => Math.min(i + 1, results.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Escape') {
      setOpen(false)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      // Un código exacto (p. ej. escaneado) tiene prioridad sobre la fila resaltada
      const pick = byCode.get(query.trim()) ?? results[active]
      if (pick) chooseItem(pick)
    }
  }

  const addRecord = () => {
    if (!selected) return setError('Busca y selecciona un producto por código o por nombre.')
    if (Number.isNaN(qty) || qty < 1) {
      return setError('La cantidad debe ser un número entero mayor a 0.')
    }

    const unidadesDescontadas = selected.tipo === 'paca' ? qty * selected.paca.unidadesPorPaca : qty
    const despues = descontar(
      existencia[selected.paca.codigo] ?? { pacas: 0, sueltas: 0 },
      selected.tipo,
      qty,
      selected.paca.unidadesPorPaca
    )
    if (despues.pacas < 0) {
      return setError(
        `No hay suficiente inventario en "${selected.paca.nombre}". Disponible: ${describeStock(selected.paca)}.`
      )
    }

    setRecords((r) => [
      ...r,
      {
        id: nextId.current++,
        hora: new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
        tipo: selected.tipo,
        codigo: selected.codigo,
        nombre: selected.nombre,
        cantidad: qty,
        precio: selected.precio,
        pacaCodigo: selected.paca.codigo,
        unidadesDescontadas,
      },
    ])
    setQuery('')
    setSelectedCode(null)
    setQtyText('1')
    setError('')
    searchRef.current?.focus()
  }

  const removeRecord = (id: number) => setRecords((r) => r.filter((x) => x.id !== id))

  // Aplica al inventario las filas "listas" de la tabla importada (cada fila es una venta)
  const importRows = () => {
    const lote = nextLote.current++
    const hora = new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })
    const nuevos: SaleRecord[] = []
    analysis.rows.forEach((r) => {
      if (r.estado !== 'ok' || !r.item) return
      nuevos.push({
        id: nextId.current++,
        hora,
        tipo: r.item.tipo,
        codigo: r.item.codigo,
        nombre: r.item.nombre,
        cantidad: r.cantidad,
        precio: r.precio,
        pacaCodigo: r.item.paca.codigo,
        unidadesDescontadas: r.unidadesDescontadas,
        origen: 'importado',
        lote,
      })
    })
    if (nuevos.length === 0) return
    setRecords((prev) => [...prev, ...nuevos])
    setImports((prev) => [
      ...prev,
      {
        lote,
        hora,
        filas: nuevos.length,
        omitidas: analysis.rows.length - nuevos.length,
        dinero: nuevos.reduce((s, r) => s + r.cantidad * r.precio, 0),
        firma: analysis.firma,
      },
    ])
    setImportText('')
  }

  // Quita todas las ventas de una importación y devuelve ese inventario
  const undoImport = (lote: number) => {
    setRecords((r) => r.filter((x) => x.lote !== lote))
    setImports((b) => b.filter((x) => x.lote !== lote))
  }

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImportFileError('')
    file
      .text()
      .then(setImportText)
      .catch(() => setImportFileError('No se pudo leer el archivo.'))
  }

  /* ---- Entrada de inventario por recibo ---- */

  const limpiarEntrada = () => {
    setLineas([])
    setTotalRecibo(null)
    setAdvertencias([])
    setEntradaError('')
    setFotoUrl('')
  }

  const updateLinea = (key: number, cambios: Partial<EntradaLinea>) =>
    setLineas((ls) => ls.map((l) => (l.key === key ? { ...l, ...cambios } : l)))

  // Reduce la foto, la envía al servidor (que llama a la API de Claude) y arma la tabla de revisión
  const onRecibo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    limpiarEntrada()
    setFotoUrl(URL.createObjectURL(file))
    setLeyendo(true)
    try {
      const imagen = await fileToJpegBase64(file)
      const res = await fetch(RECIBO_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imagen, tipo: 'image/jpeg' }),
      })
      const data = (await res.json().catch(() => null)) as (Partial<ReciboLeido> & { error?: string }) | null
      if (!res.ok || !data) throw new Error(data?.error ?? `El servidor respondió ${res.status}.`)
      const items = data.items ?? []
      if (items.length === 0) {
        throw new Error('No encontré líneas de detalle en la foto. Prueba con una foto más cercana y enfocada.')
      }
      // Si el nombre del recibo ya existe como paca, se agrega ahí; si no, se propone crearlo
      const porNombre = new Map(allPacas.map((p) => [normName(p.nombre), p] as const))
      setLineas(
        items.map((it) => ({
          key: nextLinea.current++,
          nombre: it.nombre,
          cantidad: String(it.cantidad),
          precioUnitario: it.precioUnitario,
          total: it.total,
          destino: porNombre.get(normName(it.nombre))?.codigo ?? NUEVA,
          unidadesPorPaca: '',
          precioVenta: String(it.precioUnitario),
          incluir: true,
        }))
      )
      setTotalRecibo(data.totalRecibo ?? null)
      setAdvertencias(data.advertencias ?? [])
    } catch (err) {
      setEntradaError(
        err instanceof TypeError
          ? 'No se pudo conectar con el servidor de lectura de recibos. ¿Está encendido (npx tsx server/index.ts)?'
          : err instanceof Error
            ? err.message
            : 'No se pudo leer el recibo.'
      )
    } finally {
      setLeyendo(false)
    }
  }

  // Suma las cajas al inventario y crea los productos nuevos que hagan falta
  const aplicarEntrada = () => {
    const listas = entradaFilas.filter((f) => f.incluir)
    if (listas.length === 0 || listas.some((f) => f.error !== '')) return

    const lote = nextLote.current++
    const hora = new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })

    const usados = new Set<string>()
    allPacas.forEach((p) => {
      usados.add(p.codigo)
      p.unidades.forEach((u) => usados.add(u.codigo))
    })
    const unico = (base: string) => {
      let codigo = base
      let n = 2
      while (usados.has(codigo)) codigo = `${base} (${n++})`
      usados.add(codigo)
      return codigo
    }

    const creadas = new Map<string, Paca>()
    const nuevas: EntryRecord[] = []
    listas.forEach((f) => {
      let paca: Paca | undefined
      if (f.destino === NUEVA) {
        const nombre = f.nombre.trim()
        const clave = normName(nombre)
        paca = creadas.get(clave)
        if (!paca) {
          const upp = Number(f.unidadesPorPaca)
          const pv = Number(f.precioVenta)
          paca = {
            codigo: unico(nombre),
            nombre,
            precio: pv,
            precioEstimado: true,
            unidadesPorPaca: upp,
            stockInicialPacas: 0,
            nota: 'Creado desde un recibo. Verifica las unidades por caja y los precios.',
            creadaEnLote: lote,
            unidades: [
              {
                codigo: unico(`${nombre} UNIDAD`),
                nombre: `${nombre} UNIDAD`,
                precio: Math.ceil(pv / upp / 100) * 100,
                precioEstimado: true,
              },
            ],
          }
          creadas.set(clave, paca)
        }
      } else {
        paca = pacasByCode.get(f.destino)
      }
      if (!paca) return
      nuevas.push({
        id: nextId.current++,
        lote,
        hora,
        pacaCodigo: paca.codigo,
        nombre: paca.nombre,
        cantidad: f.cant,
        costo: f.precioUnitario,
        unidadesAgregadas: f.cant * paca.unidadesPorPaca,
      })
    })

    if (creadas.size > 0) setExtraPacas((prev) => [...prev, ...Array.from(creadas.values())])
    setEntries((prev) => [...prev, ...nuevas])
    setEntryBatches((prev) => [
      ...prev,
      {
        lote,
        hora,
        lineas: nuevas.length,
        pacas: nuevas.reduce((s, x) => s + x.cantidad, 0),
        costo: nuevas.reduce((s, x) => s + x.cantidad * x.costo, 0),
      },
    ])
    limpiarEntrada()
  }

  // Quita una entrada solo si el inventario que sumó no se ha vendido ni lo usa otra entrada
  const undoEntrada = (lote: number) => {
    const delta: Record<string, number> = {}
    entries
      .filter((x) => x.lote === lote)
      .forEach((x) => {
        delta[x.pacaCodigo] = (delta[x.pacaCodigo] ?? 0) + x.cantidad
      })
    // las pacas que sumó la entrada deben seguir cerradas para poder quitarlas
    const sinInventario = Object.keys(delta).find((c) => (existencia[c]?.pacas ?? 0) - delta[c] < 0)
    const creadasAqui = extraPacas.filter((p) => p.creadaEnLote === lote)
    const enUso = creadasAqui.find(
      (p) =>
        entries.some((x) => x.lote !== lote && x.pacaCodigo === p.codigo) ||
        records.some((r) => r.pacaCodigo === p.codigo)
    )
    const bloqueada = sinInventario ?? enUso?.codigo
    if (bloqueada) {
      setEntradaError(
        `No se puede deshacer: el inventario de "${pacasByCode.get(bloqueada)?.nombre ?? bloqueada}" ya se vendió o lo usa otra entrada.`
      )
      return
    }
    setEntradaError('')
    setEntries((prev) => prev.filter((x) => x.lote !== lote))
    setEntryBatches((prev) => prev.filter((b) => b.lote !== lote))
    setExtraPacas((prev) => prev.filter((p) => p.creadaEnLote !== lote))
  }

  const resetAll = () => {
    setRecords([])
    setQuery('')
    setSelectedCode(null)
    setQtyText('1')
    setError('')
    setShowReport(false)
    setImportText('')
    setImportFileError('')
    setImports([])
    setExtraPacas([])
    setEntries([])
    setEntryBatches([])
    limpiarEntrada()
  }

  /* ------------------------------ Estados ---------------------------- */

  if (loadError) {
    return (
      <div className="min-h-screen bg-stone-100 p-8">
        <p
          role="alert"
          className="mx-auto max-w-xl rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          {loadError} Verifica que el archivo exista en la carpeta <code>public/</code>.
        </p>
      </div>
    )
  }

  if (!db) {
    return (
      <div className="min-h-screen bg-stone-100 p-8 text-center text-sm text-stone-600">
        Cargando inventario…
      </div>
    )
  }

  /* ------------------------------- Vista ----------------------------- */

  const soldLabel = `${num.format(report.pacasVendidas)} pacas · ${num.format(report.unidadesVendidas)} und`

  return (
    <div className="min-h-screen bg-stone-100 p-4 text-stone-900 sm:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              Simulador de ventas · Caja registradora
            </h1>
            <p className="mt-1 text-sm text-stone-600">
              Las unidades de una paca (sin importar el sabor) comparten su inventario. Las pacas se
              venden completas: solo cuentan las pacas enteras que quedan.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowImport((v) => !v)}
              aria-expanded={showImport}
              className="rounded-md border border-emerald-600 bg-white px-4 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
            >
              {showImport ? 'Ocultar importación' : 'Importar informe'}
            </button>
            <button
              type="button"
              onClick={() => setShowEntrada((v) => !v)}
              aria-expanded={showEntrada}
              className="rounded-md border border-amber-600 bg-white px-4 py-2 text-sm font-medium text-amber-700 hover:bg-amber-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600"
            >
              {showEntrada ? 'Ocultar entrada' : 'Entrada por recibo'}
            </button>
            <button
              type="button"
              onClick={() => setShowReport((v) => !v)}
              className="rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
            >
              {showReport ? 'Ocultar informe' : 'Generar informe'}
            </button>
            <button
              type="button"
              onClick={resetAll}
              className="rounded-md border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-500"
            >
              Reiniciar todo
            </button>
          </div>
        </header>

        {/* Importar informe */}
        {showImport && (
          <section
            aria-label="Importar informe de ventas"
            className="rounded-xl border border-t-4 border-stone-200 border-t-emerald-500 bg-white p-5"
          >
            <h2 className="text-lg font-semibold">Importar informe de ventas</h2>
            <p className="mt-1 text-sm text-stone-600">
              En Google Sheets selecciona la tabla <strong>con la fila de encabezados</strong> (cantidad,
              referencia, articulo, precio, venta), cópiala y pégala aquí, o sube el archivo descargado
              como CSV. Cada fila se busca por código y, si no aparece, por nombre; las que coinciden se
              descuentan del inventario como ventas.
            </p>

            <label htmlFor="importar" className="mt-4 block text-sm font-medium text-stone-700">
              Tabla del informe
            </label>
            <textarea
              id="importar"
              rows={6}
              spellCheck={false}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={
                'cantidad\treferencia\tarticulo\ttipoiva\tprecio\tventa\n2,000\t7707007200466\tAZUCAR BLANCO MAYAGUEZ X 2500 GR\t5% de IVA\t10.700\t21.400'
              }
              className={`${inputClass} mt-1 font-mono text-xs`}
            />

            <div className="mt-2 flex flex-wrap items-center gap-3">
              <input
                type="file"
                accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
                onChange={onFile}
                aria-label="Subir archivo CSV"
                className="text-sm file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-stone-300 file:bg-white file:px-3 file:py-2 file:text-sm file:font-medium file:text-stone-700 hover:file:bg-stone-50"
              />
              {importText !== '' && (
                <button
                  type="button"
                  onClick={() => setImportText('')}
                  className="text-sm text-stone-600 hover:underline"
                >
                  Limpiar
                </button>
              )}
            </div>
            {importFileError && (
              <p role="alert" className="mt-2 text-sm text-red-700">
                {importFileError}
              </p>
            )}
            {analysis.error && (
              <p role="alert" className="mt-3 text-sm text-red-700">
                {analysis.error}
              </p>
            )}

            {analysis.rows.length > 0 && (
              <div className="mt-4">
                <div
                  aria-live="polite"
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm"
                >
                  <span className="font-medium">
                    {importSummary.listas} de {analysis.rows.length} filas listas para importar
                  </span>
                  <span className="text-stone-600">
                    {num.format(importSummary.pacas)} pacas · {num.format(importSummary.unidades)} und ·{' '}
                    {money.format(importSummary.dinero)}
                  </span>
                  {importSummary.problemas > 0 && (
                    <span className="text-red-700">
                      {importSummary.problemas} con problemas (no se importan)
                    </span>
                  )}
                </div>

                {analysis.repetidaDe !== null && (
                  <p className="mt-2 rounded-md bg-amber-50 p-2 text-sm text-amber-900">
                    Esta tabla ya se importó (importación #{analysis.repetidaDe}). Importarla otra vez
                    descontaría esas ventas por segunda vez.
                  </p>
                )}

                <div className="mt-3 max-h-96 overflow-auto rounded-lg border border-stone-200">
                  <table className="w-full min-w-184 text-left text-xs">
                    <thead className="sticky top-0 bg-stone-50 text-stone-600">
                      <tr>
                        <th className="px-3 py-2 font-medium">#</th>
                        <th className="px-3 py-2 font-medium">Estado</th>
                        <th className="px-3 py-2 text-right font-medium">Cant.</th>
                        <th className="px-3 py-2 font-medium">Código</th>
                        <th className="px-3 py-2 font-medium">Artículo (Sheet)</th>
                        <th className="px-3 py-2 font-medium">En el inventario</th>
                        <th className="px-3 py-2 text-right font-medium">Precio</th>
                        <th className="px-3 py-2 text-right font-medium">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analysis.rows.map((r) => (
                        <tr key={r.fila} className="border-t border-stone-100 align-top">
                          <td className="px-3 py-1.5 text-stone-400">{r.fila}</td>
                          <td className="px-3 py-1.5">
                            <span
                              className={`whitespace-nowrap rounded px-1.5 py-0.5 font-medium ${ESTADO_LABEL[r.estado].clase}`}
                            >
                              {ESTADO_LABEL[r.estado].texto}
                            </span>
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums">
                            {Number.isNaN(r.cantidad) ? '—' : num.format(r.cantidad)}
                          </td>
                          <td className="px-3 py-1.5 text-stone-500">{r.codigoHoja || '—'}</td>
                          <td className="px-3 py-1.5">{r.nombreHoja || '—'}</td>
                          <td className="px-3 py-1.5">
                            {r.item ? (
                              <>
                                <span
                                  className={`mr-1.5 rounded px-1.5 py-0.5 font-medium ${
                                    r.item.tipo === 'paca'
                                      ? 'bg-sky-100 text-sky-800'
                                      : 'bg-emerald-100 text-emerald-800'
                                  }`}
                                >
                                  {r.item.tipo === 'paca' ? 'Paca' : 'Unidad'}
                                </span>
                                <span className="text-stone-500">por {r.coincidencia}</span>
                                {normName(r.item.nombre) !== normName(r.nombreHoja) && (
                                  <div className="mt-0.5">{r.item.nombre}</div>
                                )}
                                {r.item.tipo === 'unidad' && (
                                  <div className="mt-0.5 text-stone-500">de {r.item.paca.nombre}</div>
                                )}
                              </>
                            ) : (
                              <span className="text-stone-400">—</span>
                            )}
                            {r.avisos.map((a) => (
                              <div key={a} className="mt-0.5 text-[11px] text-amber-800">
                                {a}
                              </div>
                            ))}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums">
                            {Number.isNaN(r.precio) ? '—' : money.format(r.precio)}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums">
                            {Number.isNaN(r.cantidad) || Number.isNaN(r.precio)
                              ? '—'
                              : money.format(r.cantidad * r.precio)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <button
                  type="button"
                  onClick={importRows}
                  disabled={importSummary.listas === 0}
                  className="mt-3 rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {analysis.repetidaDe !== null
                    ? 'Importar de todos modos'
                    : `Importar ${importSummary.listas} ${importSummary.listas === 1 ? 'fila' : 'filas'}`}
                </button>
              </div>
            )}

            {imports.length > 0 && (
              <div className="mt-5 border-t border-stone-200 pt-4">
                <h3 className="text-sm font-semibold">Importaciones realizadas</h3>
                <ul className="mt-2 space-y-1 text-sm">
                  {imports.map((b) => (
                    <li key={b.lote} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        #{b.lote} · {b.hora} · {b.filas}{' '}
                        {b.filas === 1 ? 'fila importada' : 'filas importadas'} · {money.format(b.dinero)}
                        {b.omitidas > 0 ? ` · ${b.omitidas} omitidas` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => undoImport(b.lote)}
                        className="text-red-700 hover:underline"
                      >
                        Deshacer importación
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {/* Entrada de inventario por recibo */}
        {showEntrada && (
          <section
            aria-label="Entrada de inventario por recibo"
            className="rounded-xl border border-t-4 border-stone-200 border-t-amber-500 bg-white p-5"
          >
            <h2 className="text-lg font-semibold">Entrada de inventario por recibo</h2>
            <p className="mt-1 text-sm text-stone-600">
              Sube una foto del recibo del pedido. Claude lee las líneas, tú revisas la tabla y, al
              confirmar, las cajas se suman al inventario. Si un producto no está en el catálogo, se
              crea con las unidades por caja que indiques.
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <input
                type="file"
                accept="image/*"
                onChange={onRecibo}
                disabled={leyendo}
                aria-label="Subir foto del recibo"
                className="text-sm file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-stone-300 file:bg-white file:px-3 file:py-2 file:text-sm file:font-medium file:text-stone-700 hover:file:bg-stone-50"
              />
              {leyendo && (
                <span role="status" className="text-sm text-stone-600">
                  Leyendo el recibo…
                </span>
              )}
              {lineas.length > 0 && (
                <button
                  type="button"
                  onClick={limpiarEntrada}
                  className="text-sm text-stone-600 hover:underline"
                >
                  Descartar
                </button>
              )}
            </div>
            {entradaError && (
              <p role="alert" className="mt-2 text-sm text-red-700">
                {entradaError}
              </p>
            )}

            {lineas.length > 0 && (
              <div className="mt-4 grid gap-4 lg:grid-cols-[11rem_1fr]">
                {fotoUrl && (
                  <img
                    src={fotoUrl}
                    alt="Foto del recibo"
                    className="max-h-72 w-full rounded-lg border border-stone-200 object-contain lg:max-h-112"
                  />
                )}
                <div className="min-w-0">
                  {advertencias.length > 0 && (
                    <ul className="mb-3 list-disc rounded-md bg-amber-50 p-2 pl-6 text-sm text-amber-900">
                      {advertencias.map((a) => (
                        <li key={a}>{a}</li>
                      ))}
                    </ul>
                  )}

                  <div aria-live="polite" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    <span className="font-medium">
                      {entradaResumen.incluidas} de {lineas.length} líneas incluidas ·{' '}
                      {num.format(entradaResumen.pacas)} cajas
                    </span>
                    {entradaResumen.conError === 0 &&
                      totalRecibo !== null &&
                      (entradaResumen.cuadra ? (
                        <span className="text-emerald-700">
                          ✓ La suma ({money.format(entradaResumen.suma)}) coincide con el total del recibo
                        </span>
                      ) : (
                        <span className="text-amber-800">
                          La suma ({money.format(entradaResumen.suma)}) no coincide con el total del recibo (
                          {money.format(totalRecibo)}). Revisa cantidades y líneas.
                        </span>
                      ))}
                    {totalRecibo === null && (
                      <span className="text-stone-500">El total del recibo no se vio en la foto.</span>
                    )}
                  </div>

                  <div className="mt-3 max-h-168 overflow-auto">
                    <table className="w-full min-w-120 text-left text-sm">
                      <thead className="sticky top-0 bg-stone-50 text-stone-600">
                        <tr>
                          <th className="px-3 py-2 font-medium">
                            <span className="sr-only">Incluir</span>✓
                          </th>
                          <th className="px-3 py-2 font-medium">Cajas</th>
                          <th className="px-3 py-2 font-medium">Producto del recibo</th>
                          <th className="px-3 py-2 text-right font-medium">Precio caja</th>
                          <th className="px-3 py-2 text-right font-medium">Total</th>
                          <th className="px-3 py-2 font-medium">Se agrega a</th>
                        </tr>
                      </thead>
                      <tbody>
                        {entradaFilas.map((f) => (
                          <tr
                            key={f.key}
                            className={`border-t border-stone-100 align-top ${f.incluir ? '' : 'opacity-50'}`}
                          >
                            <td className="px-3 py-1.5">
                              <input
                                type="checkbox"
                                checked={f.incluir}
                                onChange={(e) => updateLinea(f.key, { incluir: e.target.checked })}
                                aria-label={`Incluir ${f.nombre}`}
                              />
                            </td>
                            <td className="px-3 py-1.5">
                              <input
                                type="number"
                                min={1}
                                step={1}
                                value={f.cantidad}
                                onChange={(e) => updateLinea(f.key, { cantidad: e.target.value })}
                                aria-label={`Cajas de ${f.nombre}`}
                                className="w-16 rounded border border-stone-300 px-2 py-1 text-right tabular-nums"
                              />
                            </td>
                            <td className="px-3 py-1.5 font-medium">{f.nombre}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">
                              {money.format(f.precioUnitario)}
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{money.format(f.total)}</td>
                            <td className="px-3 py-1.5">
                              <select
                                value={f.destino}
                                onChange={(e) => updateLinea(f.key, { destino: e.target.value })}
                                aria-label={`Destino de ${f.nombre}`}
                                className="w-full rounded border border-stone-300 bg-white px-2 py-1"
                              >
                                <option value={NUEVA}>➕ Crear producto nuevo</option>
                                {allPacas.map((p) => (
                                  <option key={p.codigo} value={p.codigo}>
                                    {p.nombre}
                                  </option>
                                ))}
                              </select>
                              {f.destino === NUEVA && f.incluir && (
                                <div className="mt-1.5 grid grid-cols-2 gap-2">
                                  <label className="text-[11px] text-stone-600">
                                    Unidades por caja
                                    <input
                                      type="number"
                                      min={1}
                                      step={1}
                                      value={f.unidadesPorPaca}
                                      onChange={(e) => updateLinea(f.key, { unidadesPorPaca: e.target.value })}
                                      className="mt-0.5 w-full rounded border border-stone-300 px-2 py-1 text-xs"
                                    />
                                  </label>
                                  <label className="text-[11px] text-stone-600">
                                    Precio venta caja
                                    <input
                                      type="number"
                                      min={1}
                                      value={f.precioVenta}
                                      onChange={(e) => updateLinea(f.key, { precioVenta: e.target.value })}
                                      className="mt-0.5 w-full rounded border border-stone-300 px-2 py-1 text-xs"
                                    />
                                  </label>
                                </div>
                              )}
                              {f.error && (
                                <div role="alert" className="mt-1 text-[11px] text-red-700">
                                  {f.error}
                                </div>
                              )}
                              {f.avisos.map((a) => (
                                <div key={a} className="mt-1 text-[11px] text-amber-800">
                                  {a}
                                </div>
                              ))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <button
                    type="button"
                    onClick={aplicarEntrada}
                    disabled={entradaResumen.incluidas === 0 || entradaResumen.conError > 0}
                    className="mt-3 rounded-md bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Agregar al inventario
                  </button>
                </div>
              </div>
            )}

            {entryBatches.length > 0 && (
              <div className="mt-5 border-t border-stone-200 pt-4">
                <h3 className="text-sm font-semibold">Entradas realizadas</h3>
                <ul className="mt-2 space-y-1 text-sm">
                  {entryBatches.map((b) => (
                    <li key={b.lote} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        #{b.lote} · {b.hora} · {b.lineas} {b.lineas === 1 ? 'línea' : 'líneas'} ·{' '}
                        {num.format(b.pacas)} cajas · {money.format(b.costo)}
                      </span>
                      <button
                        type="button"
                        onClick={() => undoEntrada(b.lote)}
                        className="text-red-700 hover:underline"
                      >
                        Deshacer entrada
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {extraPacas.length > 0 && (
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer select-none font-medium text-stone-700">
                  Productos nuevos creados ({extraPacas.length}): cómo guardarlos
                </summary>
                <p className="mt-2 text-xs text-stone-600">
                  Estos productos solo existen mientras la página esté abierta. Para conservarlos, pega
                  este JSON dentro de la lista <code>pacas</code> de <code>inventario.json</code>.
                </p>
                <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-stone-50 p-3 text-[11px]">
                  {productosNuevosJson}
                </pre>
                <button
                  type="button"
                  onClick={() => void navigator.clipboard?.writeText(productosNuevosJson)}
                  className="mt-2 rounded-md border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                >
                  Copiar JSON
                </button>
              </details>
            )}
          </section>
        )}

        {/* Resumen */}
        <section aria-label="Resumen" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-stone-200 bg-white p-5">
            <p className="text-sm font-medium text-stone-600">Inventario total en pacas</p>
            <p className="mt-2 text-4xl font-semibold tabular-nums">{num.format(totals.packs)}</p>
            <p className="mt-1 text-xs text-stone-500">
              de {num.format(totals.initPacks)} pacas iniciales{entries.length > 0 ? ' + entradas' : ''}
            </p>
          </div>
          <div className="rounded-xl border border-stone-200 bg-white p-5">
            <p className="text-sm font-medium text-stone-600">Unidades totales</p>
            <p className="mt-2 text-4xl font-semibold tabular-nums">{num.format(totals.units)}</p>
            <p className="mt-1 text-xs text-stone-500">
              de {num.format(totals.initUnits)} unidades iniciales{entries.length > 0 ? ' + entradas' : ''}
            </p>
          </div>
          <div className="rounded-xl border border-stone-200 bg-white p-5">
            <p className="text-sm font-medium text-stone-600">Vendido</p>
            <p className="mt-2 text-xl font-semibold leading-tight tabular-nums">{soldLabel}</p>
            <p className="mt-1 text-xs text-stone-500">
              {num.format(records.length)} {records.length === 1 ? 'registro' : 'registros'}
            </p>
          </div>
          <div className="rounded-xl border border-stone-200 bg-white p-5">
            <p className="text-sm font-medium text-stone-600">Dinero total vendido</p>
            <p className="mt-2 text-3xl font-semibold tabular-nums">{money.format(report.dinero)}</p>
          </div>
        </section>

        <div className="grid gap-6 lg:grid-cols-5">
          {/* Caja registradora + registros */}
          <div className="space-y-6 lg:col-span-2">
            <section
              aria-label="Caja registradora"
              className="rounded-xl border border-t-4 border-stone-200 border-t-sky-500 bg-white p-5"
            >
              <div className="flex items-center gap-3">
                <div
                  aria-hidden="true"
                  className="flex h-12 w-12 items-center justify-center rounded-full bg-sky-100 text-2xl"
                >
                  🧾
                </div>
                <div>
                  <h2 className="text-lg font-semibold leading-tight">Nuevo registro</h2>
                  <p className="text-xs text-stone-500">
                    Busca por código (o escanéalo) o por nombre, paca o unidad.
                  </p>
                </div>
              </div>

              {/* Buscador / desplegable */}
              <div className="mt-5">
                <label htmlFor="buscar" className="mb-1 block text-sm font-medium text-stone-700">
                  Producto
                </label>
                <div className="relative">
                  <input
                    ref={searchRef}
                    id="buscar"
                    role="combobox"
                    aria-expanded={open}
                    aria-controls="resultados"
                    aria-autocomplete="list"
                    autoComplete="off"
                    placeholder="Código o nombre del producto"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value)
                      setSelectedCode(null)
                      setActive(0)
                      setOpen(true)
                      setError('')
                    }}
                    onFocus={() => setOpen(true)}
                    onBlur={() => setOpen(false)}
                    onKeyDown={onSearchKeyDown}
                    className={inputClass}
                  />
                  {open && (
                    <ul
                      id="resultados"
                      role="listbox"
                      onMouseDown={(e) => e.preventDefault()}
                      className="absolute z-10 mt-1 max-h-72 w-full overflow-auto rounded-md border border-stone-200 bg-white shadow-lg"
                    >
                      {results.length === 0 && (
                        <li className="px-3 py-2 text-sm text-stone-500">Sin resultados</li>
                      )}
                      {results.map((c, i) => (
                        <li
                          key={c.codigo}
                          id={`opt-${i}`}
                          role="option"
                          aria-selected={i === active}
                          onClick={() => chooseItem(c)}
                          onMouseEnter={() => setActive(i)}
                          className={`cursor-pointer border-b border-stone-100 px-3 py-2 text-sm ${
                            i === active ? 'bg-sky-50' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <span className="font-medium">{c.nombre}</span>
                            <span className="shrink-0 tabular-nums">{money.format(c.precio)}</span>
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-xs text-stone-500">
                            <span
                              className={`rounded px-1.5 py-0.5 font-medium ${
                                c.tipo === 'paca'
                                  ? 'bg-sky-100 text-sky-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {c.tipo === 'paca' ? 'Paca' : 'Unidad'}
                            </span>
                            <span>{c.codigo}</span>
                            {c.tipo === 'unidad' && <span className="truncate">· de {c.paca.nombre}</span>}
                            {c.precioEstimado && <span>· precio estimado</span>}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {selected && (
                <div className="mt-3 rounded-lg bg-stone-50 p-3 text-sm">
                  <div className="font-medium">{selected.nombre}</div>
                  <div className="text-xs text-stone-500">
                    {selected.tipo === 'paca' ? 'Paca' : 'Unidad'} · código {selected.codigo} ·{' '}
                    {money.format(selected.precio)}
                    {selected.precioEstimado ? ' (estimado)' : ''}
                  </div>
                  <div className="mt-1 text-xs text-stone-600">
                    {selected.tipo === 'paca'
                      ? `${selected.paca.unidadesPorPaca} und por paca · disponible: ${describeStock(selected.paca)}`
                      : `Se descuenta de ${selected.paca.nombre} · disponible: ${describeStock(selected.paca)}`}
                  </div>
                </div>
              )}

              <div className="mt-4 grid grid-cols-[7rem_1fr] items-end gap-3">
                <div>
                  <label htmlFor="cantidad" className="mb-1 block text-sm font-medium text-stone-700">
                    Cantidad
                  </label>
                  <input
                    ref={qtyRef}
                    id="cantidad"
                    type="number"
                    min={1}
                    step={1}
                    inputMode="numeric"
                    value={qtyText}
                    onChange={(e) => {
                      setQtyText(e.target.value)
                      setError('')
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && addRecord()}
                    className={inputClass}
                  />
                </div>
                <div className="flex items-center justify-between rounded-lg bg-sky-50 px-3 py-2 text-sm">
                  <span className="text-stone-600">Total</span>
                  <span className="font-semibold tabular-nums">{money.format(previewTotal)}</span>
                </div>
              </div>

              {error && (
                <p role="alert" className="mt-3 text-sm text-red-700">
                  {error}
                </p>
              )}

              <button
                type="button"
                onClick={addRecord}
                className="mt-3 w-full rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
              >
                Agregar registro
              </button>
            </section>

            <section
              aria-label="Registros de venta"
              className="rounded-xl border border-stone-200 bg-white p-5"
            >
              <h2 className="text-lg font-semibold">Registros</h2>
              {records.length === 0 ? (
                <p className="mt-2 text-sm text-stone-500">Aún no hay ventas registradas.</p>
              ) : (
                <ul className="mt-3 max-h-80 space-y-3 overflow-y-auto pr-1">
                  {[...records].reverse().map((r) => (
                    <li key={r.id} className="rounded-lg border border-stone-200 p-3 text-sm">
                      <div className="flex items-center justify-between text-xs text-stone-500">
                        <span>
                          #{r.id} · {r.hora} · {r.tipo === 'paca' ? 'Paca' : 'Unidad'} · {r.codigo}
                          {r.origen === 'importado' && (
                            <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                              Importado
                            </span>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeRecord(r.id)}
                          className="text-red-700 hover:underline"
                        >
                          Quitar
                        </button>
                      </div>
                      <div className="mt-1 flex justify-between gap-3">
                        <span>
                          {num.format(r.cantidad)} × {r.nombre}
                        </span>
                        <span className="shrink-0 tabular-nums">{money.format(r.cantidad * r.precio)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* Inventario por paca */}
          <section
            aria-label="Inventario por paca"
            className="rounded-xl border border-stone-200 bg-white p-5 lg:col-span-3"
          >
            <h2 className="text-lg font-semibold">Inventario por paca</h2>
            <p className="text-xs text-stone-500">
              Se actualiza con cada registro. Abre una paca para ver sus unidades.
            </p>

            <div className="mt-3 max-h-168 overflow-auto">
              <table className="w-full min-w-120 text-left text-sm">
                <thead className="sticky top-0 bg-white">
                  <tr className="border-b border-stone-200 text-stone-600">
                    <th className="py-2 pr-3 font-medium">Paca</th>
                    <th className="py-2 pr-3 text-right font-medium">Pacas</th>
                    <th className="py-2 text-right font-medium">Unidades</th>
                  </tr>
                </thead>
                <tbody>
                  {allPacas.map((p) => {
                    const e = existencia[p.codigo] ?? { pacas: 0, sueltas: 0 }
                    const left = stock[p.codigo] ?? 0
                    return (
                      <tr key={p.codigo} className="border-b border-stone-100 align-top">
                        <td className="py-2 pr-3">
                          <div className="font-medium">{p.nombre}</div>
                          <div className="text-xs text-stone-500">
                            {p.codigo} · {p.unidadesPorPaca} und por paca
                            {p.cruceAproximado && (
                              <span
                                title={p.nota}
                                className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
                              >
                                cruce aprox.
                              </span>
                            )}
                          </div>
                          <details className="mt-1 text-xs text-stone-600">
                            <summary className="cursor-pointer select-none text-stone-500">
                              {p.unidades.length} {p.unidades.length === 1 ? 'unidad' : 'unidades'}
                            </summary>
                            <ul className="mt-1 space-y-0.5 pl-3">
                              {p.unidades.map((u) => (
                                <li key={u.codigo} className="flex justify-between gap-3">
                                  <span>
                                    {u.nombre} <span className="text-stone-400">· {u.codigo}</span>
                                  </span>
                                  <span className="shrink-0 tabular-nums">{money.format(u.precio)}</span>
                                </li>
                              ))}
                            </ul>
                          </details>
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {num.format(e.pacas)}
                          {e.sueltas > 0 && (
                            <div className="text-xs text-stone-500">+ {num.format(e.sueltas)} sueltas</div>
                          )}
                        </td>
                        <td className="py-2 text-right tabular-nums">{num.format(left)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        {/* Informe */}
        {showReport && (
          <section
            aria-label="Informe de ventas"
            className="rounded-xl border border-stone-300 bg-white p-5"
          >
            <h2 className="text-lg font-semibold">Informe de ventas</h2>

            {report.rows.length === 0 ? (
              <p className="mt-2 text-sm text-stone-500">Aún no hay ventas registradas.</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-xl text-left text-sm">
                  <thead>
                    <tr className="border-b border-stone-200 text-stone-600">
                      <th className="py-2 pr-4 font-medium">Tipo</th>
                      <th className="py-2 pr-4 font-medium">Código</th>
                      <th className="py-2 pr-4 font-medium">Referencia</th>
                      <th className="py-2 pr-4 text-right font-medium">Cantidad</th>
                      <th className="py-2 text-right font-medium">Dinero</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.rows.map((r) => (
                      <tr key={r.codigo} className="border-b border-stone-100">
                        <td className="py-2 pr-4">{r.tipo === 'paca' ? 'Paca' : 'Unidad'}</td>
                        <td className="py-2 pr-4 text-stone-500">{r.codigo}</td>
                        <td className="py-2 pr-4">{r.nombre}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{num.format(r.cantidad)}</td>
                        <td className="py-2 text-right tabular-nums">{money.format(r.dinero)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="font-semibold">
                      <td className="py-2 pr-4" colSpan={3}>
                        Total
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums">{soldLabel}</td>
                      <td className="py-2 text-right tabular-nums">{money.format(report.dinero)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-4">
              <div className="rounded-lg bg-stone-50 p-3">
                <dt className="text-stone-600">Pacas vendidas</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums">
                  {num.format(report.pacasVendidas)}
                </dd>
              </div>
              <div className="rounded-lg bg-stone-50 p-3">
                <dt className="text-stone-600">Unidades vendidas</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums">
                  {num.format(report.unidadesVendidas)}
                </dd>
              </div>
              <div className="rounded-lg bg-stone-50 p-3">
                <dt className="text-stone-600">Inventario final en pacas</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums">{num.format(totals.packs)}</dd>
              </div>
              <div className="rounded-lg bg-stone-50 p-3">
                <dt className="text-stone-600">Unidades finales</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums">{num.format(totals.units)}</dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-stone-500">
              Unidades descontadas del inventario (pacas × unidades por paca + unidades sueltas):{' '}
              {num.format(report.unidadesDescontadas)}
            </p>
            {entryBatches.length > 0 && (
              <p className="mt-1 text-xs text-stone-500">
                Entradas de inventario: {num.format(totals.entradasPacas)} pacas (
                {money.format(entryBatches.reduce((s, b) => s + b.costo, 0))} en compras) en{' '}
                {entryBatches.length} {entryBatches.length === 1 ? 'recibo' : 'recibos'}.
              </p>
            )}
          </section>
        )}
      </div>
    </div>
  )
}