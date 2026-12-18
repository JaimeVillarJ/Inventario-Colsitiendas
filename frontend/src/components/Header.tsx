import type { SeccionId } from '../types/Inventario'

type NavItem = {
  id: SeccionId
  label: string
  activeClass: string
  badge?: number
}

type HeaderProps = {
  activeSection: SeccionId
  onSelectSection: (section: SeccionId) => void
  onResetAll: () => Promise<void> | void
  counts: {
    registros: number
    pacas: number
    ingresosFactura: number
    importaciones: number
  }
}

export const Header = ({
  activeSection,
  onSelectSection,
  onResetAll,
  counts,
}: HeaderProps) => {
  const navItems: NavItem[] = [
    {
      id: 'caja',
      label: 'Caja registradora',
      activeClass: 'bg-sky-600 text-white border-sky-600',
      badge: counts.registros > 0 ? counts.registros : undefined,
    },
    {
      id: 'inventario',
      label: 'Inventario por paca',
      activeClass: 'bg-stone-900 text-white border-stone-900',
      badge: counts.pacas,
    },
    {
      id: 'factura',
      label: '+ Agregar factura',
      activeClass: 'bg-indigo-600 text-white border-indigo-600',
      badge: counts.ingresosFactura > 0 ? counts.ingresosFactura : undefined,
    },
    {
      id: 'importar',
      label: 'Importar ventas',
      activeClass: 'bg-emerald-600 text-white border-emerald-600',
      badge: counts.importaciones > 0 ? counts.importaciones : undefined,
    },
    {
      id: 'informe',
      label: 'Informe de ventas',
      activeClass: 'bg-stone-900 text-white border-stone-900',
    },
  ]

  return (
    <header className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Simulador de ventas · Caja registradora
          </h1>
          <p className="mt-1 text-sm text-stone-600">
            Las unidades de una paca (sin importar el sabor) comparten su inventario. Las pacas se
            venden completas: solo cuentan las pacas enteras que quedan.
          </p>
        </div>
        <button
          type="button"
          onClick={onResetAll}
          className="rounded-md border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-500"
        >
          Reiniciar todo
        </button>
      </div>

      <nav
        aria-label="Secciones del sistema"
        className="flex flex-wrap gap-2 rounded-xl border border-stone-200 bg-white p-2"
      >
        {navItems.map((item) => {
          const isActive = activeSection === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-600 ${
                isActive
                  ? item.activeClass
                  : 'border-transparent bg-transparent text-stone-700 hover:bg-stone-100'
              }`}
            >
              <span>{item.label}</span>
              {item.badge !== undefined && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-xs tabular-nums ${
                    isActive ? 'bg-white/20 text-white' : 'bg-stone-200 text-stone-700'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          )
        })}
      </nav>
    </header>
  )
}
