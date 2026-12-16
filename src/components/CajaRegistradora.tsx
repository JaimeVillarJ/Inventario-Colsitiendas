import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { CatalogItem, Paca, SaleRecord } from '../types/Inventario'
import { inputClass, money, norm, num, parseQty } from '../utils/Inventario'

type CajaRegistradoraProps = {
  catalog: CatalogItem[]
  byCode: Map<string, CatalogItem>
  stock: Record<string, number>
  records: SaleRecord[]
  onAddSale: (item: CatalogItem, qty: number) => Promise<string | null> | string | null
  onRemoveRecord: (id: number) => Promise<void> | void
}

export const CajaRegistradora = ({
  catalog,
  byCode,
  stock,
  records,
  onAddSale,
  onRemoveRecord,
}: CajaRegistradoraProps) => {
  const [query, setQuery] = useState('')
  const [selectedCode, setSelectedCode] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [qtyText, setQtyText] = useState('1')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const searchRef = useRef<HTMLInputElement>(null)
  const qtyRef = useRef<HTMLInputElement>(null)

  // Resultados de la búsqueda: por código o por nombre (todas las palabras deben aparecer)
  const results = useMemo(() => {
    const q = query.trim()
    const tokens = norm(q).split(/\s+/).filter(Boolean)
    const list =
      tokens.length === 0 ? catalog : catalog.filter((c) => tokens.every((t) => c.texto.includes(t)))
    return [...list].sort((a, b) => Number(b.codigo === q) - Number(a.codigo === q))
  }, [catalog, query])

  const selected = selectedCode ? byCode.get(selectedCode) : undefined
  const qty = parseQty(qtyText)
  const previewTotal = selected && !Number.isNaN(qty) ? qty * selected.precio : 0

  useEffect(() => {
    if (open) document.getElementById(`opt-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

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

  const addRecord = async () => {
    if (saving) return
    if (!selected) return setError('Busca y selecciona un producto por código o por nombre.')
    if (Number.isNaN(qty) || qty < 1) {
      return setError('La cantidad debe ser un número entero mayor a 0.')
    }

    setSaving(true)
    try {
      const err = await onAddSale(selected, qty)
      if (err) {
        setError(err)
        return
      }

      setQuery('')
      setSelectedCode(null)
      setQtyText('1')
      setError('')
      searchRef.current?.focus()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <section
        aria-label="Caja registradora"
        className="rounded-xl border border-t-4 border-stone-200 border-t-sky-500 bg-white p-5 lg:col-span-2"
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
              onKeyDown={(e) => {
                if (e.key === 'Enter') void addRecord()
              }}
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
          disabled={saving}
          onClick={() => void addRecord()}
          className="mt-3 w-full rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? 'Guardando…' : 'Agregar registro'}
        </button>
      </section>

      <section
        aria-label="Registros de venta"
        className="rounded-xl border border-stone-200 bg-white p-5 lg:col-span-3"
      >
        <h2 className="text-lg font-semibold">Registros</h2>
        {records.length === 0 ? (
          <p className="mt-2 text-sm text-stone-500">Aún no hay ventas registradas.</p>
        ) : (
          <ul className="mt-3 max-h-120 space-y-3 overflow-y-auto pr-1">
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
                    onClick={() => onRemoveRecord(r.id)}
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
  )
}
