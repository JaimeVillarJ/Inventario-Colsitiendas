import {
  formatColombiaPhone,
  WHATSAPP_DESTINO_LABEL,
  type WhatsAppConnectionStatus,
  type WhatsAppSendState,
} from './service'

type WhatsAppConnectionBarProps = {
  connection: WhatsAppConnectionStatus | null
  connectingAction: boolean
  connectionError: string
  onConnect: () => void
  onDisconnect: () => void
  onRefresh: () => void
}

export const WhatsAppConnectionBar = ({
  connection,
  connectingAction,
  connectionError,
  onConnect,
  onDisconnect,
  onRefresh,
}: WhatsAppConnectionBarProps) => {
  const fromLabel = formatColombiaPhone(connection?.connectedPhone ?? connection?.from)
  const toLabel = formatColombiaPhone(connection?.to)

  return (
    <div className="mt-4 rounded-lg border border-stone-200 bg-stone-50 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-medium ${
              connection?.connected
                ? 'bg-emerald-100 text-emerald-800'
                : connection?.status === 'qr' || connection?.status === 'connecting'
                  ? 'bg-amber-100 text-amber-900'
                  : 'bg-stone-200 text-stone-700'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                connection?.connected
                  ? 'bg-emerald-600'
                  : connection?.status === 'qr' || connection?.status === 'connecting'
                    ? 'bg-amber-500'
                    : 'bg-stone-500'
              }`}
            />
            {connection?.connected
              ? 'WhatsApp conectado'
              : connection?.status === 'qr'
                ? 'Esperando escaneo de QR'
                : connection?.status === 'connecting'
                  ? 'Conectando WhatsApp…'
                  : 'WhatsApp sin vincular'}
          </span>

          <span className="text-stone-600">
            Envío directo: <strong>{fromLabel}</strong> → <strong>{toLabel}</strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!connection?.connected && (
            <button
              type="button"
              disabled={connectingAction || connection?.status === 'connecting'}
              onClick={onConnect}
              className="rounded-md bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {connectingAction || connection?.status === 'connecting'
                ? 'Generando QR…'
                : connection?.status === 'qr'
                  ? 'Actualizar QR'
                  : `Vincular WhatsApp (${WHATSAPP_DESTINO_LABEL})`}
            </button>
          )}

          {connection?.connected && connection.provider === 'baileys' && (
            <button
              type="button"
              disabled={connectingAction}
              onClick={onDisconnect}
              className="rounded-md border border-stone-300 bg-white px-2.5 py-1 font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
            >
              Desvincular
            </button>
          )}

          <button
            type="button"
            onClick={onRefresh}
            className="text-stone-600 hover:text-stone-900 hover:underline"
          >
            Verificar estado
          </button>
        </div>
      </div>

      {connection?.status === 'qr' && connection.qrDataUrl && (
        <div className="mt-3 flex flex-wrap items-center gap-4 rounded-lg border border-emerald-200 bg-white p-3">
          <img
            src={connection.qrDataUrl}
            alt="Código QR para vincular WhatsApp"
            className="h-48 w-48 rounded border border-stone-200 bg-white p-1"
          />
          <div className="max-w-md space-y-1.5 text-stone-700">
            <p className="font-semibold text-stone-900">
              Vincula tu WhatsApp ({WHATSAPP_DESTINO_LABEL}) una sola vez:
            </p>
            <ol className="list-decimal space-y-1 pl-4">
              <li>
                Abre WhatsApp en el celular del <strong>{WHATSAPP_DESTINO_LABEL}</strong>.
              </li>
              <li>
                Entra a <strong>Dispositivos vinculados → Vincular un dispositivo</strong>.
              </li>
              <li>Escanea este código QR.</li>
            </ol>
            <p className="text-[11px] text-stone-500">
              Una vez conectado, al presionar <strong>Enviar por WhatsApp</strong> se enviará la
              foto de la factura y el reporte al instante, sin copiar ni pegar.
            </p>
          </div>
        </div>
      )}

      {(connectionError || connection?.lastError) && (
        <p role="alert" className="mt-2 rounded bg-red-50 px-2.5 py-1.5 text-red-800">
          {connectionError || connection?.lastError}
        </p>
      )}
    </div>
  )
}

type WhatsAppNoticeProps = {
  state: WhatsAppSendState
  connected: boolean
  onSendNow: () => void
  onConnect: () => void
  onDismiss: () => void
}

export const WhatsAppNotice = ({
  state,
  connected,
  onSendNow,
  onConnect,
  onDismiss,
}: WhatsAppNoticeProps) => {
  if (state.status === 'idle') return null

  if (state.status === 'ready') {
    return (
      <div
        role="status"
        className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-950"
      >
        <div>
          <p className="font-semibold">
            ✓ Ingreso #{state.lote} guardado en Supabase.
          </p>
          <p className="mt-0.5 text-emerald-900">
            Presiona el botón para enviar directamente{' '}
            {state.file ? 'la foto de la factura y el reporte' : 'el reporte del ingreso'} por
            WhatsApp al <strong>{WHATSAPP_DESTINO_LABEL}</strong>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onSendNow}
            className="rounded-md bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            Enviar por WhatsApp ({WHATSAPP_DESTINO_LABEL})
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="font-medium text-emerald-800 hover:underline"
          >
            Cerrar
          </button>
        </div>
      </div>
    )
  }

  if (state.status === 'sending') {
    return (
      <div
        role="status"
        className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-900"
      >
        Enviando {state.file ? 'factura y reporte' : 'reporte'} del ingreso #{state.lote} por
        WhatsApp al {WHATSAPP_DESTINO_LABEL}…
      </div>
    )
  }

  if (state.status === 'sent') {
    const fromLabel = formatColombiaPhone(state.from)
    const toLabel = formatColombiaPhone(state.to)
    return (
      <div
        role="status"
        className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-900"
      >
        <span>
          ✓ Ingreso #{state.lote}:{' '}
          {state.hasImage ? 'foto de factura y reporte enviados' : 'reporte enviado'} por WhatsApp
          de <strong>{fromLabel}</strong> a <strong>{toLabel}</strong>.
        </span>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onSendNow}
            className="font-medium text-emerald-800 hover:underline"
          >
            Reenviar
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="font-medium text-emerald-800 hover:underline"
          >
            Cerrar
          </button>
        </div>
      </div>
    )
  }

  const needsConnect = state.status === 'not_connected'

  return (
    <div
      role="alert"
      className={`mt-3 rounded-lg border px-3 py-2.5 text-xs ${
        needsConnect
          ? 'border-amber-200 bg-amber-50 text-amber-950'
          : 'border-red-200 bg-red-50 text-red-900'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">
            No se pudo enviar el ingreso #{state.lote} por WhatsApp:
          </p>
          <p className="mt-0.5">{state.message}</p>
        </div>
        <button type="button" onClick={onDismiss} className="font-medium hover:underline">
          Cerrar
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {!connected && (
          <button
            type="button"
            onClick={onConnect}
            className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
          >
            Vincular WhatsApp (QR)
          </button>
        )}
        <button
          type="button"
          onClick={onSendNow}
          className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
        >
          Reintentar envío por WhatsApp
        </button>
      </div>
    </div>
  )
}
