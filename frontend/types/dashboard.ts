export interface VentaMensual {
  mes: string;
  unidades: number;
  meta: number;
  festividad: string;
}

export interface VentaPorHora {
  franja: string;
  porcentaje: number;
}

export interface FestividadComercial {
  mes: string;
  evento: string;
  anticipacionSemanas: number;
  enfoque: string;
}

export interface ProductoData {
  id?: string;
  nombre: string;
  categoria: string;
  stockActual: number;
  costoUnitario: number;
  precioVenta: number;
  metaMensualUnidades: number;
  ventasMensuales: VentaMensual[];
  ventasPorHora: VentaPorHora[];
  calendarioFestividades: FestividadComercial[];
}

export type EstadoCompra = "MANTENER" | "AUMENTAR COMPRA" | "REDUCIR COMPRA" | "DETENER COMPRA";

export interface DecisionCompra {
  estado: EstadoCompra;
  color: string;
  badge: string;
  titulo: string;
  detalle: string;
  cantidadSugerida: number;
}

export interface DecisionUbicacion {
  zona: string;
  nivel: string;
  razon: string;
}

export interface DecisionPromocion {
  tipo: string;
  accion: string;
  festividadClave: string;
}
