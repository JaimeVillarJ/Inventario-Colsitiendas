import { useMemo, useState } from "react";
import type { ProductoData } from "../../types/dashboard";

export interface VentaMensualPeriodo {
  mes: string;
  unidades: number;
  meta: number;
  festividad: string;
  inventarioInicial?: number;
  unidadesPedidas?: number;
}

export interface ProductoConPeriodo extends Omit<ProductoData, "ventasMensuales"> {
  ventasMensuales: VentaMensualPeriodo[];
}

interface ProductDecisionDashboardProps {
  productos: ProductoConPeriodo[];
}

/* ------------------------------------------------------------------ */
/* Paleta del supermercado: rojo, amarillo, azul y blanco              */
/* ------------------------------------------------------------------ */
const ROJO = "#dc2626";
const ROJO_CLARO = "#f87171";
const AMARILLO = "#facc15";
const AMARILLO_CLARO = "#fde68a";
const AZUL = "#1d4ed8";
const AZUL_CLARO = "#60a5fa";
const GRIS = "#e2e8f0";

const PALETA = [AZUL, ROJO, AMARILLO, AZUL_CLARO, ROJO_CLARO, AMARILLO_CLARO, "#1e3a8a", "#991b1b"];

const TODAS = "Todas";
const TODOS = "Todos";

const cop = new Intl.NumberFormat("es-CO", {
  style: "currency",
  currency: "COP",
  maximumFractionDigits: 0,
});
const num = new Intl.NumberFormat("es-CO");

/* ------------------------------------------------------------------ */
/* Tipos locales                                                       */
/* ------------------------------------------------------------------ */
type EstadoCompra = "AUMENTAR" | "MANTENER" | "REDUCIR" | "DETENER";

interface Slice {
  label: string;
  value: number;
  color: string;
}

interface StatsProducto {
  producto: ProductoConPeriodo;
  inventarioInicial: number;
  unidades: number;
  inventarioRestante: number;
  meta: number;
  metaSiguienteMes: number;
  nombreSiguienteMes: string;
  promedioMensual: number;
  cumplimientoPct: number;
  coberturaMeses: number;
  costoUnitario: number;
  precioVenta: number;
  costoTotal: number;
  ingresos: number;
  utilidad: number;
  estado: EstadoCompra;
  pedidoRealizadoMes: number;
  pedidoSugerido: number;
}

const ESTADO_INFO: Record<EstadoCompra, { texto: string; color: string; badge: string }> = {
  AUMENTAR: { texto: "Aumentar compra", color: AZUL, badge: "bg-blue-700 text-white" },
  MANTENER: { texto: "Mantener compra", color: AMARILLO, badge: "bg-yellow-300 text-slate-900" },
  REDUCIR: { texto: "Reducir compra", color: "#f97316", badge: "bg-orange-500 text-white" },
  DETENER: { texto: "Detener compra", color: ROJO, badge: "bg-red-600 text-white" },
};

/* ------------------------------------------------------------------ */
/* Reglas de decisión                                                  */
/* ------------------------------------------------------------------ */
const estadoDeCompra = (cumplimientoPct: number, coberturaMeses: number): EstadoCompra => {
  if (cumplimientoPct >= 110 && coberturaMeses < 1.5) return "AUMENTAR";
  if (cumplimientoPct < 65 || coberturaMeses > 3) return "DETENER";
  if (cumplimientoPct < 85 || coberturaMeses > 1.8) return "REDUCIR";
  return "MANTENER";
};

const calcularPedidoSugerido = (
  estado: EstadoCompra,
  demandaObjetivoSiguienteMes: number,
  inventarioRestante: number
): number => {
  if (estado === "DETENER") return 0;

  const factor =
    estado === "AUMENTAR"
      ? 1.25
      : estado === "REDUCIR"
      ? 0.85
      : 1.05;

  const requerimientoBruto = Math.round(demandaObjetivoSiguienteMes * factor);
  return Math.max(0, requerimientoBruto - inventarioRestante);
};

const calcularPedidoRealizadoMes = (
  p: ProductoConPeriodo,
  mesesFiltrados: VentaMensualPeriodo[],
  indiceMes: number,
  esAnual: boolean
): number => {
  const tieneDatoExplicito = mesesFiltrados.some((m) => typeof m.unidadesPedidas === "number");
  if (tieneDatoExplicito) {
    return mesesFiltrados.reduce((acc, m) => acc + (m.unidadesPedidas ?? 0), 0);
  }

  // Si el JSON no incluye unidadesPedidas, estimamos el reabastecimiento del periodo
  // a partir de la variación de inventario entre periodos y las unidades vendidas
  if (!esAnual && indiceMes >= 0) {
    const filaActual = p.ventasMensuales[indiceMes];
    const invActual = filaActual.inventarioInicial ?? p.stockActual;
    const restanteActual = Math.max(0, invActual - filaActual.unidades);
    const siguienteFila =
      indiceMes + 1 < p.ventasMensuales.length ? p.ventasMensuales[indiceMes + 1] : undefined;

    if (siguienteFila && typeof siguienteFila.inventarioInicial === "number") {
      return Math.max(0, siguienteFila.inventarioInicial - restanteActual);
    }
    return filaActual.unidades;
  }

  return mesesFiltrados.reduce((acc, m) => acc + m.unidades, 0);
};

const calcularProducto = (p: ProductoConPeriodo, mes: string): StatsProducto => {
  const esAnual = mes === TODOS;
  const indiceMes = esAnual
    ? p.ventasMensuales.length - 1
    : p.ventasMensuales.findIndex((m) => m.mes === mes);

  const mesesFiltrados = esAnual
    ? p.ventasMensuales
    : indiceMes >= 0
    ? [p.ventasMensuales[indiceMes]]
    : [];

  const unidades = mesesFiltrados.reduce((a, m) => a + m.unidades, 0);
  const meta = mesesFiltrados.reduce((a, m) => a + m.meta, 0);

  let inventarioInicial = 0;
  let inventarioRestante = 0;

  if (esAnual) {
    const primerMes = p.ventasMensuales[0];
    const ultimoMes = p.ventasMensuales[p.ventasMensuales.length - 1];
    inventarioInicial = primerMes?.inventarioInicial ?? p.stockActual;
    const invUltimo = ultimoMes?.inventarioInicial ?? p.stockActual;
    inventarioRestante = Math.max(0, invUltimo - (ultimoMes?.unidades ?? 0));
  } else if (indiceMes >= 0) {
    const filaMes = p.ventasMensuales[indiceMes];
    inventarioInicial = filaMes.inventarioInicial ?? p.stockActual;
    inventarioRestante = Math.max(0, inventarioInicial - filaMes.unidades);
  }

  const indiceSiguiente =
    p.ventasMensuales.length > 0 ? (indiceMes + 1) % p.ventasMensuales.length : -1;
  const siguienteMesObj = indiceSiguiente >= 0 ? p.ventasMensuales[indiceSiguiente] : undefined;
  const metaSiguienteMes = siguienteMesObj?.meta ?? meta;
  const nombreSiguienteMes = siguienteMesObj?.mes ?? "Siguiente mes";

  const promedioMensual = mesesFiltrados.length > 0 ? unidades / mesesFiltrados.length : 0;
  const cumplimientoPct = meta > 0 ? Math.round((unidades / meta) * 100) : 0;
  const baseCobertura = metaSiguienteMes > 0 ? metaSiguienteMes : promedioMensual;
  const coberturaMeses =
    baseCobertura > 0 ? Number((inventarioRestante / baseCobertura).toFixed(1)) : 0;

  const estado = estadoDeCompra(cumplimientoPct, coberturaMeses);
  const pedidoRealizadoMes = calcularPedidoRealizadoMes(p, mesesFiltrados, indiceMes, esAnual);
  const pedidoSugerido = calcularPedidoSugerido(estado, metaSiguienteMes, inventarioRestante);

  const costoTotal = unidades * p.costoUnitario;
  const ingresos = unidades * p.precioVenta;

  return {
    producto: p,
    inventarioInicial,
    unidades,
    inventarioRestante,
    meta,
    metaSiguienteMes,
    nombreSiguienteMes,
    promedioMensual,
    cumplimientoPct,
    coberturaMeses,
    costoUnitario: p.costoUnitario,
    precioVenta: p.precioVenta,
    costoTotal,
    ingresos,
    utilidad: ingresos - costoTotal,
    estado,
    pedidoRealizadoMes,
    pedidoSugerido,
  };
};

/* ------------------------------------------------------------------ */
/* Gráfico circular (SVG, sin dependencias)                            */
/* ------------------------------------------------------------------ */
interface DonutProps {
  data: Slice[];
  centro: string;
  subcentro?: string;
  formatoValor?: (v: number) => string;
}

const Donut = ({ data, centro, subcentro, formatoValor = (v) => num.format(Math.round(v)) }: DonutProps) => {
  const radio = 70;
  const grosor = 26;
  const circunferencia = 2 * Math.PI * radio;
  const total = data.reduce((a, d) => a + d.value, 0);

  const arcos = data
    .filter((d) => d.value > 0)
    .reduce<{ arcos: Array<Slice & { largo: number; desfase: number }>; acumulado: number }>((acc, d) => {
      const largo = (d.value / total) * circunferencia;
      const arco = { ...d, largo, desfase: acc.acumulado };
      return { arcos: [...acc.arcos, arco], acumulado: acc.acumulado + largo };
    }, { arcos: [], acumulado: 0 })
    .arcos;

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <div className="relative h-44 w-44 shrink-0">
        <svg viewBox="0 0 200 200" className="h-full w-full -rotate-90" role="img" aria-label={centro}>
          <circle cx="100" cy="100" r={radio} fill="none" stroke={GRIS} strokeWidth={grosor} />
          {arcos.map((a) => (
            <circle
              key={a.label}
              cx="100"
              cy="100"
              r={radio}
              fill="none"
              stroke={a.color}
              strokeWidth={grosor}
              strokeDasharray={`${a.largo} ${circunferencia - a.largo}`}
              strokeDashoffset={-a.desfase}
            />
          ))}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-2xl font-extrabold text-slate-900">{centro}</span>
          {subcentro && <span className="text-xs text-slate-500">{subcentro}</span>}
        </div>
      </div>

      <ul className="w-full space-y-1.5 text-sm">
        {data.map((d) => (
          <li key={d.label} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-slate-700">
              <span className="h-3 w-3 shrink-0 rounded-sm" style={{ backgroundColor: d.color }} />
              <span className="truncate">{d.label}</span>
            </span>
            <span className="whitespace-nowrap font-semibold text-slate-900">
              {formatoValor(d.value)}
              {total > 0 && (
                <span className="ml-1 font-normal text-slate-400">({Math.round((d.value / total) * 100)}%)</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};

const Panel = ({
  titulo,
  descripcion,
  children,
  className = "",
}: {
  titulo: string;
  descripcion?: string;
  children: React.ReactNode;
  className?: string;
}) => (
  <section className={`rounded-2xl border-2 border-slate-100 bg-white p-6 shadow-sm ${className}`}>
    <h3 className="text-base font-bold text-blue-900">{titulo}</h3>
    {descripcion && <p className="mb-4 mt-0.5 text-xs text-slate-500">{descripcion}</p>}
    {!descripcion && <div className="mb-4" />}
    {children}
  </section>
);

/* ------------------------------------------------------------------ */
/* Componente principal                                                */
/* ------------------------------------------------------------------ */
export const ProductDecisionDashboard = ({
  productos,
}: ProductDecisionDashboardProps) => {
  const primerMesDisponible = productos[0]?.ventasMensuales[0]?.mes ?? TODOS;

  const [categoria, setCategoria] = useState<string>(TODAS);
  const [productoNombre, setProductoNombre] = useState<string>(TODOS);
  const [mes, setMes] = useState<string>(primerMesDisponible);

  const categorias = useMemo(
    () => [TODAS, ...Array.from(new Set(productos.map((p) => p.categoria)))],
    [productos]
  );

  const productosDeCategoria = useMemo(
    () => (categoria === TODAS ? productos : productos.filter((p) => p.categoria === categoria)),
    [productos, categoria]
  );

  const seleccion = useMemo(() => {
    if (productoNombre !== TODOS) {
      const uno = productosDeCategoria.find((p) => p.nombre === productoNombre);
      if (uno) return [uno];
    }
    return productosDeCategoria;
  }, [productosDeCategoria, productoNombre]);

  const esProductoUnico = productoNombre !== TODOS && seleccion.length === 1;

  const alcance = esProductoUnico
    ? seleccion[0].nombre
    : categoria !== TODAS
    ? `Categoría ${categoria}`
    : "Todo el supermercado";

  const handleCategoria = (nueva: string) => {
    setCategoria(nueva);
    setProductoNombre(TODOS);
  };

  const mesesDisponibles = useMemo(() => {
    const mapa = new Map<string, string>();
    productos.forEach((p) =>
      p.ventasMensuales.forEach((m) => {
        if (!mapa.has(m.mes)) mapa.set(m.mes, m.festividad);
      })
    );
    return Array.from(mapa, ([nombre, festividad]) => ({ mes: nombre, festividad }));
  }, [productos]);

  const analisis = useMemo(() => {
    const stats = seleccion.map((p) => calcularProducto(p, mes));

    const inventarioInicial = stats.reduce((a, s) => a + s.inventarioInicial, 0);
    const unidades = stats.reduce((a, s) => a + s.unidades, 0);
    const inventarioRestante = stats.reduce((a, s) => a + s.inventarioRestante, 0);
    const meta = stats.reduce((a, s) => a + s.meta, 0);
    const metaSiguienteMes = stats.reduce((a, s) => a + s.metaSiguienteMes, 0);
    const pedidoRealizadoTotal = stats.reduce((a, s) => a + s.pedidoRealizadoMes, 0);
    const pedidoSugeridoTotal = stats.reduce((a, s) => a + s.pedidoSugerido, 0);
    const costoPedidoTotal = stats.reduce((a, s) => a + s.pedidoSugerido * s.costoUnitario, 0);

    const costoTotal = stats.reduce((a, s) => a + s.costoTotal, 0);
    const ingresos = stats.reduce((a, s) => a + s.ingresos, 0);
    const utilidad = stats.reduce((a, s) => a + s.utilidad, 0);

    const costoPromedioUnidad =
      unidades > 0
        ? Math.round(costoTotal / unidades)
        : stats.length > 0
        ? Math.round(stats.reduce((a, s) => a + s.costoUnitario, 0) / stats.length)
        : 0;

    const precioPromedioUnidad =
      unidades > 0
        ? Math.round(ingresos / unidades)
        : stats.length > 0
        ? Math.round(stats.reduce((a, s) => a + s.precioVenta, 0) / stats.length)
        : 0;

    const promedioMensual = stats.reduce((a, s) => a + s.promedioMensual, 0);
    const cumplimientoPct = meta > 0 ? Math.round((unidades / meta) * 100) : 0;

    const baseCobertura = metaSiguienteMes > 0 ? metaSiguienteMes : promedioMensual;
    const coberturaMeses =
      baseCobertura > 0 ? Number((inventarioRestante / baseCobertura).toFixed(1)) : 0;

    const estado = estadoDeCompra(cumplimientoPct, coberturaMeses);
    const nombreSiguienteMes = stats[0]?.nombreSiguienteMes ?? "Siguiente mes";

    const porMes = mesesDisponibles.map(({ mes: nombre, festividad }) => {
      let u = 0;
      let m = 0;
      let invIni = 0;
      seleccion.forEach((p) => {
        const fila = p.ventasMensuales.find((x) => x.mes === nombre);
        if (fila) {
          u += fila.unidades;
          m += fila.meta;
          invIni += fila.inventarioInicial ?? p.stockActual;
        }
      });
      return {
        mes: nombre,
        festividad,
        unidades: u,
        meta: m,
        inventarioInicial: invIni,
        inventarioRestante: Math.max(0, invIni - u),
      };
    });

    const mejorMes = [...porMes].sort((a, b) => b.unidades - a.unidades)[0];
    const peorMes = [...porMes].sort((a, b) => a.unidades - b.unidades)[0];

    const franjas = new Map<string, number>();
    const pesoTotal = stats.reduce(
      (a, s) => a + (s.producto.ventasMensuales.reduce((x, m) => x + m.unidades, 0) || 1),
      0
    );
    stats.forEach((s) => {
      const peso = s.producto.ventasMensuales.reduce((x, m) => x + m.unidades, 0) || 1;
      s.producto.ventasPorHora.forEach((h) => {
        franjas.set(h.franja, (franjas.get(h.franja) ?? 0) + (h.porcentaje * peso) / pesoTotal);
      });
    });
    const porHora = Array.from(franjas, ([franja, porcentaje]) => ({ franja, porcentaje }));
    const horaPico = [...porHora].sort((a, b) => b.porcentaje - a.porcentaje)[0];

    const eventos = new Map<string, ProductoConPeriodo["calendarioFestividades"][number]>();
    seleccion.forEach((p) =>
      p.calendarioFestividades.forEach((f) => {
        if (!eventos.has(f.evento)) eventos.set(f.evento, f);
      })
    );

    const agruparPorCategoria = categoria === TODAS && !esProductoUnico;
    const mapaParticipacion = new Map<string, number>();
    stats.forEach((s) => {
      const clave = agruparPorCategoria ? s.producto.categoria : s.producto.nombre;
      mapaParticipacion.set(clave, (mapaParticipacion.get(clave) ?? 0) + s.ingresos);
    });
    const ordenada = Array.from(mapaParticipacion, ([label, value]) => ({ label, value })).sort(
      (a, b) => b.value - a.value
    );
    const top = ordenada.slice(0, 6);
    const resto = ordenada.slice(6).reduce((a, x) => a + x.value, 0);
    const participacion: Slice[] = [...top, ...(resto > 0 ? [{ label: "Otros", value: resto }] : [])].map(
      (x, i) => ({ ...x, color: PALETA[i % PALETA.length] })
    );

    const conteo: Slice[] = (Object.keys(ESTADO_INFO) as EstadoCompra[]).map((k) => ({
      label: ESTADO_INFO[k].texto,
      value: stats.filter((s) => s.estado === k).length,
      color: ESTADO_INFO[k].color,
    }));

    const ubicacion =
      cumplimientoPct >= 105
        ? {
            zona: "Zona caliente: entrada, vitrina o cabecera de góndola",
            nivel: "Altura de los ojos y manos",
            razon: "Alta rotación; atrae tráfico y fomenta la compra por impulso.",
          }
        : cumplimientoPct < 75
        ? {
            zona: "Zona de liquidación o cerca de la caja",
            nivel: "Junto a productos estrella (venta cruzada)",
            razon: "Baja rotación. Necesita exposición junto a artículos de alta demanda para evacuar stock.",
          }
        : {
            zona: "Pasillo principal",
            nivel: "Altura de los ojos",
            razon: "Rotación estable. Mantiene visibilidad sin ocupar zonas premium.",
          };

    const promocion =
      cumplimientoPct < 75 || coberturaMeses > 2.5
        ? {
            tipo: "Evacuación rápida de inventario",
            accion: "Crear combos con productos estrella, descuento progresivo (15% a 25%) o envío gratis.",
            festividad: "Aprovechar quincenas o fechas cercanas para rotar el remanente antes del siguiente pedido.",
          }
        : cumplimientoPct >= 110
        ? {
            tipo: "Maximizar margen",
            accion: `Sin descuentos agresivos. Ofrecer versión premium o accesorios en la franja ${horaPico?.franja ?? "pico"}.`,
            festividad: `Asegurar inventario extra antes de ${mejorMes?.festividad ?? "temporada alta"}.`,
          }
        : {
            tipo: "Promoción estacional dirigida",
            accion: `Activar pauta o exhibición especial en la franja ${horaPico?.franja ?? "pico"} (${Math.round(horaPico?.porcentaje ?? 0)}% de las ventas).`,
            festividad: `Preparar stock antes de ${mejorMes?.festividad ?? "temporada alta"} (${mejorMes?.mes ?? ""}).`,
          };

    return {
      stats,
      inventarioInicial,
      unidades,
      inventarioRestante,
      meta,
      metaSiguienteMes,
      nombreSiguienteMes,
      pedidoRealizadoTotal,
      pedidoSugeridoTotal,
      costoPedidoTotal,
      costoTotal,
      costoPromedioUnidad,
      precioPromedioUnidad,
      ingresos,
      utilidad,
      promedioMensual,
      cumplimientoPct,
      coberturaMeses,
      estado,
      porMes,
      mejorMes,
      peorMes,
      porHora,
      horaPico,
      eventos: Array.from(eventos.values()),
      participacion,
      conteo,
      ubicacion,
      promocion,
      agruparPorCategoria,
    };
  }, [seleccion, mes, mesesDisponibles, categoria, esProductoUnico]);

  const maxMes = Math.max(...analisis.porMes.map((m) => Math.max(m.unidades, m.meta)), 1);

  const cumplido = Math.min(analisis.unidades, analisis.meta);
  const faltante = Math.max(analisis.meta - analisis.unidades, 0);
  const excedente = Math.max(analisis.unidades - analisis.meta, 0);
  const sliceMeta: Slice[] = [
    { label: "Meta cumplida", value: cumplido, color: AZUL },
    ...(faltante > 0 ? [{ label: "Falta para la meta", value: faltante, color: ROJO }] : []),
    ...(excedente > 0 ? [{ label: "Sobre la meta", value: excedente, color: AMARILLO }] : []),
  ];

  const sliceMargen: Slice[] = [
    { label: "Costo total", value: analisis.costoTotal, color: ROJO },
    { label: "Utilidad bruta", value: analisis.utilidad, color: AZUL },
  ];

  const infoEstado = ESTADO_INFO[analisis.estado];
  const textoPeriodo = mes === TODOS ? "Acumulado anual" : mes;
  const costoUnidadMostrado = esProductoUnico
    ? seleccion[0].costoUnitario
    : analisis.costoPromedioUnidad;
  const precioUnidadMostrado = esProductoUnico
    ? seleccion[0].precioVenta
    : analisis.precioPromedioUnidad;
  const margenUnitarioMostrado = precioUnidadMostrado - costoUnidadMostrado;

  return (
    <div className="min-h-screen bg-slate-100 font-sans text-slate-800">
      {/* Encabezado */}
      <header className="bg-blue-700">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 px-6 py-6 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-sm font-medium text-yellow-200">Tablero de decisiones · {textoPeriodo}</p>
            <h1 className="mt-1 text-3xl font-extrabold text-white">{alcance}</h1>
            <p className="mt-1 text-sm text-red-100">
              {seleccion.length} {seleccion.length === 1 ? "producto" : "productos"} en el análisis
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Filtro id="filtro-categoria" etiqueta="Categoría" valor={categoria} onChange={handleCategoria}>
              {categorias.map((c) => (
                <option key={c} value={c}>
                  {c === TODAS ? "Todas las categorías" : c}
                </option>
              ))}
            </Filtro>

            <Filtro
              id="filtro-producto"
              etiqueta={`Producto (${productosDeCategoria.length})`}
              valor={productoNombre}
              onChange={setProductoNombre}
            >
              <option value={TODOS}>Todos los productos</option>
              {productosDeCategoria.map((p) => (
                <option key={p.nombre} value={p.nombre}>
                  {p.nombre}
                </option>
              ))}
            </Filtro>

            <Filtro id="filtro-mes" etiqueta="Periodo" valor={mes} onChange={setMes}>
              {mesesDisponibles.map((m) => (
                <option key={m.mes} value={m.mes}>
                  {m.mes} ({m.festividad})
                </option>
              ))}
              <option value={TODOS}>Acumulado anual</option>
            </Filtro>
          </div>
        </div>
        <div className="h-2 bg-yellow-300" />
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-6 py-6">
        {/* Indicadores principales */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Indicador
            titulo={`Ventas (${textoPeriodo})`}
            valor={cop.format(analisis.ingresos)}
            detalle={
              <>
                {num.format(analisis.unidades)} uds ·{" "}
                <span className="font-semibold text-slate-700">
                  Costo total: {cop.format(analisis.costoTotal)}
                </span>
              </>
            }
            acento="bg-red-600"
          />
          <Indicador
            titulo="Utilidad bruta"
            valor={cop.format(analisis.utilidad)}
            detalle={`Margen ${analisis.ingresos > 0 ? Math.round((analisis.utilidad / analisis.ingresos) * 100) : 0}% sobre ventas`}
            acento="bg-yellow-400"
          />
          <Indicador
            titulo="Cumplimiento de meta"
            valor={`${analisis.cumplimientoPct}%`}
            detalle={`Meta: ${num.format(analisis.meta)} uds`}
            acento="bg-blue-700"
            colorValor={
              analisis.cumplimientoPct >= 100
                ? "text-blue-700"
                : analisis.cumplimientoPct >= 75
                ? "text-yellow-600"
                : "text-red-600"
            }
          />
          <Indicador
            titulo="Inventario restante"
            valor={`${num.format(analisis.inventarioRestante)} uds`}
            detalle={`Inició con ${num.format(analisis.inventarioInicial)} uds · Cubre ${analisis.coberturaMeses} meses`}
            acento="bg-slate-800"
          />
        </div>

        {/* Gráficos circulares */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Panel
            titulo="Meta de ventas"
            descripcion={`Unidades vendidas frente a la meta · ${textoPeriodo}`}
          >
            <Donut data={sliceMeta} centro={`${analisis.cumplimientoPct}%`} subcentro="de la meta" />
          </Panel>

          <Panel
            titulo={
              esProductoUnico
                ? "De cada venta, cuánto es utilidad"
                : analisis.agruparPorCategoria
                ? "Ventas por categoría"
                : "Ventas por producto"
            }
            descripcion={esProductoUnico ? "Costo total frente a utilidad en pesos" : "Participación en pesos vendidos"}
          >
            <Donut
              data={esProductoUnico ? sliceMargen : analisis.participacion}
              centro={esProductoUnico ? `${analisis.ingresos > 0 ? Math.round((analisis.utilidad / analisis.ingresos) * 100) : 0}%` : String(analisis.participacion.length)}
              subcentro={esProductoUnico ? "utilidad" : analisis.agruparPorCategoria ? "categorías" : "productos"}
              formatoValor={(v) => cop.format(v)}
            />
          </Panel>

          <Panel titulo="Horas de mayor venta" descripcion="Reparte pautas e impulsadores en las franjas fuertes">
            <Donut
              data={analisis.porHora.map((h, i) => ({
                label: h.franja,
                value: h.porcentaje,
                color: PALETA[i % PALETA.length],
              }))}
              centro={analisis.horaPico?.franja ?? "-"}
              subcentro="hora pico"
              formatoValor={(v) => `${v.toFixed(0)}%`}
            />
          </Panel>

          <Panel
            titulo="Decisión de compra por producto"
            descripcion="Cuántos productos conviene aumentar, mantener, reducir o detener"
          >
            <Donut
              data={analisis.conteo}
              centro={String(analisis.stats.length)}
              subcentro={analisis.stats.length === 1 ? "producto" : "productos"}
              formatoValor={(v) => `${v}`}
            />
          </Panel>
        </div>

        {/* Recomendaciones */}
        <section>
          <h2 className="mb-3 text-lg font-bold text-blue-900">
            Qué hacer con {esProductoUnico ? "este producto" : "esta selección"}
          </h2>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <div className="rounded-2xl border-2 border-slate-100 bg-white p-5 shadow-sm">
              <div className="mb-3 flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-900">Compra de inventario</span>
                <span className={`rounded-full px-3 py-1 text-xs font-bold ${infoEstado.badge}`}>
                  {infoEstado.texto}
                </span>
              </div>
              <p className="text-sm leading-relaxed text-slate-600">
                Quedan <strong>{num.format(analisis.inventarioRestante)} uds</strong> disponibles (cobertura de{" "}
                {analisis.coberturaMeses} meses).
                {analisis.estado === "AUMENTAR" &&
                  " La demanda supera la meta: pide un 25% extra sobre la proyección para evitar quiebres."}
                {analisis.estado === "MANTENER" &&
                  " Rotación saludable: repón únicamente lo necesario para cubrir la meta del siguiente mes."}
                {analisis.estado === "REDUCIR" &&
                  " Ventas por debajo de lo esperado: ajusta el pedido a la baja aprovechando el remanente."}
                {analisis.estado === "DETENER" &&
                  " Frena las compras: el inventario restante cubre con sobra la demanda proyectada."}
              </p>

              {/* Comparativa unitaria: compra vs venta */}
              <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-2.5 text-xs">
                <div>
                  <span className="block text-slate-400">
                    {esProductoUnico ? "Costo compra / ud" : "Costo prom. / ud"}
                  </span>
                  <strong className="text-sm text-red-700">{cop.format(costoUnidadMostrado)}</strong>
                </div>
                <div className="border-l border-slate-200 pl-2.5">
                  <span className="block text-slate-400">
                    {esProductoUnico ? "Precio venta / ud" : "Venta prom. / ud"}
                  </span>
                  <strong className="text-sm text-blue-800">{cop.format(precioUnidadMostrado)}</strong>
                </div>
                <div className="col-span-2 border-t border-slate-200/70 pt-1.5 text-[11px] text-slate-600">
                  Diferencia unitaria:{" "}
                  <strong className={margenUnitarioMostrado >= 0 ? "text-emerald-700" : "text-red-700"}>
                    {margenUnitarioMostrado >= 0 ? "+" : ""}
                    {cop.format(margenUnitarioMostrado)} / ud
                  </strong>
                </div>
              </div>

              {/* Comparativa de pedido: pedido en el mes actual vs sugerencia siguiente mes */}
              <div className="mt-3 border-t border-slate-100 pt-3 text-sm text-slate-500">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg border border-slate-100 bg-slate-50/60 p-2">
                    <span className="block text-[11px] text-slate-400">Pedido en {textoPeriodo}</span>
                    <strong className="text-base text-slate-800">
                      {num.format(analisis.pedidoRealizadoTotal)} uds
                    </strong>
                  </div>
                  <div className="rounded-lg border border-blue-100 bg-blue-50/50 p-2">
                    <span className="block text-[11px] text-blue-600">
                      Sugerido {analisis.nombreSiguienteMes}
                    </span>
                    <strong className="text-base text-blue-800">
                      {num.format(analisis.pedidoSugeridoTotal)} uds
                    </strong>
                  </div>
                </div>
                <p className="mt-1.5 text-xs text-slate-400">
                  Meta {analisis.nombreSiguienteMes}: {num.format(analisis.metaSiguienteMes)} uds − Restante:{" "}
                  {num.format(analisis.inventarioRestante)} uds
                </p>
                {analisis.pedidoSugeridoTotal > 0 && (
                  <p className="mt-1 text-xs font-medium text-slate-600">
                    Costo estimado pedido siguiente:{" "}
                    <strong className="text-slate-900">{cop.format(analisis.costoPedidoTotal)}</strong>
                  </p>
                )}
              </div>
            </div>

            <div className="rounded-2xl border-2 border-slate-100 bg-white p-5 shadow-sm">
              <span className="text-sm font-bold text-slate-900">Ubicación en tienda</span>
              <h3 className="mt-3 text-base font-bold text-blue-800">{analisis.ubicacion.zona}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{analisis.ubicacion.razon}</p>
              <p className="mt-4 border-t border-slate-100 pt-3 text-sm text-slate-500">
                Nivel recomendado: <strong className="text-slate-800">{analisis.ubicacion.nivel}</strong>
              </p>
            </div>

            <div className="rounded-2xl border-2 border-slate-100 bg-white p-5 shadow-sm">
              <span className="text-sm font-bold text-slate-900">Promoción y fechas especiales</span>
              <h3 className="mt-3 text-base font-bold text-red-700">{analisis.promocion.tipo}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{analisis.promocion.accion}</p>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{analisis.promocion.festividad}</p>
              <p className="mt-4 border-t border-slate-100 pt-3 text-sm text-slate-500">
                Mes más bajo: <strong className="text-slate-800">{analisis.peorMes?.mes}</strong> (
                {num.format(analisis.peorMes?.unidades ?? 0)} uds), ideal para descuentos.
              </p>
            </div>
          </div>
        </section>

        {/* Ventas mensuales y calendario */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Panel
            titulo="Ventas por mes frente a la meta"
            descripcion="Haz clic en cualquier mes para inspeccionar su inventario restante y pedido sugerido."
            className="lg:col-span-2"
          >
            <div className="space-y-3">
              {analisis.porMes.map((item) => {
                const anchoVenta = Math.round((item.unidades / maxMes) * 100);
                const anchoMeta = Math.round((item.meta / maxMes) * 100);
                const cumplio = item.unidades >= item.meta;
                const activo = mes === TODOS || mes === item.mes;
                return (
                  <div
                    key={item.mes}
                    onClick={() => setMes(item.mes)}
                    className={`cursor-pointer rounded-lg p-1.5 transition hover:bg-slate-50 text-xs ${
                      activo ? "ring-1 ring-blue-200 bg-blue-50/30" : "opacity-50"
                    }`}
                  >
                    <div className="mb-1 flex flex-wrap justify-between gap-2">
                      <span className="font-semibold text-slate-700">
                        {item.mes} <span className="font-normal text-slate-400">· {item.festividad}</span>
                      </span>
                      <div className="flex items-center gap-3">
                        <span className="text-slate-500">
                          Restante: <strong className="text-slate-700">{num.format(item.inventarioRestante)}</strong>
                        </span>
                        <span className={`font-bold ${cumplio ? "text-blue-700" : "text-red-600"}`}>
                          {num.format(item.unidades)} / {num.format(item.meta)} uds
                        </span>
                      </div>
                    </div>
                    <div className="relative h-4 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full rounded-full ${cumplio ? "bg-blue-700" : "bg-yellow-400"}`}
                        style={{ width: `${anchoVenta}%` }}
                      />
                      <div
                        title={`Meta: ${item.meta} uds`}
                        className="absolute bottom-0 top-0 border-r-2 border-slate-900"
                        style={{ left: `${anchoMeta}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>

          <Panel titulo="Calendario de compra" descripcion="Con cuántas semanas pedir antes de cada fecha">
            <ul className="divide-y divide-slate-100 text-xs">
              {analisis.eventos.map((f) => (
                <li key={f.evento} className="py-2.5">
                  <div className="flex justify-between font-semibold text-slate-800">
                    <span>
                      {f.evento} ({f.mes})
                    </span>
                    <span className="text-red-600">Pedir {f.anticipacionSemanas} sem. antes</span>
                  </div>
                  <p className="mt-0.5 text-slate-500">{f.enfoque}</p>
                </li>
              ))}
            </ul>
          </Panel>
        </div>

        {/* Tabla por producto (solo cuando hay más de uno) */}
        {analisis.stats.length > 1 && (
          <Panel
            titulo={`Detalle por producto · ${textoPeriodo}`}
            descripcion="Haz clic en una fila para ver solo ese producto"
          >
            <div className="max-h-96 overflow-auto rounded-xl border border-slate-100">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-blue-900 text-white">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Producto</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Compra / Venta</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Vendidas</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Restante</th>
                    <th className="px-4 py-2.5 text-right font-semibold">
                      Pedido {textoPeriodo} / Sig. ({analisis.nombreSiguienteMes})
                    </th>
                    <th className="px-4 py-2.5 font-semibold">Decisión</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[...analisis.stats]
                    .sort((a, b) => b.ingresos - a.ingresos)
                    .map((s) => (
                      <tr
                        key={s.producto.nombre}
                        onClick={() => setProductoNombre(s.producto.nombre)}
                        className="cursor-pointer hover:bg-yellow-50"
                      >
                        <td className="px-4 py-2">
                          <div className="font-medium text-slate-900">{s.producto.nombre}</div>
                          <div className="text-xs text-slate-400">{s.producto.categoria}</div>
                        </td>
                        <td className="px-4 py-2 text-right whitespace-nowrap">
                          <span className="font-medium text-red-700">{cop.format(s.costoUnitario)}</span>
                          <span className="mx-1 text-slate-400">/</span>
                          <span className="font-semibold text-blue-800">{cop.format(s.precioVenta)}</span>
                        </td>
                        <td className="px-4 py-2 text-right font-medium">
                          <div>{num.format(s.unidades)} uds</div>
                          <div className="text-[11px] text-slate-400">
                            {cop.format(s.ingresos)} vs {cop.format(s.costoTotal)}
                          </div>
                        </td>
                        <td className="px-4 py-2 text-right font-bold text-slate-800">
                          {num.format(s.inventarioRestante)}
                        </td>
                        <td className="px-4 py-2 text-right whitespace-nowrap">
                          <span className="text-slate-700">{num.format(s.pedidoRealizadoMes)}</span>
                          <span className="mx-1 text-slate-400">→</span>
                          <strong className="text-blue-800">{num.format(s.pedidoSugerido)} uds</strong>
                        </td>
                        <td className="px-4 py-2">
                          <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${ESTADO_INFO[s.estado].badge}`}>
                            {ESTADO_INFO[s.estado].texto}
                          </span>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
      </main>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Piezas pequeñas                                                     */
/* ------------------------------------------------------------------ */
const Filtro = ({
  id,
  etiqueta,
  valor,
  onChange,
  children,
}: {
  id: string;
  etiqueta: string;
  valor: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
}) => (
  <div className="flex flex-col">
    <label htmlFor={id} className="mb-1 text-xs font-semibold text-yellow-100">
      {etiqueta}
    </label>
    <select
      id={id}
      value={valor}
      onChange={(e) => onChange(e.target.value)}
      className="rounded-lg border-2 border-white bg-white px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-4 focus:ring-yellow-300"
    >
      {children}
    </select>
  </div>
);

const Indicador = ({
  titulo,
  valor,
  detalle,
  acento,
  colorValor = "text-slate-900",
}: {
  titulo: string;
  valor: string;
  detalle: React.ReactNode;
  acento: string;
  colorValor?: string;
}) => (
  <div className="flex overflow-hidden rounded-2xl border-2 border-slate-100 bg-white shadow-sm">
    <div className={`w-2 ${acento}`} />
    <div className="p-5">
      <p className="text-sm font-medium text-slate-500">{titulo}</p>
      <p className={`mt-1 text-2xl font-extrabold ${colorValor}`}>{valor}</p>
      <p className="mt-1 text-xs text-slate-500">{detalle}</p>
    </div>
  </div>
);