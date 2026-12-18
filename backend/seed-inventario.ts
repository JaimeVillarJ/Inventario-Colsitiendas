import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertDbConfigured, pool } from './db.js'

interface UnidadJson {
  codigo: string
  nombre: string
  precio: number
  precioEstimado?: boolean
}

interface PacaJson {
  codigo: string
  nombre: string
  precio: number
  unidadesPorPaca: number
  stockInicialPacas: number
  stockInicialUnidades?: number
  precioEstimado?: boolean
  cruceAproximado?: boolean
  nota?: string
  unidades: UnidadJson[]
}

interface InventarioJson {
  pacas: PacaJson[]
}

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const inventarioPath = path.resolve(__dirname, '../frontend/public/inventario.json')

const main = async () => {
  const configError = assertDbConfigured()
  if (configError) {
    throw new Error(configError)
  }

  const raw = await readFile(inventarioPath, 'utf-8')
  const data = JSON.parse(raw) as InventarioJson

  if (!Array.isArray(data.pacas) || data.pacas.length === 0) {
    throw new Error('public/inventario.json no contiene pacas.')
  }

  const client = await pool.connect()
  try {
    await client.query('begin')

    // 1. Tablas de catálogo base (si no existen)
    await client.query(`
      create table if not exists public.pacas (
        codigo text primary key,
        nombre text not null,
        precio numeric(12, 2) not null check (precio >= 0),
        unidades_por_paca integer not null check (unidades_por_paca > 0),
        stock_inicial_pacas integer not null default 0 check (stock_inicial_pacas >= 0),
        stock_inicial_unidades integer not null default 0 check (stock_inicial_unidades >= 0),
        precio_estimado boolean not null default false,
        cruce_aproximado boolean not null default false,
        nota text,
        orden integer not null default 0
      );
    `)

    await client.query(`
      create table if not exists public.paca_unidades (
        codigo text primary key,
        paca_codigo text not null references public.pacas(codigo) on delete cascade,
        nombre text not null,
        precio numeric(12, 2) not null check (precio >= 0),
        precio_estimado boolean not null default false,
        orden integer not null default 0
      );
    `)

    // 2. Tablas de movimientos persistentes (ingresos por factura, ventas, importaciones y aliases)
    await client.query(`
      create table if not exists public.lotes_ingreso (
        lote bigint generated always as identity primary key,
        hora text not null,
        filas integer not null default 0 check (filas >= 0),
        pacas integer not null default 0 check (pacas >= 0),
        unidades integer not null default 0 check (unidades >= 0),
        costo_total numeric(14, 2) not null default 0 check (costo_total >= 0),
        pacas_nuevas text[] not null default '{}',
        creado_en timestamptz not null default now()
      );
    `)

    await client.query(`
      create table if not exists public.ingresos_inventario (
        id bigint generated always as identity primary key,
        lote bigint not null references public.lotes_ingreso(lote) on delete cascade,
        hora text not null,
        paca_codigo text not null references public.pacas(codigo) on delete cascade,
        nombre text not null,
        cantidad_pacas integer not null default 0 check (cantidad_pacas >= 0),
        unidades_sueltas integer not null default 0 check (unidades_sueltas >= 0),
        unidades_por_paca integer not null check (unidades_por_paca > 0),
        unidades_agregadas integer not null check (unidades_agregadas > 0),
        costo_paca numeric(12, 2),
        origen text not null check (origen in ('factura', 'manual')),
        creado_en timestamptz not null default now()
      );
    `)

    await client.query(`
      create table if not exists public.lotes_importacion (
        lote bigint generated always as identity primary key,
        hora text not null,
        filas integer not null default 0 check (filas >= 0),
        omitidas integer not null default 0 check (omitidas >= 0),
        dinero numeric(14, 2) not null default 0 check (dinero >= 0),
        firma text not null,
        creado_en timestamptz not null default now()
      );
    `)

    await client.query(`
      create table if not exists public.ventas_inventario (
        id bigint generated always as identity primary key,
        hora text not null,
        tipo text not null check (tipo in ('paca', 'unidad')),
        codigo text not null,
        nombre text not null,
        cantidad integer not null check (cantidad > 0),
        precio numeric(12, 2) not null check (precio >= 0),
        paca_codigo text not null references public.pacas(codigo) on delete cascade,
        unidades_descontadas integer not null check (unidades_descontadas > 0),
        origen text not null default 'manual' check (origen in ('manual', 'importado')),
        lote bigint references public.lotes_importacion(lote) on delete cascade,
        creado_en timestamptz not null default now()
      );
    `)

    await client.query(`
      create table if not exists public.factura_aliases (
        nombre_normalizado text primary key,
        paca_codigo text not null references public.pacas(codigo) on delete cascade,
        actualizado_en timestamptz not null default now()
      );
    `)

    // 3. Índices en llaves foráneas
    await client.query(`
      create index if not exists paca_unidades_paca_codigo_idx
        on public.paca_unidades (paca_codigo);
    `)
    await client.query(`
      create index if not exists ingresos_inventario_lote_idx
        on public.ingresos_inventario (lote);
    `)
    await client.query(`
      create index if not exists ingresos_inventario_paca_codigo_idx
        on public.ingresos_inventario (paca_codigo);
    `)
    await client.query(`
      create index if not exists ventas_inventario_paca_codigo_idx
        on public.ventas_inventario (paca_codigo);
    `)
    await client.query(`
      create index if not exists ventas_inventario_lote_idx
        on public.ventas_inventario (lote);
    `)
    await client.query(`
      create index if not exists factura_aliases_paca_codigo_idx
        on public.factura_aliases (paca_codigo);
    `)

    // 4. Row Level Security en todas las tablas del esquema public
    await client.query(`alter table public.pacas enable row level security;`)
    await client.query(`alter table public.paca_unidades enable row level security;`)
    await client.query(`alter table public.lotes_ingreso enable row level security;`)
    await client.query(`alter table public.ingresos_inventario enable row level security;`)
    await client.query(`alter table public.lotes_importacion enable row level security;`)
    await client.query(`alter table public.ventas_inventario enable row level security;`)
    await client.query(`alter table public.factura_aliases enable row level security;`)

    // 5. Vista de stock actual en vivo (con security_invoker = true para respetar RLS)
    await client.query(`
      create or replace view public.vista_inventario_actual
      with (security_invoker = true) as
      select
        p.codigo,
        p.nombre,
        p.unidades_por_paca,
        (p.stock_inicial_pacas * p.unidades_por_paca + p.stock_inicial_unidades) as unidades_iniciales,
        coalesce(ing.unidades_ingresadas, 0)::bigint as unidades_ingresadas,
        coalesce(ven.unidades_vendidas, 0)::bigint as unidades_vendidas,
        (
          (p.stock_inicial_pacas * p.unidades_por_paca + p.stock_inicial_unidades)
          + coalesce(ing.unidades_ingresadas, 0)
          - coalesce(ven.unidades_vendidas, 0)
        )::bigint as stock_actual_unidades,
        floor(
          (
            (p.stock_inicial_pacas * p.unidades_por_paca + p.stock_inicial_unidades)
            + coalesce(ing.unidades_ingresadas, 0)
            - coalesce(ven.unidades_vendidas, 0)
          )::numeric / p.unidades_por_paca
        )::bigint as stock_actual_pacas
      from public.pacas p
      left join (
        select paca_codigo, sum(unidades_agregadas) as unidades_ingresadas
        from public.ingresos_inventario
        group by paca_codigo
      ) ing on ing.paca_codigo = p.codigo
      left join (
        select paca_codigo, sum(unidades_descontadas) as unidades_vendidas
        from public.ventas_inventario
        group by paca_codigo
      ) ven on ven.paca_codigo = p.codigo
      order by p.orden asc, p.codigo asc;
    `)

    // 6. Semilla idempotente del catálogo base
    let unidadesCount = 0

    for (let i = 0; i < data.pacas.length; i++) {
      const p = data.pacas[i]
      await client.query(
        `insert into public.pacas (
           codigo,
           nombre,
           precio,
           unidades_por_paca,
           stock_inicial_pacas,
           stock_inicial_unidades,
           precio_estimado,
           cruce_aproximado,
           nota,
           orden
         ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         on conflict (codigo) do update set
           nombre = excluded.nombre,
           precio = excluded.precio,
           unidades_por_paca = excluded.unidades_por_paca,
           stock_inicial_pacas = excluded.stock_inicial_pacas,
           stock_inicial_unidades = excluded.stock_inicial_unidades,
           precio_estimado = excluded.precio_estimado,
           cruce_aproximado = excluded.cruce_aproximado,
           nota = excluded.nota,
           orden = excluded.orden`,
        [
          p.codigo,
          p.nombre,
          p.precio,
          p.unidadesPorPaca,
          p.stockInicialPacas,
          p.stockInicialUnidades ?? 0,
          Boolean(p.precioEstimado),
          Boolean(p.cruceAproximado),
          p.nota ?? null,
          i + 1,
        ]
      )

      for (let j = 0; j < p.unidades.length; j++) {
        const u = p.unidades[j]
        await client.query(
          `insert into public.paca_unidades (
             codigo,
             paca_codigo,
             nombre,
             precio,
             precio_estimado,
             orden
           ) values ($1, $2, $3, $4, $5, $6)
           on conflict (codigo) do update set
             paca_codigo = excluded.paca_codigo,
             nombre = excluded.nombre,
             precio = excluded.precio,
             precio_estimado = excluded.precio_estimado,
             orden = excluded.orden`,
          [u.codigo, p.codigo, u.nombre, u.precio, Boolean(u.precioEstimado), j + 1]
        )
        unidadesCount++
      }
    }

    await client.query('commit')

    const { rows: pacasRows } = await client.query<{ count: string }>(
      'select count(*)::text as count from public.pacas'
    )
    const { rows: unidadesRows } = await client.query<{ count: string }>(
      'select count(*)::text as count from public.paca_unidades'
    )
    const { rows: tablesRows } = await client.query<{ table_name: string }>(
      `select table_name from information_schema.tables where table_schema = 'public' order by table_name`
    )

    console.log(
      `Migración completada: ${pacasRows[0].count} pacas y ${unidadesRows[0].count} unidades (procesadas: ${data.pacas.length} pacas, ${unidadesCount} unidades).`
    )
    console.log(
      'Tablas/vistas actuales en public:',
      tablesRows.map((r) => r.table_name).join(', ')
    )
  } catch (err) {
    await client.query('rollback')
    throw err
  } finally {
    client.release()
    await pool.end()
  }
}

main().catch((err) => {
  console.error('Error al migrar inventario.json:', err instanceof Error ? err.message : err)
  process.exit(1)
})
