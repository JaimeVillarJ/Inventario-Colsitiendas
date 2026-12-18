import type {
  Database,
  GeminiInvoiceResponse,
  ImportEstado,
  InvoiceDraftRow,
  Paca,
  Producto,
} from '../types/Inventario'

/* ------------------------------------------------------------------ */
/* Constantes y utilidades                                             */
/* ------------------------------------------------------------------ */

// Endpoint del backend Express conectado a Supabase (public.pacas y public.paca_unidades)
export const DB_URL = '/api/inventario'
export const ALIAS_STORAGE_KEY = 'inventario_factura_aliases_v1'
export const GEMINI_KEY_STORAGE = 'inventario_gemini_api_key'

// Modelos a intentar, en orden. Si Google retira uno, se prueba el siguiente.
export const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash']

// Si usas Vite, puedes definir VITE_GEMINI_API_KEY en tu .env local
export const ENV_GEMINI_KEY =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_GEMINI_API_KEY ?? ''

export const money = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
})
export const num = new Intl.NumberFormat('es-CO')

/** Minúsculas y sin tildes: "PIÑA" y "pina" se buscan igual. */
export const norm = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Convierte el texto de un input en un entero >= 0 (o NaN si es inválido). */
export const parseQty = (value: string): number => {
  if (value.trim() === '') return 0
  const n = Number(value)
  return Number.isInteger(n) && n >= 0 ? n : NaN
}

export const normName = (s: string) => norm(s).replace(/\s+/g, ' ').trim()
export const normCode = (s: string) => norm(s).replace(/\s+/g, '')

/**
 * Números como los muestra Google Sheets en Colombia:
 * "2,000" = 2 (coma decimal) y "10.700" = 10700 (punto de miles).
 */
export const parseNumber = (raw: string): number => {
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
export const parseDelimited = (text: string, delim: string): string[][] => {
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

export const readStorageJson = <T,>(key: string, fallback: T): T => {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export const writeStorageJson = (key: string, value: unknown) => {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // ignorar si localStorage no está disponible
  }
}

export const readStorageText = (key: string): string => {
  try {
    return window.localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

export const writeStorageText = (key: string, value: string) => {
  try {
    if (value) window.localStorage.setItem(key, value)
    else window.localStorage.removeItem(key)
  } catch {
    // ignorar si localStorage no está disponible
  }
}

/** Intenta inferir cuántas unidades trae una paca a partir del nombre (ej. "QUATRO X12" -> 12). */
export const guessUnitsPerPack = (nombre: string): number => {
  const n = norm(nombre)
  if (/six\s*pack/.test(n)) return 6
  const m = n.match(/\b(?:x\s*(\d{1,2})|(\d{1,2})\s*(?:und|un|u))\b/)
  const val = Number(m?.[1] ?? m?.[2] ?? 0)
  return val >= 2 && val <= 60 ? val : 24
}

/** Normaliza palabras de producto para cruzar nombres de factura con el inventario. */
export const productTokens = (raw: string): string[] => {
  const stop = new Set([
    'paca',
    'de',
    'x',
    'un',
    'und',
    'unidades',
    'cj',
    'ml',
    'l',
    'lt',
    'gr',
    'g',
    '1',
  ])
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
export const findMatchingPaca = (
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
export const nextUniqueCode = (prefix: 'P' | 'U', used: Set<string>): string => {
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
export const resizeImageToBase64 = (
  file: File,
  maxDim = 1600
): Promise<{ base64: string; mimeType: string }> =>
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

/** Analiza la foto de la factura a través de nuestro backend (/api/leer-recibo). */
export const analyzeInvoicePhotoWithGemini = async (
  apiKey: string,
  base64: string,
  mimeType: string,
  pacas: Paca[]
): Promise<GeminiInvoiceResponse> => {
  const res = await fetch('/api/leer-recibo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      base64,
      mimeType,
      apiKey: apiKey.trim() || undefined,
      pacas: pacas.map((p) => ({
        codigo: p.codigo,
        nombre: p.nombre,
        unidadesPorPaca: p.unidadesPorPaca,
      })),
    }),
  })

  const data = (await res.json().catch(() => null)) as
    | (GeminiInvoiceResponse & { error?: string })
    | null

  if (!res.ok) {
    throw new Error(data?.error || `Error HTTP ${res.status} al analizar la factura.`)
  }
  if (!data) {
    throw new Error('El servidor no devolvió datos legibles de la factura.')
  }
  return data
}

/** Alternativa sin API key: lee texto copiado de la factura (ej. con Google Lens). */
export const parseInvoiceRawText = (raw: string): GeminiInvoiceResponse => {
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
export const HEADERS: Record<'cantidad' | 'codigo' | 'nombre' | 'precio' | 'venta', string[]> = {
  cantidad: ['cantidad', 'cant', 'cantidades', 'qty'],
  codigo: ['referencia', 'codigo', 'cod', 'ref', 'sku'],
  nombre: ['articulo', 'producto', 'nombre', 'descripcion'],
  precio: ['precio', 'precio unitario', 'precio unidad', 'valor unitario'],
  venta: ['venta', 'total', 'subtotal', 'valor venta', 'valor total'],
}

export const ESTADO_LABEL: Record<ImportEstado, { texto: string; clase: string }> = {
  ok: { texto: 'Lista', clase: 'bg-emerald-100 text-emerald-800' },
  sin_coincidencia: { texto: 'No encontrado', clase: 'bg-red-100 text-red-800' },
  ambiguo: { texto: 'Nombre repetido', clase: 'bg-red-100 text-red-800' },
  cantidad_invalida: { texto: 'Cantidad inválida', clase: 'bg-red-100 text-red-800' },
  sin_inventario: { texto: 'Sin inventario', clase: 'bg-amber-100 text-amber-800' },
}

export const findDuplicateCodes = (db: Database): string[] => {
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

export const inputClass =
  'w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 ' +
  'placeholder:text-stone-400 focus:border-stone-500 focus:outline-none focus:ring-2 focus:ring-stone-300'
