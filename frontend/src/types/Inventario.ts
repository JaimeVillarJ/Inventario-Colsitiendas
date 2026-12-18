/* ------------------------------------------------------------------ */
/* Tipos (reflejan la estructura de inventario.json)                   */
/*                                                                     */
/* Cualquier producto solo necesita: codigo, nombre y precio.          */
/* Una paca además indica cuántas unidades trae, su inventario inicial */
/* y la lista de unidades (sabores/presentaciones) que salen de ella.  */
/* ------------------------------------------------------------------ */

export type SeccionId = 'caja' | 'inventario' | 'factura' | 'importar' | 'informe'

export type Producto = {
  codigo: string
  nombre: string
  precio: number
  /** true si el precio no venía en el listado original */
  precioEstimado?: boolean
}

export type Paca = Producto & {
  unidadesPorPaca: number
  stockInicialPacas: number
  stockInicialUnidades?: number
  unidades: Producto[]
  cruceAproximado?: boolean
  nota?: string
}

export type Database = { pacas: Paca[] }

export type CatalogItem = {
  tipo: 'paca' | 'unidad'
  codigo: string
  nombre: string
  precio: number
  precioEstimado?: boolean
  paca: Paca // la paca de la que se descuenta el inventario
  texto: string // código + nombre normalizados, para buscar
}

export type SaleRecord = {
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
  /** fecha/hora ISO de creación en Supabase */
  creadoEn?: string
}

export type StockEntry = {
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
  /** fecha/hora ISO de creación en Supabase */
  creadoEn?: string
}

export type InvoiceBatch = {
  lote: number
  hora: string
  filas: number
  pacas: number
  unidades: number
  costoTotal: number
  pacasNuevas: string[] // códigos creados en este lote, por si se deshace
}

export type InvoiceDraftRow = {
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

export type GeminiInvoiceResponse = {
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

export type ImportEstado =
  | 'ok'
  | 'sin_coincidencia'
  | 'ambiguo'
  | 'cantidad_invalida'
  | 'sin_inventario'

export type ImportRow = {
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

export type ImportAnalysis = {
  error: string
  rows: ImportRow[]
  /** texto normalizado: sirve para detectar la misma tabla importada dos veces */
  firma: string
  repetidaDe: number | null
}

export type ImportBatch = {
  lote: number
  hora: string
  filas: number
  omitidas: number
  dinero: number
  firma: string
}

export type TotalsSummary = {
  packs: number
  units: number
  initPacks: number
  initUnits: number
  addedPacks: number
  addedUnits: number
  costoEntradas: number
}

export type ReportRow = {
  tipo: SaleRecord['tipo']
  codigo: string
  nombre: string
  cantidad: number
  dinero: number
}

export type ReportSummary = {
  rows: ReportRow[]
  pacasVendidas: number
  unidadesVendidas: number
  dinero: number
  unidadesDescontadas: number
}
