import {
  openWhatsAppFallback,
  WHATSAPP_DESTINO_LABEL,
  type WhatsAppSendState,
} from './service'

type WhatsAppNoticeProps = {
  state: WhatsAppSendState
  onDismiss: () => void
}

export const WhatsAppNotice = ({ state, onDismiss }: WhatsAppNoticeProps) => {
  if (state.status === 'idle') return null

  if (state.status === 'sending') {
    return (
      <div
        role="status"
        className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-900"
      >
        Enviando imagen del ingreso #{state.lote} por WhatsApp al {WHATSAPP_DESTINO_LABEL}…
      </div>
    )
  }

  if (state.status === 'sent') {
    return (
      <div
        role="status"
        className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-900"
      >
        <span>
          ✓ Ingreso #{state.lote}:{' '}
          {state.hasImage ? 'imagen de factura y resumen enviados' : 'resumen enviado'} por
          WhatsApp al <strong>{WHATSAPP_DESTINO_LABEL}</strong>.
        </span>
        <button
          type="button"
          onClick={onDismiss}
          className="font-medium text-emerald-800 hover:underline"
        >
          Cerrar
        </button>
      </div>
    )
  }

  const isConfigMissing = state.status === 'not_configured'

  return (
    <div
      role="alert"
      className={`mt-3 rounded-lg border px-3 py-2.5 text-xs ${
        isConfigMissing
          ? 'border-amber-200 bg-amber-50 text-amber-950'
          : 'border-red-200 bg-red-50 text-red-900'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">
            Ingreso #{state.lote} guardado en Supabase, pero no se pudo enviar automáticamente por
            WhatsApp:
          </p>
          <p className="mt-0.5">{state.message}</p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="font-medium hover:underline"
        >
          Cerrar
        </button>
      </div>
      <div className="mt-2">
        <button
          type="button"
          onClick={() => void openWhatsAppFallback(state.caption, state.file)}
          className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
        >
          {state.file
            ? `Enviar manualmente a WhatsApp (${WHATSAPP_DESTINO_LABEL})`
            : `Abrir WhatsApp (${WHATSAPP_DESTINO_LABEL})`}
        </button>
      </div>
    </div>
  )
}
