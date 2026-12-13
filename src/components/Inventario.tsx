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
  unidades: Producto[]
  cruceAproximado?: boolean
  nota?: string
}

type Database = { pacas: Paca[] }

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

type StockEntry = {
  id: number
  hora: string
  pacaCodigo: string
  nombre: string
  cantidadPacas: number
  unidadesSueltas: number
  unidadesPorPaca: number
  unidadesAgregadas: number
  costoPaca: number // NaN si no vino en la factura
  origen: 'factura' | 'manual'
  lote: number
}

type InvoiceBatch = {
  lote: number
  hora: string
  filas: number
  pacas: number
  unidades: number
  costoTotal: number
  pacasNuevas: string[] // códigos creados en este lote, por si se deshace
}

type InvoiceDraftRow = {
  id: number
  nombreFactura: string
  cantidadPacas: number
  unidadesSueltas: number
  costoPaca: number // NaN si no se leyó
  /** 'omitir' | 'crear' | código de una paca existente */
  accion: string
  coincidencia?: 'alias' | 'ia' | 'nombre' | 'manual'
  nuevoNombre: string
  nuevoUnidadesPorPaca: number
  nuevoPrecioVenta: number
}

type GeminiInvoiceResponse = {
  totalCajasFactura?: number | null
  totalFactura?: number | null
  items?: Array<{
    nombreFactura?: string
    cantidadPacas?: number
    unidadesSueltas?: number
    costoPaca?: number | null
    unidadesPorPacaEstimado?: number | null
    pacaCodigoSugerido?: string | null
  }>
}

type ImportEstado = 'ok' | 'sin_coincidencia' | 'ambiguo' | 'cantidad_invalida' | 'sin_inventario'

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
const ALIAS_STORAGE_KEY = 'inventario_factura_aliases_v1'
const GEMINI_KEY_STORAGE = 'inventario_gemini_api_key'

// Modelos a intentar, en orden. Si Google retira uno, se prueba el siguiente.
const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash']

// Si usas Vite, puedes definir VITE_GEMINI_API_KEY en tu .env local
const ENV_GEMINI_KEY =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_GEMINI_API_KEY ?? ''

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

const readStorageJson = <T,>(key: string, fallback: T): T => {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

const writeStorageJson = (key: string, value: unknown) => {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // ignorar si localStorage no está disponible
  }
}

const readStorageText = (key: string): string => {
  try {
    return window.localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

const writeStorageText = (key: string, value: string) => {
  try {
    if (value) window.localStorage.setItem(key, value)
    else window.localStorage.removeItem(key)
  } catch {
    // ignorar si localStorage no está disponible
  }
}

/** Intenta inferir cuántas unidades trae una paca a partir del nombre (ej. "QUATRO X12" -> 12). */
const guessUnitsPerPack = (nombre: string): number => {
  const n = norm(nombre)
  if (/six\s*pack/.test(n)) return 6
  const m = n.match(/\b(?:x\s*(\d{1,2})|(\d{1,2})\s*(?:und|un|u))\b/)
  const val = Number(m?.[1] ?? m?.[2] ?? 0)
  return val >= 2 && val <= 60 ? val : 24
}

/** Normaliza palabras de producto para cruzar nombres de factura con el inventario. */
const productTokens = (raw: string): string[] => {
  const stop = new Set(['paca', 'de', 'x', 'un', 'und', 'unidades', 'cj', 'ml', 'l', 'lt', 'gr', 'g', '1'])
  const unified = norm(raw)
    .replace(/\b1500\s*ml\b/g, '1.5l')
    .replace(/\b1\.5\s*(?:lt|l|ml)\b/g, '1.5l')
    .replace(/\b1750\s*ml\b/g, '1.75l')
    .replace(/\b1\.75\s*(?:lt|l|ml)\b/g, '1.75l')
    .replace(/\b1000\s*ml\b/g, '1l')
    .replace(/\b1\s*(?:lt|l)\b/g, '1l')
    .replace(/\b3000\s*ml\b/g, '3l')
    .replace(/\b3\s*(?:lt|l|litros)\b/g, '3l')
    .replace(/(\d+)\s*(ml|gr)\b/g, '$1$2')
    .replace(/[^a-z0-9.]+/g, ' ')
  return Array.from(new Set(unified.split(/\s+/).filter((t) => t.length > 0 && !stop.has(t))))
}

/** Busca la mejor paca coincidente (primero alias guardado, luego sugerencia IA, luego similitud). */
const findMatchingPaca = (
  nombreFactura: string,
  pacas: Paca[],
  aliases: Record<string, string>,
  codigoSugerido?: string | null
): { paca?: Paca; coincidencia?: InvoiceDraftRow['coincidencia'] } => {
  const byPacaCode = new Map(pacas.map((p) => [p.codigo, p]))
  const aliasCode = aliases[normName(nombreFactura)]
  if (aliasCode && byPacaCode.has(aliasCode)) {
    return { paca: byPacaCode.get(aliasCode), coincidencia: 'alias' }
  }
  if (codigoSugerido && byPacaCode.has(codigoSugerido)) {
    return { paca: byPacaCode.get(codigoSugerido), coincidencia: 'ia' }
  }

  const exact = pacas.find((p) => normName(p.nombre) === normName(nombreFactura))
  if (exact) return { paca: exact, coincidencia: 'nombre' }

  const fTokens = productTokens(nombreFactura)
  if (fTokens.length === 0) return {}

  let best: Paca | undefined
  let bestScore = 0
  for (const p of pacas) {
    const pTokens = productTokens(p.nombre)
    const pSet = new Set(pTokens)
    const matches = fTokens.filter((t) => pSet.has(t)).length
    if (matches < 2) continue
    const union = new Set([...fTokens, ...pTokens]).size
    const score = matches / union
    if (score > bestScore) {
      bestScore = score
      best = p
    }
  }
  return best && bestScore >= 0.5 ? { paca: best, coincidencia: 'nombre' } : {}
}

/** Genera el siguiente código Pxx o Uxx libre, continuando la numeración del JSON. */
const nextUniqueCode = (prefix: 'P' | 'U', used: Set<string>): string => {
  let max = 0
  const re = new RegExp(`^${prefix}(\\d+)$`)
  used.forEach((c) => {
    const m = re.exec(c)
    if (m) max = Math.max(max, Number(m[1]))
  })
  let n = max + 1
  let code = `${prefix}${String(n).padStart(2, '0')}`
  while (used.has(code)) {
    n++
    code = `${prefix}${String(n).padStart(2, '0')}`
  }
  used.add(code)
  return code
}

/** Reduce la foto (máx. 1600 px) para enviarla rápido y nítida. */
const resizeImageToBase64 = (file: File, maxDim = 1600): Promise<{ base64: string; mimeType: string }> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      try {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height))
        const w = Math.max(1, Math.round(img.width * scale))
        const h = Math.max(1, Math.round(img.height * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('No se pudo procesar la imagen en el navegador.')
        ctx.drawImage(img, 0, 0, w, h)
        const dataUrl = canvas.toDataURL('image/jpeg', 0.88)
        resolve({ base64: dataUrl.split(',')[1] ?? '', mimeType: 'image/jpeg' })
      } catch (err) {
        reject(err)
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('No se pudo abrir la imagen seleccionada.'))
    }
    img.src = url
  })

/** Analiza la foto de la factura con Gemini (REST, sin librerías extra). */
const analyzeInvoicePhotoWithGemini = async (
  apiKey: string,
  base64: string,
  mimeType: string,
  pacas: Paca[]
): Promise<GeminiInvoiceResponse> => {
  const catalogList = pacas
    .map((p) => `- ${p.codigo} | ${p.nombre} (${p.unidadesPorPaca} und/paca)`)
    .join('\n')

  const prompt = `Eres un asistente que extrae entradas de inventario de una foto de factura, tirilla de pedido o nota escrita a mano de un proveedor en Colombia.

INSTRUCCIONES IMPORTANTES:
1. Si la tirilla tiene una sección superior llamada "CONSOLIDADO DE PEDIDO" (hasta "FIN CONSOLIDADO DE PEDIDO"), IGNÓRALA por completo para no duplicar productos. Lee únicamente el detalle de ítems que viene debajo.
2. En el detalle, cada ítem suele venir en 2 líneas:
   - Línea 1: cantidad (ej. "CANT. 4" o "C:4 U:0") y el nombre del producto (ej. "QUATRO X12 CJ*1*1500ml").
   - Línea 2 (a veces en fondo negro con letras blancas): cantidad X $precioUnitario T $total (ej. "4 X $64000 T $256.000").
   Si es una nota a mano, interpreta "Cant. N" como la cantidad de pacas.
3. Ignora rayones, chulitos en esfero, arrugas o dedos.
4. En Colombia el punto es separador de miles ($179.200 = 179200). Devuelve precios y cantidades como números enteros sin signos ni puntos.
5. Si al pie aparece un resumen de cajas (ej. "Cajas - 19 Unidades - 0"), colócalo en "totalCajasFactura".
6. Catálogo actual del negocio:
${catalogList}
   Asigna "pacaCodigoSugerido" SOLO si el producto corresponde realmente al mismo producto, marca y presentación del catálogo. Si NO está, devuelve null (no fuerces coincidencias).

Responde ÚNICAMENTE con un JSON válido con esta forma exacta:
{
  "totalCajasFactura": number | null,
  "totalFactura": number | null,
  "items": [
    {
      "nombreFactura": "string",
      "cantidadPacas": number,
      "unidadesSueltas": number,
      "costoPaca": number | null,
      "unidadesPorPacaEstimado": number | null,
      "pacaCodigoSugerido": "string | null"
    }
  ]
}`

  const body = JSON.stringify({
    contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType, data: base64 } }] }],
    generationConfig: { responseMimeType: 'application/json' },
  })

  let lastError = ''
  for (const model of GEMINI_MODELS) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey.trim() },
        body,
      }
    )

    const data = (await res.json().catch(() => ({}))) as {
      error?: { message?: string }
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>
    }

    if (!res.ok) {
      lastError = data.error?.message || `Error HTTP ${res.status} al consultar Gemini.`
      // Si el modelo ya no existe o no está disponible, probar el siguiente
      if (res.status === 404 || /no longer available|not found|not supported/i.test(lastError)) {
        continue
      }
      throw new Error(lastError)
    }

    const parts = data.candidates?.[0]?.content?.parts ?? []
    const rawText = parts
      .filter((p) => !p.thought)
      .map((p) => p.text ?? '')
      .join('')
    const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
    if (!cleaned) throw new Error('La IA no devolvió datos legibles de la factura.')
    return JSON.parse(cleaned) as GeminiInvoiceResponse
  }

  throw new Error(lastError || 'Ningún modelo de Gemini está disponible para esta API key.')
}

/** Alternativa sin API key: lee texto copiado de la factura (ej. con Google Lens). */
const parseInvoiceRawText = (raw: string): GeminiInvoiceResponse => {
  const afterConsolidado = /FIN\s+CONSOLIDADO/i.test(raw)
    ? raw.slice(raw.search(/FIN\s+CONSOLIDADO/i))
    : raw
  const lines = afterConsolidado
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  const cajasMatch = raw.match(/Cajas\s*[-:]\s*(\d+)/i)
  const totalCajasFactura = cajasMatch ? Number(cajasMatch[1]) : null
  const items: NonNullable<GeminiInvoiceResponse['items']> = []

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(
      /^(?:CANT\.?\s*(\d+)|C\s*:\s*(\d+)(?:\s*U\s*:\s*(\d+))?)\s*[_\-.\s]+(.+)$/i
    )
    if (!m) continue
    const cantidadPacas = Number(m[1] ?? m[2] ?? 0)
    const unidadesSueltas = Number(m[3] ?? 0)
    const nombreFactura = (m[4] ?? '').replace(/^[_\-.\s]+/, '').trim()
    if (!nombreFactura) continue

    let costoPaca: number | null = null
    const priceMatch = (lines[i + 1] ?? '').match(/(\d+)\s*[xX]\s*\$?\s*([\d.,]+)/)
    if (priceMatch) {
      const parsed = parseNumber(priceMatch[2])
      if (!Number.isNaN(parsed) && parsed > 0) costoPaca = parsed
      i++
    }

    items.push({
      nombreFactura,
      cantidadPacas,
      unidadesSueltas,
      costoPaca,
      unidadesPorPacaEstimado: guessUnitsPerPack(nombreFactura),
      pacaCodigoSugerido: null,
    })
  }

  return { totalCajasFactura, totalFactura: null, items }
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
  const initialDbRef = useRef<Database | null>(null)
  const [loadError, setLoadError] = useState('')

  const [records, setRecords] = useState<SaleRecord[]>([])
  const [entries, setEntries] = useState<StockEntry[]>([])
  const nextId = useRef(1)
  const nextLote = useRef(1)
  const nextEntryId = useRef(1)
  const nextInvoiceLote = useRef(1)
  const nextDraftRowId = useRef(1)

  const [query, setQuery] = useState('')
  const [selectedCode, setSelectedCode] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [qtyText, setQtyText] = useState('1')
  const [error, setError] = useState('')
  const [showReport, setShowReport] = useState(false)

  // Importación de informes de venta (Google Sheets / CSV)
  const [showImport, setShowImport] = useState(false)
  const [importText, setImportText] = useState('')
  const [importFileError, setImportFileError] = useState('')
  const [imports, setImports] = useState<ImportBatch[]>([])

  // Ingreso de inventario (foto de factura / texto / manual)
  const [showInvoice, setShowInvoice] = useState(false)
  const [geminiKey, setGeminiKey] = useState(
    () => ENV_GEMINI_KEY || readStorageText(GEMINI_KEY_STORAGE)
  )
  const [showApiConfig, setShowApiConfig] = useState(false)
  const [aliases, setAliases] = useState<Record<string, string>>(() =>
    readStorageJson<Record<string, string>>(ALIAS_STORAGE_KEY, {})
  )
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null)
  const [invoicePreviewUrl, setInvoicePreviewUrl] = useState('')
  const [invoiceLoading, setInvoiceLoading] = useState(false)
  const [invoiceError, setInvoiceError] = useState('')
  const [invoiceRows, setInvoiceRows] = useState<InvoiceDraftRow[]>([])
  const [invoiceExpectedCajas, setInvoiceExpectedCajas] = useState<number | null>(null)
  const [invoiceRawText, setInvoiceRawText] = useState('')
  const [invoiceBatches, setInvoiceBatches] = useState<InvoiceBatch[]>([])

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
          initialDbRef.current = data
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

  // Libera la vista previa de la foto anterior cuando cambia
  useEffect(() => {
    return () => {
      if (invoicePreviewUrl) URL.revokeObjectURL(invoicePreviewUrl)
    }
  }, [invoicePreviewUrl])

  /* ----------------------------- Derivados --------------------------- */

  // Todos los productos vendibles (pacas y unidades) en una sola lista
  const catalog = useMemo<CatalogItem[]>(() => {
    if (!db) return []
    return db.pacas.flatMap((p) => [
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
  }, [db])

  const byCode = useMemo(() => new Map(catalog.map((c) => [c.codigo, c] as const)), [catalog])
  const pacaByCode = useMemo(
    () => new Map(db?.pacas.map((p) => [p.codigo, p] as const) ?? []),
    [db]
  )
  const sortedPacas = useMemo(
    () => (db ? [...db.pacas].sort((a, b) => a.nombre.localeCompare(b.nombre)) : []),
    [db]
  )

  // Inventario inicial en unidades, por paca (todas sus unidades comparten el mismo inventario)
  const baseStock = useMemo(() => {
    const base: Record<string, number> = {}
    db?.pacas.forEach((p) => {
      base[p.codigo] = p.stockInicialPacas * p.unidadesPorPaca
    })
    return base
  }, [db])

  // Lo que ha entrado por facturas, por paca
  const addedByPaca = useMemo(() => {
    const map: Record<string, { pacas: number; unidades: number }> = {}
    entries.forEach((e) => {
      const prev = map[e.pacaCodigo] ?? { pacas: 0, unidades: 0 }
      map[e.pacaCodigo] = {
        pacas: prev.pacas + e.cantidadPacas,
        unidades: prev.unidades + e.unidadesAgregadas,
      }
    })
    return map
  }, [entries])

  // Inventario actual = inicial + ingresos (facturas) - lo vendido en los registros
  const stock = useMemo(() => {
    const left = { ...baseStock }
    entries.forEach((e) => {
      left[e.pacaCodigo] = (left[e.pacaCodigo] ?? 0) + e.unidadesAgregadas
    })
    records.forEach((r) => {
      left[r.pacaCodigo] = (left[r.pacaCodigo] ?? 0) - r.unidadesDescontadas
    })
    return left
  }, [baseStock, entries, records])

  const totals = useMemo(() => {
    if (!db) {
      return { packs: 0, units: 0, initPacks: 0, initUnits: 0, addedPacks: 0, addedUnits: 0, costoEntradas: 0 }
    }
    // Las pacas se venden completas: solo cuentan las pacas enteras que quedan
    const packs = db.pacas.reduce(
      (s, p) => s + Math.floor((stock[p.codigo] ?? 0) / p.unidadesPorPaca),
      0
    )
    const units = db.pacas.reduce((s, p) => s + (stock[p.codigo] ?? 0), 0)
    const initPacks = db.pacas.reduce((s, p) => s + p.stockInicialPacas, 0)
    const initUnits = db.pacas.reduce((s, p) => s + (baseStock[p.codigo] ?? 0), 0)
    const addedPacks = entries.reduce((s, e) => s + e.cantidadPacas, 0)
    const addedUnits = entries.reduce((s, e) => s + e.unidadesAgregadas, 0)
    const costoEntradas = entries.reduce(
      (s, e) => s + (e.costoPaca > 0 ? e.cantidadPacas * e.costoPaca : 0),
      0
    )
    return { packs, units, initPacks, initUnits, addedPacks, addedUnits, costoEntradas }
  }, [db, stock, baseStock, entries])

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
    const list =
      tokens.length === 0 ? catalog : catalog.filter((c) => tokens.every((t) => c.texto.includes(t)))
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
    const text = importText.replace(/^\uFEFF/, '').replace(/^[\r\n]+/, '')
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
    const left = { ...stock } // inventario que va quedando a medida que se aceptan filas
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
          unidadesDescontadas =
            item.tipo === 'paca' ? cantidad * item.paca.unidadesPorPaca : cantidad
          const disponible = left[item.paca.codigo] ?? 0
          if (unidadesDescontadas > disponible) {
            estado = 'sin_inventario'
          } else {
            left[item.paca.codigo] = disponible - unidadesDescontadas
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
  }, [importText, importLookup, stock, imports])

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

  // Resumen en vivo de la factura por confirmar
  const invoiceSummary = useMemo(() => {
    let listas = 0
    let pacasLeidas = 0
    let pacasAAgregar = 0
    let unidadesAAgregar = 0
    let costoTotal = 0
    let nuevas = 0

    invoiceRows.forEach((r) => {
      const cant = Number.isInteger(r.cantidadPacas) && r.cantidadPacas >= 0 ? r.cantidadPacas : 0
      const sueltas =
        Number.isInteger(r.unidadesSueltas) && r.unidadesSueltas >= 0 ? r.unidadesSueltas : 0
      pacasLeidas += cant
      if (r.accion === 'omitir' || (cant === 0 && sueltas === 0)) return

      let undPorPaca = 0
      if (r.accion === 'crear') {
        if (!r.nuevoNombre.trim() || r.nuevoUnidadesPorPaca < 1) return
        undPorPaca = r.nuevoUnidadesPorPaca
        nuevas++
      } else {
        const paca = pacaByCode.get(r.accion)
        if (!paca) return
        undPorPaca = paca.unidadesPorPaca
      }

      listas++
      pacasAAgregar += cant
      unidadesAAgregar += cant * undPorPaca + sueltas
      if (r.costoPaca > 0) costoTotal += cant * r.costoPaca
    })

    return { listas, pacasLeidas, pacasAAgregar, unidadesAAgregar, costoTotal, nuevas }
  }, [invoiceRows, pacaByCode])

  const hasNewPacas = Boolean(
    db && initialDbRef.current && db.pacas.length > initialDbRef.current.pacas.length
  )

  const selected = selectedCode ? byCode.get(selectedCode) : undefined
  const qty = parseQty(qtyText)
  const previewTotal = selected && !Number.isNaN(qty) ? qty * selected.precio : 0

  useEffect(() => {
    if (open) document.getElementById(`opt-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  /* ----------------------------- Acciones ---------------------------- */

  const describeStock = (p: Paca) => {
    const left = stock[p.codigo] ?? 0
    return `${num.format(Math.floor(left / p.unidadesPorPaca))} pacas (${num.format(left)} und)`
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
    if (unidadesDescontadas > (stock[selected.paca.codigo] ?? 0)) {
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

  /* ------------------- Acciones: Agregar por factura ----------------- */

  const buildDraftRows = (parsed: GeminiInvoiceResponse): InvoiceDraftRow[] => {
    if (!db) return []
    return (parsed.items ?? []).map((it) => {
      const nombreFactura = (it.nombreFactura ?? '').trim()
      const cantidadPacas = Math.max(0, Math.round(Number(it.cantidadPacas) || 0))
      const unidadesSueltas = Math.max(0, Math.round(Number(it.unidadesSueltas) || 0))
      const costoPaca = Number(it.costoPaca) > 0 ? Math.round(Number(it.costoPaca)) : NaN
      const { paca, coincidencia } = findMatchingPaca(
        nombreFactura,
        db.pacas,
        aliases,
        it.pacaCodigoSugerido
      )
      const undPorPaca =
        it.unidadesPorPacaEstimado && it.unidadesPorPacaEstimado >= 2
          ? Math.round(it.unidadesPorPacaEstimado)
          : guessUnitsPerPack(nombreFactura)

      return {
        id: nextDraftRowId.current++,
        nombreFactura,
        cantidadPacas,
        unidadesSueltas,
        costoPaca,
        accion: paca ? paca.codigo : 'omitir',
        coincidencia,
        nuevoNombre: nombreFactura || 'PACA NUEVA',
        nuevoUnidadesPorPaca: undPorPaca,
        nuevoPrecioVenta: Number.isNaN(costoPaca) ? 0 : costoPaca,
      }
    })
  }

  // Envía la foto guardada a la IA (se puede repetir con el botón "Leer foto con IA")
  const analyzeInvoiceFile = async (file: File) => {
    if (!db) return
    if (!geminiKey.trim()) {
      setShowApiConfig(true)
      setInvoiceError(
        'Ingresa tu API key de Gemini en el campo de arriba y luego pulsa «Leer foto con IA», o usa «Pegar texto de factura (Google Lens)».'
      )
      return
    }
    setInvoiceError('')
    setInvoiceLoading(true)
    try {
      const { base64, mimeType } = await resizeImageToBase64(file)
      const parsed = await analyzeInvoicePhotoWithGemini(geminiKey, base64, mimeType, db.pacas)
      const draft = buildDraftRows(parsed)
      if (draft.length === 0) {
        setInvoiceError('No se encontraron productos en la foto. Intenta con mejor luz o más cerca.')
      }
      setInvoiceExpectedCajas(
        typeof parsed.totalCajasFactura === 'number' ? parsed.totalCajasFactura : null
      )
      setInvoiceRows(draft)
    } catch (err) {
      setInvoiceError(
        err instanceof Error ? err.message : 'Ocurrió un error al analizar la foto de la factura.'
      )
    } finally {
      setInvoiceLoading(false)
    }
  }

  const onInvoicePhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !db) return
    setInvoiceError('')
    setInvoiceExpectedCajas(null)
    setInvoiceRows([])
    setInvoicePreviewUrl(URL.createObjectURL(file))
    setInvoiceFile(file)
    void analyzeInvoiceFile(file)
  }

  const parsePastedInvoice = () => {
    if (!invoiceRawText.trim()) return
    setInvoiceError('')
    const parsed = parseInvoiceRawText(invoiceRawText)
    const draft = buildDraftRows(parsed)
    if (draft.length === 0) {
      setInvoiceError(
        'No pude detectar líneas con "CANT. N" o "C:N U:0". Verifica el texto pegado o agrega filas manualmente.'
      )
      return
    }
    setInvoiceExpectedCajas(
      typeof parsed.totalCajasFactura === 'number' ? parsed.totalCajasFactura : null
    )
    setInvoiceRows(draft)
  }

  const addManualInvoiceRow = () => {
    const firstPaca = sortedPacas[0]
    setInvoiceError('')
    setInvoiceRows((prev) => [
      ...prev,
      {
        id: nextDraftRowId.current++,
        nombreFactura: '',
        cantidadPacas: 1,
        unidadesSueltas: 0,
        costoPaca: NaN,
        accion: firstPaca ? firstPaca.codigo : 'crear',
        coincidencia: 'manual',
        nuevoNombre: '',
        nuevoUnidadesPorPaca: 24,
        nuevoPrecioVenta: 0,
      },
    ])
  }

  const updateInvoiceRow = (id: number, patch: Partial<InvoiceDraftRow>) => {
    setInvoiceRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  const removeInvoiceRow = (id: number) => {
    setInvoiceRows((prev) => prev.filter((r) => r.id !== id))
  }

  const clearInvoiceDraft = () => {
    setInvoicePreviewUrl('')
    setInvoiceFile(null)
    setInvoiceRows([])
    setInvoiceExpectedCajas(null)
    setInvoiceRawText('')
    setInvoiceError('')
  }

  const confirmInvoice = () => {
    if (!db) return
    const lote = nextInvoiceLote.current++
    const hora = new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })

    const usedCodes = new Set<string>()
    db.pacas.forEach((p) => {
      usedCodes.add(p.codigo)
      p.unidades.forEach((u) => usedCodes.add(u.codigo))
    })

    const newPacas: Paca[] = []
    const pacasNuevasCodes: string[] = []
    const newEntries: StockEntry[] = []
    const nextAliases = { ...aliases }

    for (const row of invoiceRows) {
      const cant = Number.isInteger(row.cantidadPacas) && row.cantidadPacas >= 0 ? row.cantidadPacas : 0
      const sueltas =
        Number.isInteger(row.unidadesSueltas) && row.unidadesSueltas >= 0 ? row.unidadesSueltas : 0
      if (row.accion === 'omitir' || (cant === 0 && sueltas === 0)) continue

      let targetPaca: Paca | undefined

      if (row.accion === 'crear') {
        const nombre = row.nuevoNombre.trim().toUpperCase()
        const undPorPaca = Math.max(1, Math.round(row.nuevoUnidadesPorPaca || 1))
        if (!nombre) continue
        const precioPaca = Math.max(0, Math.round(row.nuevoPrecioVenta || 0))
        // Mismo criterio de tu JSON: precio unidad = paca ÷ unidades, redondeado hacia arriba a la centena
        const precioUnidad = precioPaca > 0 ? Math.ceil(precioPaca / undPorPaca / 100) * 100 : 0

        const pacaCode = nextUniqueCode('P', usedCodes)
        const unitCode = nextUniqueCode('U', usedCodes)

        targetPaca = {
          codigo: pacaCode,
          nombre,
          precio: precioPaca,
          unidadesPorPaca: undPorPaca,
          stockInicialPacas: 0, // el inventario llega por el ingreso de la factura
          precioEstimado: precioPaca === 0,
          nota: 'Creada desde factura de compra.',
          unidades: [
            {
              codigo: unitCode,
              nombre: `${nombre} (UNIDAD)`,
              precio: precioUnidad,
              precioEstimado: true,
            },
          ],
        }
        newPacas.push(targetPaca)
        pacasNuevasCodes.push(pacaCode)
      } else {
        targetPaca = pacaByCode.get(row.accion)
      }

      if (!targetPaca) continue

      const unidadesAgregadas = cant * targetPaca.unidadesPorPaca + sueltas
      if (unidadesAgregadas <= 0) continue

      // Recordar el nombre de la factura para la próxima vez
      if (row.nombreFactura.trim()) {
        nextAliases[normName(row.nombreFactura)] = targetPaca.codigo
      }

      newEntries.push({
        id: nextEntryId.current++,
        hora,
        pacaCodigo: targetPaca.codigo,
        nombre: targetPaca.nombre,
        cantidadPacas: cant,
        unidadesSueltas: sueltas,
        unidadesPorPaca: targetPaca.unidadesPorPaca,
        unidadesAgregadas,
        costoPaca: row.costoPaca,
        origen: row.nombreFactura.trim() ? 'factura' : 'manual',
        lote,
      })
    }

    if (newEntries.length === 0) {
      setInvoiceError('No hay filas válidas seleccionadas para agregar al inventario.')
      return
    }

    if (newPacas.length > 0) {
      setDb((prev) => (prev ? { ...prev, pacas: [...prev.pacas, ...newPacas] } : prev))
    }

    setAliases(nextAliases)
    writeStorageJson(ALIAS_STORAGE_KEY, nextAliases)
    setEntries((prev) => [...prev, ...newEntries])
    setInvoiceBatches((prev) => [
      ...prev,
      {
        lote,
        hora,
        filas: newEntries.length,
        pacas: newEntries.reduce((s, e) => s + e.cantidadPacas, 0),
        unidades: newEntries.reduce((s, e) => s + e.unidadesAgregadas, 0),
        costoTotal: newEntries.reduce(
          (s, e) => s + (e.costoPaca > 0 ? e.cantidadPacas * e.costoPaca : 0),
          0
        ),
        pacasNuevas: pacasNuevasCodes,
      },
    ])
    clearInvoiceDraft()
  }

  const undoInvoiceBatch = (lote: number) => {
    const batch = invoiceBatches.find((b) => b.lote === lote)
    if (!batch) return

    // Verificar que al quitar estas entradas el inventario no quede negativo
    const toRemoveByPaca = new Map<string, number>()
    entries.forEach((e) => {
      if (e.lote !== lote) return
      toRemoveByPaca.set(e.pacaCodigo, (toRemoveByPaca.get(e.pacaCodigo) ?? 0) + e.unidadesAgregadas)
    })

    for (const [pacaCodigo, unitsToRemove] of toRemoveByPaca.entries()) {
      if ((stock[pacaCodigo] ?? 0) - unitsToRemove < 0) {
        const paca = pacaByCode.get(pacaCodigo)
        setInvoiceError(
          `No se puede deshacer el ingreso #${lote} porque ya se vendieron unidades de "${paca?.nombre ?? pacaCodigo}". Quita primero esas ventas.`
        )
        return
      }
    }

    setInvoiceError('')
    const remainingEntries = entries.filter((e) => e.lote !== lote)
    setEntries(remainingEntries)
    setInvoiceBatches((prev) => prev.filter((b) => b.lote !== lote))

    // Quitar del catálogo las pacas creadas en este ingreso (si ya no se usan)
    if (batch.pacasNuevas.length > 0) {
      const removable = new Set(
        batch.pacasNuevas.filter(
          (code) =>
            !records.some((r) => r.pacaCodigo === code) &&
            !remainingEntries.some((e) => e.pacaCodigo === code)
        )
      )
      if (removable.size > 0) {
        setDb((prev) =>
          prev ? { ...prev, pacas: prev.pacas.filter((p) => !removable.has(p.codigo)) } : prev
        )
      }
    }
  }

  // Descarga el catálogo con las pacas nuevas para reemplazar public/inventario.json
  const downloadUpdatedJson = () => {
    if (!db) return
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'inventario.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  const resetAll = () => {
    if (initialDbRef.current) setDb(initialDbRef.current)
    setRecords([])
    setEntries([])
    setQuery('')
    setSelectedCode(null)
    setQtyText('1')
    setError('')
    setShowReport(false)
    setImportText('')
    setImportFileError('')
    setImports([])
    setInvoiceBatches([])
    clearInvoiceDraft()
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
              onClick={() => setShowInvoice((v) => !v)}
              aria-expanded={showInvoice}
              className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
            >
              {showInvoice ? 'Ocultar ingreso' : '+ Agregar inventario (factura)'}
            </button>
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

        {/* Agregar inventario desde foto de factura */}
        {showInvoice && (
          <section
            aria-label="Agregar inventario desde factura"
            className="rounded-xl border border-t-4 border-stone-200 border-t-indigo-500 bg-white p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">Agregar inventario por foto de factura</h2>
                <p className="mt-1 text-sm text-stone-600">
                  Sube o toma la foto de la factura/tirilla de pedido. Se ignorará el bloque{' '}
                  <strong>CONSOLIDADO DE PEDIDO</strong> y podrás revisar o asignar cada paca antes de
                  sumarla al inventario.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setShowApiConfig((v) => !v)}
                  className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                >
                  {geminiKey ? 'API Key configurada ✓' : 'Configurar API Key (Gemini)'}
                </button>
                {hasNewPacas && (
                  <button
                    type="button"
                    onClick={downloadUpdatedJson}
                    className="rounded-md border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-800 hover:bg-indigo-100"
                  >
                    Descargar inventario.json
                  </button>
                )}
              </div>
            </div>

            {showApiConfig && (
              <div className="mt-3 rounded-lg border border-stone-200 bg-stone-50 p-3 text-sm">
                <label htmlFor="gemini-key" className="block font-medium text-stone-700">
                  Gemini API Key (se guarda solo en este navegador)
                </label>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <input
                    id="gemini-key"
                    type="password"
                    autoComplete="off"
                    placeholder="AIza..."
                    value={geminiKey}
                    onChange={(e) => {
                      setGeminiKey(e.target.value)
                      writeStorageText(GEMINI_KEY_STORAGE, e.target.value.trim())
                      setInvoiceError('')
                    }}
                    className={`${inputClass} max-w-md font-mono text-xs`}
                  />
                  {geminiKey && (
                    <button
                      type="button"
                      onClick={() => {
                        setGeminiKey('')
                        writeStorageText(GEMINI_KEY_STORAGE, '')
                      }}
                      className="text-xs text-red-700 hover:underline"
                    >
                      Borrar clave
                    </button>
                  )}
                </div>
                <p className="mt-1 text-xs text-stone-500">
                  Crea una clave gratuita en aistudio.google.com/apikey o define{' '}
                  <code>VITE_GEMINI_API_KEY</code> en tu archivo <code>.env</code>.
                </p>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <label className="cursor-pointer rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
                <span>{invoiceLoading ? 'Leyendo factura…' : '📷 Subir / tomar foto de factura'}</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  disabled={invoiceLoading}
                  onChange={onInvoicePhoto}
                  className="hidden"
                />
              </label>

              {invoiceFile && invoiceRows.length === 0 && (
                <button
                  type="button"
                  onClick={() => analyzeInvoiceFile(invoiceFile)}
                  disabled={invoiceLoading || !geminiKey.trim()}
                  className="rounded-md border border-indigo-600 bg-indigo-50 px-3 py-2 text-sm font-medium text-indigo-800 hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {invoiceLoading ? 'Leyendo…' : '✨ Leer foto con IA'}
                </button>
              )}

              <button
                type="button"
                onClick={addManualInvoiceRow}
                className="rounded-md border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50"
              >
                + Agregar fila manual
              </button>

              {(invoiceRows.length > 0 || invoicePreviewUrl) && (
                <button
                  type="button"
                  onClick={clearInvoiceDraft}
                  className="text-sm text-stone-600 hover:underline"
                >
                  Limpiar
                </button>
              )}
            </div>

            {/* Alternativa sin API key: pegar texto copiado con Google Lens */}
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer select-none text-xs font-medium text-stone-600 hover:text-stone-900">
                ¿Sin API key? Pegar texto copiado de la factura (ej. con Google Lens)
              </summary>
              <div className="mt-2 space-y-2">
                <textarea
                  rows={4}
                  value={invoiceRawText}
                  onChange={(e) => setInvoiceRawText(e.target.value)}
                  placeholder={
                    'FIN CONSOLIDADO DE PEDIDO\nC:4 U:0 _______________ QUATRO X12 CJ*1*1500ml\n4 X $44800 T $179.200\nCANT. 4 _______________ AGUILA LATA CJ*1*330ml\n4 X $64000 T $256.000'
                  }
                  className={`${inputClass} font-mono text-xs`}
                />
                <button
                  type="button"
                  onClick={parsePastedInvoice}
                  className="rounded-md border border-indigo-600 bg-white px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-50"
                >
                  Leer texto pegado
                </button>
              </div>
            </details>

            {invoiceError && (
              <p role="alert" className="mt-3 rounded-md bg-red-50 p-2.5 text-sm text-red-800">
                {invoiceError}
              </p>
            )}

            {invoiceLoading && (
              <p className="mt-3 text-sm text-indigo-700">
                Analizando la foto de la factura y cruzando con tu inventario…
              </p>
            )}

            {(invoiceRows.length > 0 || invoicePreviewUrl) && !invoiceLoading && (
              <div className="mt-4 grid gap-4 lg:grid-cols-[14rem_1fr]">
                {invoicePreviewUrl && (
                  <div className="rounded-lg border border-stone-200 bg-stone-50 p-2">
                    <img
                      src={invoicePreviewUrl}
                      alt="Vista previa de la factura"
                      className="max-h-96 w-full rounded object-contain"
                    />
                  </div>
                )}

                <div className={invoicePreviewUrl ? '' : 'lg:col-span-2'}>
                  {invoiceRows.length > 0 && (
                    <>
                      <div
                        aria-live="polite"
                        className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm"
                      >
                        <span className="font-medium">
                          {invoiceSummary.listas} de {invoiceRows.length} filas listas para ingresar
                        </span>
                        <span className="text-stone-600">
                          +{num.format(invoiceSummary.pacasAAgregar)} pacas (
                          {num.format(invoiceSummary.unidadesAAgregar)} und)
                          {invoiceSummary.costoTotal > 0
                            ? ` · compra ${money.format(invoiceSummary.costoTotal)}`
                            : ''}
                        </span>
                        {invoiceSummary.nuevas > 0 && (
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-xs font-medium text-indigo-800">
                            {invoiceSummary.nuevas}{' '}
                            {invoiceSummary.nuevas === 1 ? 'paca nueva' : 'pacas nuevas'}
                          </span>
                        )}
                      </div>

                      {invoiceExpectedCajas !== null && (
                        <p
                          className={`mt-2 rounded-md p-2 text-xs ${
                            invoiceExpectedCajas === invoiceSummary.pacasLeidas
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-amber-50 text-amber-900'
                          }`}
                        >
                          {invoiceExpectedCajas === invoiceSummary.pacasLeidas
                            ? `Verificación OK: las líneas suman ${invoiceSummary.pacasLeidas} cajas (coincide con el total de la factura).`
                            : `Ojo: la factura indica ${invoiceExpectedCajas} cajas, pero las líneas detectadas suman ${invoiceSummary.pacasLeidas}. Revisa si falta algún producto o ajusta las cantidades.`}
                        </p>
                      )}

                      <div className="mt-3 max-h-96 overflow-auto rounded-lg border border-stone-200">
                        <table className="w-full min-w-2xl text-left text-sm">
                          <thead className="sticky top-0 bg-stone-50 text-stone-600">
                            <tr>
                              <th className="px-3 py-2 font-medium">En factura</th>
                              <th className="w-24 px-3 py-2 text-right font-medium">Pacas</th>
                              <th className="px-3 py-2 font-medium">Asignar en inventario</th>
                              <th className="w-32 px-3 py-2 text-right font-medium">Costo/paca</th>
                              <th className="w-12 px-2 py-2" />
                            </tr>
                          </thead>
                          <tbody>
                            {invoiceRows.map((row) => {
                              const paca = pacaByCode.get(row.accion)
                              const undPorPaca =
                                row.accion === 'crear' ? row.nuevoUnidadesPorPaca : paca?.unidadesPorPaca ?? 0
                              const unidades = row.cantidadPacas * undPorPaca + row.unidadesSueltas
                              return (
                                <tr key={row.id} className="border-t border-stone-100 align-top">
                                  <td className="px-3 py-2">
                                    <div className="font-medium">
                                      {row.nombreFactura || (
                                        <span className="text-stone-400">Ingreso manual</span>
                                      )}
                                    </div>
                                    {row.unidadesSueltas > 0 && (
                                      <div className="text-xs text-stone-500">
                                        +{row.unidadesSueltas} und sueltas
                                      </div>
                                    )}
                                    {row.coincidencia &&
                                      row.accion !== 'omitir' &&
                                      row.accion !== 'crear' && (
                                        <span className="mt-1 inline-block rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                                          Cruce por {row.coincidencia}
                                        </span>
                                      )}
                                    {row.accion === 'omitir' && (
                                      <span className="mt-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                                        No encontrado (elige una paca o créala)
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-3 py-2">
                                    <input
                                      type="number"
                                      min={0}
                                      step={1}
                                      aria-label="Cantidad de pacas"
                                      value={row.cantidadPacas}
                                      onChange={(e) =>
                                        updateInvoiceRow(row.id, {
                                          cantidadPacas: Math.max(0, Math.round(Number(e.target.value) || 0)),
                                        })
                                      }
                                      className={`${inputClass} py-1 text-right tabular-nums`}
                                    />
                                    {unidades > 0 && (
                                      <div className="mt-1 text-right text-[11px] text-stone-500">
                                        +{num.format(unidades)} und
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-3 py-2">
                                    <select
                                      aria-label="Paca del inventario"
                                      value={row.accion}
                                      onChange={(e) =>
                                        updateInvoiceRow(row.id, {
                                          accion: e.target.value,
                                          coincidencia: 'manual',
                                        })
                                      }
                                      className={`${inputClass} py-1.5 text-xs`}
                                    >
                                      <option value="omitir">— Omitir esta fila —</option>
                                      <option value="crear">+ Crear como paca nueva en el catálogo</option>
                                      {sortedPacas.map((p) => (
                                        <option key={p.codigo} value={p.codigo}>
                                          {p.nombre} ({p.unidadesPorPaca} und)
                                        </option>
                                      ))}
                                    </select>

                                    {row.accion === 'crear' && (
                                      <div className="mt-2 grid gap-2 rounded-md bg-indigo-50 p-2 text-xs sm:grid-cols-3">
                                        <label className="block sm:col-span-3">
                                          <span className="text-[11px] text-stone-600">
                                            Nombre de la nueva paca
                                          </span>
                                          <input
                                            type="text"
                                            value={row.nuevoNombre}
                                            onChange={(e) =>
                                              updateInvoiceRow(row.id, { nuevoNombre: e.target.value })
                                            }
                                            className={`${inputClass} mt-0.5 py-1 text-xs`}
                                          />
                                        </label>
                                        <label className="block">
                                          <span className="text-[11px] text-stone-600">Und / paca</span>
                                          <input
                                            type="number"
                                            min={1}
                                            value={row.nuevoUnidadesPorPaca}
                                            onChange={(e) =>
                                              updateInvoiceRow(row.id, {
                                                nuevoUnidadesPorPaca: Math.max(
                                                  1,
                                                  Math.round(Number(e.target.value) || 1)
                                                ),
                                              })
                                            }
                                            className={`${inputClass} mt-0.5 py-1 text-xs`}
                                          />
                                        </label>
                                        <label className="block sm:col-span-2">
                                          <span className="text-[11px] text-stone-600">
                                            Precio de venta de la paca (COP)
                                          </span>
                                          <input
                                            type="number"
                                            min={0}
                                            step={100}
                                            value={row.nuevoPrecioVenta}
                                            onChange={(e) =>
                                              updateInvoiceRow(row.id, {
                                                nuevoPrecioVenta: Math.max(0, Number(e.target.value) || 0),
                                              })
                                            }
                                            className={`${inputClass} mt-0.5 py-1 text-xs`}
                                          />
                                        </label>
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-3 py-2">
                                    <input
                                      type="number"
                                      min={0}
                                      step={100}
                                      placeholder="Opcional"
                                      aria-label="Costo por paca"
                                      value={Number.isNaN(row.costoPaca) ? '' : row.costoPaca}
                                      onChange={(e) =>
                                        updateInvoiceRow(row.id, {
                                          costoPaca:
                                            e.target.value.trim() === ''
                                              ? NaN
                                              : Math.max(0, Number(e.target.value) || 0),
                                        })
                                      }
                                      className={`${inputClass} py-1 text-right tabular-nums`}
                                    />
                                  </td>
                                  <td className="px-2 py-2 text-right">
                                    <button
                                      type="button"
                                      onClick={() => removeInvoiceRow(row.id)}
                                      className="text-xs text-red-700 hover:underline"
                                    >
                                      Quitar
                                    </button>
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>

                      <button
                        type="button"
                        onClick={confirmInvoice}
                        disabled={invoiceSummary.listas === 0}
                        className="mt-3 rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Agregar {num.format(invoiceSummary.pacasAAgregar)}{' '}
                        {invoiceSummary.pacasAAgregar === 1 ? 'paca' : 'pacas'} al inventario
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {invoiceBatches.length > 0 && (
              <div className="mt-5 border-t border-stone-200 pt-4">
                <h3 className="text-sm font-semibold">Ingresos de inventario realizados</h3>
                <ul className="mt-2 space-y-1 text-sm">
                  {invoiceBatches.map((b) => (
                    <li key={b.lote} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Ingreso #{b.lote} · {b.hora} · +{num.format(b.pacas)} pacas (+
                        {num.format(b.unidades)} und)
                        {b.costoTotal > 0 ? ` · ${money.format(b.costoTotal)}` : ''}
                        {b.pacasNuevas.length > 0
                          ? ` · ${b.pacasNuevas.length} ${b.pacasNuevas.length === 1 ? 'paca nueva' : 'pacas nuevas'}`
                          : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => undoInvoiceBatch(b.lote)}
                        className="text-red-700 hover:underline"
                      >
                        Deshacer ingreso
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {/* Importar informe de ventas */}
        {showImport && (
          <section
            aria-label="Importar informe de ventas"
            className="rounded-xl border border-t-4 border-stone-200 border-t-emerald-500 bg-white p-5"
          >
            <h2 className="text-lg font-semibold">Importar informe de ventas</h2>
            <p className="mt-1 text-sm text-stone-600">
              En Google Sheets selecciona la tabla <strong>con la fila de encabezados</strong>{' '}
              (cantidad, referencia, articulo, precio, venta), cópiala y pégala aquí, o sube el
              archivo descargado como CSV. Cada fila se busca por código y, si no aparece, por
              nombre; las que coinciden se descuentan del inventario como ventas.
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
                <div aria-live="polite" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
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
                  <table className="w-full min-w-xl text-left text-sm">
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

        {/* Resumen */}
        <section aria-label="Resumen" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-stone-200 bg-white p-5">
            <p className="text-sm font-medium text-stone-600">Inventario total en pacas</p>
            <p className="mt-2 text-4xl font-semibold tabular-nums">{num.format(totals.packs)}</p>
            <p className="mt-1 text-xs text-stone-500">
              de {num.format(totals.initPacks)} iniciales
              {totals.addedPacks > 0 && (
                <span className="ml-1 font-medium text-indigo-700">
                  · +{num.format(totals.addedPacks)} ingresadas
                </span>
              )}
            </p>
          </div>
          <div className="rounded-xl border border-stone-200 bg-white p-5">
            <p className="text-sm font-medium text-stone-600">Unidades totales</p>
            <p className="mt-2 text-4xl font-semibold tabular-nums">{num.format(totals.units)}</p>
            <p className="mt-1 text-xs text-stone-500">
              de {num.format(totals.initUnits)} iniciales
              {totals.addedUnits > 0 && (
                <span className="ml-1 font-medium text-indigo-700">
                  · +{num.format(totals.addedUnits)} ingresadas
                </span>
              )}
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
            {totals.costoEntradas > 0 && (
              <p className="mt-1 text-xs text-stone-500">
                Compras ingresadas: {money.format(totals.costoEntradas)}
              </p>
            )}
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

            <section aria-label="Registros de venta" className="rounded-xl border border-stone-200 bg-white p-5">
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
              Se actualiza con cada venta o factura ingresada. Abre una paca para ver sus unidades.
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
                  {db.pacas.map((p) => {
                    const left = stock[p.codigo] ?? 0
                    const added = addedByPaca[p.codigo]
                    return (
                      <tr key={p.codigo} className="border-b border-stone-100 align-top">
                        <td className="py-2 pr-3">
                          <div className="flex flex-wrap items-center gap-2 font-medium">
                            <span>{p.nombre}</span>
                            {added && added.unidades > 0 && (
                              <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-medium text-indigo-800">
                                +{num.format(added.pacas)} pacas
                              </span>
                            )}
                          </div>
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
                          {num.format(Math.floor(left / p.unidadesPorPaca))}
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
          <section aria-label="Informe de ventas" className="rounded-xl border border-stone-300 bg-white p-5">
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

            <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-5">
              <div className="rounded-lg bg-stone-50 p-3">
                <dt className="text-stone-600">Pacas vendidas</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums">{num.format(report.pacasVendidas)}</dd>
              </div>
              <div className="rounded-lg bg-stone-50 p-3">
                <dt className="text-stone-600">Unidades vendidas</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums">
                  {num.format(report.unidadesVendidas)}
                </dd>
              </div>
              <div className="rounded-lg bg-indigo-50 p-3">
                <dt className="text-indigo-800">Pacas ingresadas</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums text-indigo-950">
                  +{num.format(totals.addedPacks)}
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
              Unidades descontadas por ventas: {num.format(report.unidadesDescontadas)} · Unidades
              ingresadas por facturas: {num.format(totals.addedUnits)}
            </p>
          </section>
        )}
      </div>
    </div>
  )
}