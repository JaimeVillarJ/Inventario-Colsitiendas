import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import type { StockEntry } from '../types/Inventario'
import { money, num } from './Inventario'

export type SalesSummaryRow = {
  tipo: 'paca' | 'unidad'
  codigo: string
  nombre: string
  cantidad: number
  unidadesDescontadas: number
  dinero: number
}

export type PacaBalanceRow = {
  codigo: string
  nombre: string
  unidadesPorPaca: number
  inicialUnidades: number
  ingresoPacas: number
  ingresoUnidades: number
  vendioUnidades: number
  restantePacas: number
  restanteUnidades: number
  dineroVendido: number
  costoInvertido: number
  balance: number
}

export type InformePdfData = {
  periodoTitulo: string
  nombreArchivo: string
  resumen: {
    dineroVendido: number
    pacasVendidas: number
    unidadesVendidas: number
    unidadesDescontadas: number
    totalRegistrosVenta: number
    costoCompras: number
    pacasIngresadas: number
    unidadesIngresadas: number
    gananciaNeta: number
    gananciaBrutaEstimada: number | null
    ventasConCostoPct: number
    inventarioRestantePacas: number
    inventarioRestanteUnidades: number
  }
  ingresos: StockEntry[]
  ventas: SalesSummaryRow[]
  balancePacas: PacaBalanceRow[]
}

type JsPdfWithAutoTable = jsPDF & {
  lastAutoTable?: { finalY: number }
}

const loadLogoDataUrl = async (): Promise<string | null> => {
  try {
    const res = await fetch('/favicon.png')
    if (!res.ok) return null
    const blob = await res.blob()
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader()
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null)
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

export const exportarInformePdf = async (data: InformePdfData) => {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' }) as JsPdfWithAutoTable
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 14
  const contentWidth = pageWidth - margin * 2
  const generadoEn = new Date().toLocaleString('es-CO', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })

  // Encabezado con colores de marca Colsitiendas
  doc.setFillColor(29, 78, 216) // azul #1d4ed8
  doc.rect(0, 0, pageWidth, 28, 'F')
  doc.setFillColor(250, 204, 21) // amarillo #facc15
  doc.rect(0, 28, pageWidth, 2, 'F')

  const logo = await loadLogoDataUrl()
  let titleX = margin
  if (logo) {
    try {
      doc.addImage(logo, 'PNG', margin, 5, 18, 18)
      titleX = margin + 22
    } catch {
      // Si el navegador no puede decodificar la imagen, continuar sin logo
    }
  }

  doc.setTextColor(255, 255, 255)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(15)
  doc.text('Colsitiendas · Informe de Ventas e Inventario', titleX, 13)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9.5)
  doc.text(`Período: ${data.periodoTitulo}   |   Generado: ${generadoEn}`, titleX, 20.5)

  // Tarjetas de resumen (2 filas × 3 columnas)
  let y = 36
  const gap = 4
  const cardW = (contentWidth - gap * 2) / 3
  const cardH = 18

  const { resumen } = data
  const cards: Array<{
    titulo: string
    valor: string
    detalle: string
    bg: [number, number, number]
    accent: [number, number, number]
  }> = [
    {
      titulo: 'Total vendido',
      valor: money.format(resumen.dineroVendido),
      detalle: `${num.format(resumen.pacasVendidas)} pacas · ${num.format(resumen.unidadesVendidas)} und (${resumen.totalRegistrosVenta} reg.)`,
      bg: [240, 249, 255],
      accent: [3, 105, 161],
    },
    {
      titulo: 'Compras / Facturas',
      valor: money.format(resumen.costoCompras),
      detalle: `+${num.format(resumen.pacasIngresadas)} pacas (+${num.format(resumen.unidadesIngresadas)} und)`,
      bg: [238, 242, 255],
      accent: [67, 56, 202],
    },
    {
      titulo: 'Ganancia neta (Ventas - Compras)',
      valor: money.format(resumen.gananciaNeta),
      detalle:
        resumen.gananciaBrutaEstimada !== null
          ? `Margen est. vendido: ${money.format(resumen.gananciaBrutaEstimada)} (${resumen.ventasConCostoPct}%)`
          : 'Sin costos de factura para margen unitario',
      bg: resumen.gananciaNeta >= 0 ? [236, 253, 245] : [254, 242, 242],
      accent: resumen.gananciaNeta >= 0 ? [4, 120, 87] : [185, 28, 28],
    },
    {
      titulo: 'Pacas ingresadas',
      valor: `+${num.format(resumen.pacasIngresadas)} pacas`,
      detalle: `+${num.format(resumen.unidadesIngresadas)} unidades ingresadas`,
      bg: [245, 245, 244],
      accent: [68, 64, 60],
    },
    {
      titulo: 'Unidades vendidas (descontadas)',
      valor: `-${num.format(resumen.unidadesDescontadas)} und`,
      detalle: `${num.format(resumen.pacasVendidas)} pacas · ${num.format(resumen.unidadesVendidas)} und sueltas`,
      bg: [245, 245, 244],
      accent: [68, 64, 60],
    },
    {
      titulo: 'Inventario restante actual',
      valor: `${num.format(resumen.inventarioRestantePacas)} pacas`,
      detalle: `${num.format(resumen.inventarioRestanteUnidades)} unidades disponibles`,
      bg: [254, 252, 232],
      accent: [161, 98, 7],
    },
  ]

  cards.forEach((c, idx) => {
    const col = idx % 3
    const row = Math.floor(idx / 3)
    const x = margin + col * (cardW + gap)
    const cy = y + row * (cardH + gap)

    doc.setFillColor(...c.bg)
    doc.setDrawColor(226, 232, 240)
    doc.roundedRect(x, cy, cardW, cardH, 2, 2, 'FD')

    doc.setTextColor(100, 116, 139)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(7.5)
    doc.text(c.titulo, x + 3, cy + 5)

    doc.setTextColor(...c.accent)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11.5)
    doc.text(c.valor, x + 3, cy + 11.5)

    doc.setTextColor(87, 83, 78)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(6.8)
    doc.text(c.detalle, x + 3, cy + 15.8, { maxWidth: cardW - 6 })
  })

  y += cardH * 2 + gap + 8

  const drawSectionTitle = (title: string) => {
    if (y > pageHeight - 36) {
      doc.addPage()
      y = 18
    }
    doc.setTextColor(29, 78, 216)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11)
    doc.text(title, margin, y)
    y += 3
  }

  // 1. Pacas ingresadas en el período
  drawSectionTitle('1. Pacas ingresadas en el período')
  if (data.ingresos.length === 0) {
    doc.setTextColor(120, 113, 108)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.text('No se registraron ingresos de inventario en este período.', margin, y + 4)
    y += 11
  } else {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      styles: { fontSize: 7.5, cellPadding: 2 },
      headStyles: { fillColor: [67, 56, 202], textColor: 255, fontStyle: 'bold' },
      footStyles: { fillColor: [238, 242, 255], textColor: [30, 27, 75], fontStyle: 'bold' },
      head: [['Hora', 'Lote', 'Producto (Paca)', 'Pacas', 'Sueltas', 'Total und', 'Costo/paca', 'Total compra']],
      body: data.ingresos.map((e) => {
        const sub = e.costoPaca > 0 && e.cantidadPacas > 0 ? e.cantidadPacas * e.costoPaca : 0
        return [
          e.hora,
          `#${e.lote}`,
          e.nombre,
          `+${num.format(e.cantidadPacas)}`,
          e.unidadesSueltas > 0 ? `+${num.format(e.unidadesSueltas)}` : '0',
          `+${num.format(e.unidadesAgregadas)}`,
          e.costoPaca > 0 ? money.format(e.costoPaca) : '—',
          sub > 0 ? money.format(sub) : '—',
        ]
      }),
      foot: [
        [
          'Total',
          '',
          `${data.ingresos.length} ${data.ingresos.length === 1 ? 'movimiento' : 'movimientos'}`,
          `+${num.format(resumen.pacasIngresadas)}`,
          '',
          `+${num.format(resumen.unidadesIngresadas)}`,
          '',
          money.format(resumen.costoCompras),
        ],
      ],
      columnStyles: {
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right' },
      },
    })
    y = (doc.lastAutoTable?.finalY ?? y) + 9
  }

  // 2. Ventas realizadas en el período
  drawSectionTitle('2. Ventas realizadas en el período')
  if (data.ventas.length === 0) {
    doc.setTextColor(120, 113, 108)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.text('No se registraron ventas en este período.', margin, y + 4)
    y += 11
  } else {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      styles: { fontSize: 7.5, cellPadding: 2 },
      headStyles: { fillColor: [3, 105, 161], textColor: 255, fontStyle: 'bold' },
      footStyles: { fillColor: [240, 249, 255], textColor: [12, 74, 110], fontStyle: 'bold' },
      head: [['Tipo', 'Código', 'Referencia', 'Cant.', 'Und. desc.', 'Precio prom.', 'Total vendido']],
      body: data.ventas.map((r) => [
        r.tipo === 'paca' ? 'Paca' : 'Unidad',
        r.codigo,
        r.nombre,
        num.format(r.cantidad),
        `-${num.format(r.unidadesDescontadas)}`,
        money.format(r.cantidad > 0 ? Math.round(r.dinero / r.cantidad) : 0),
        money.format(r.dinero),
      ]),
      foot: [
        [
          'Total',
          '',
          `${num.format(resumen.pacasVendidas)} pacas · ${num.format(resumen.unidadesVendidas)} und`,
          '',
          `-${num.format(resumen.unidadesDescontadas)}`,
          '',
          money.format(resumen.dineroVendido),
        ],
      ],
      columnStyles: {
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
      },
    })
    y = (doc.lastAutoTable?.finalY ?? y) + 9
  }

  // 3. Inventario restante y balance por paca
  drawSectionTitle('3. Inventario restante y balance por paca')
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    styles: { fontSize: 7, cellPadding: 1.8 },
    headStyles: { fillColor: [28, 25, 23], textColor: 255, fontStyle: 'bold' },
    footStyles: { fillColor: [245, 245, 244], textColor: [28, 25, 23], fontStyle: 'bold' },
    head: [
      [
        'Paca',
        'Inicial',
        'Ingresó',
        'Vendió',
        'Rest. pacas',
        'Rest. und',
        'Vendido',
        'Invertido',
        'Balance',
      ],
    ],
    body: data.balancePacas.map((b) => [
      b.nombre,
      `${num.format(b.inicialUnidades)} u`,
      b.ingresoUnidades > 0 ? `+${num.format(b.ingresoPacas)}p (+${num.format(b.ingresoUnidades)}u)` : '—',
      b.vendioUnidades > 0 ? `-${num.format(b.vendioUnidades)} u` : '—',
      num.format(b.restantePacas),
      num.format(b.restanteUnidades),
      b.dineroVendido > 0 ? money.format(b.dineroVendido) : '—',
      b.costoInvertido > 0 ? money.format(b.costoInvertido) : '—',
      b.dineroVendido > 0 || b.costoInvertido > 0 ? money.format(b.balance) : '—',
    ]),
    foot: [
      [
        `Total (${data.balancePacas.length} pacas)`,
        '',
        `+${num.format(resumen.unidadesIngresadas)} u`,
        `-${num.format(resumen.unidadesDescontadas)} u`,
        num.format(resumen.inventarioRestantePacas),
        num.format(resumen.inventarioRestanteUnidades),
        money.format(resumen.dineroVendido),
        money.format(resumen.costoCompras),
        money.format(resumen.gananciaNeta),
      ],
    ],
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
    },
  })

  // Pie de página con numeración
  const totalPages = doc.getNumberOfPages()
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(120, 113, 108)
    doc.text(`Colsitiendas · Informe de Ventas e Inventario (${data.periodoTitulo})`, margin, pageHeight - 8)
    doc.text(`Página ${p} de ${totalPages}`, pageWidth - margin, pageHeight - 8, { align: 'right' })
  }

  doc.save(data.nombreArchivo)
}
