type Req = {
  method?: string
  body?: {
    base64?: string
    mimeType?: string
    apiKey?: string
    pacas?: Array<{ codigo: string; nombre: string; unidadesPorPaca: number }>
  } | string
}

type Res = {
  status: (code: number) => { json: (data: unknown) => void }
}

const GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
]

export default async function handler(req: Req, res: Res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido. Usa POST.' })
  }

  let body: {
    base64?: string
    mimeType?: string
    apiKey?: string
    pacas?: Array<{ codigo: string; nombre: string; unidadesPorPaca: number }>
  }
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body ?? {})
  } catch {
    return res.status(400).json({ error: 'El cuerpo de la petición no es JSON válido.' })
  }

  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env
  const apiKey = body.apiKey?.trim() || env?.GEMINI_API_KEY?.trim() || env?.API_KEY?.trim()
  if (!apiKey) {
    return res.status(400).json({
      error:
        'Falta configurar la API Key de Gemini (ingrésala arriba en «Configurar API Key» o define API_KEY en .env / Vercel).',
    })
  }

  const base64 = body.base64?.trim()
  const mimeType = body.mimeType?.trim() || 'image/jpeg'
  const pacas = Array.isArray(body.pacas) ? body.pacas : []

  if (!base64) {
    return res.status(400).json({ error: 'No se recibió ninguna imagen.' })
  }

  const catalogList = pacas
    .map((p) => `- ${p.codigo} | ${p.nombre} (${p.unidadesPorPaca} und/paca)`)
    .join('\n')

  const prompt = `Eres un asistente que extrae entradas de inventario de una foto de factura, tirilla de pedido o nota escrita a mano de un proveedor en Colombia.

INSTRUCCIONES IMPORTANTES:
1. Si la tirilla tiene una sección superior llamada "CONSOLIDADO DE PEDIDO" (hasta "FIN CONSOLIDADO DE PEDIDO"), IGNÓRALA por completo para no duplicar productos. Lee únicamente el detalle de ítems que viene debajo.
2. En el detalle, cada ítem suele venir en 2 líneas:
   - Línea 1: cantidad (ej. "CANT. 4" o "C:4 U:0") y el nombre del producto (ej. "QUATRO X12 CJ*1*1500ml").
   - Línea 2 (a veces en fondo negro con letras blancas): cantidad X $precioUnitario T $total (ej. "4 X $64000 T $256.000").
   Si es una nota a mano, interpreta "Cant. N" como la cantidad de pacas.
3. Ignora rayones, chulitos en esfero, arrugas o dedos.
4. En Colombia el punto es separador de miles ($179.200 = 179200). Devuelve precios y cantidades como números enteros sin signos ni puntos.
5. Si al pie aparece un resumen de cajas (ej. "Cajas - 19 Unidades - 0"), colócalo en "totalCajasFactura".
6. Catálogo actual del negocio:
${catalogList}
   Asigna "pacaCodigoSugerido" SOLO si el producto corresponde realmente al mismo producto, marca y presentación del catálogo. Si NO está, devuelve null (no fuerces coincidencias).

Responde ÚNICAMENTE con un JSON válido con esta forma exacta:
{
  "totalCajasFactura": number | null,
  "totalFactura": number | null,
  "items": [
    {
      "nombreFactura": "string",
      "cantidadPacas": number,
      "unidadesSueltas": number,
      "costoPaca": number | null,
      "unidadesPorPacaEstimado": number | null,
      "pacaCodigoSugerido": "string | null"
    }
  ]
}`

  const payload = JSON.stringify({
    contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType, data: base64 } }] }],
    generationConfig: { responseMimeType: 'application/json' },
  })

  let lastError = 'No se pudo consultar Gemini.'

  for (const model of GEMINI_MODELS) {
    let response: Response
    try {
      response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: payload,
        }
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error de red'
      return res.status(502).json({
        error: `No se pudo conectar con Gemini desde el servidor (${msg}). Si estás en una red con proxy/firewall local, pruébalo desde el despliegue en Vercel o usa «Pegar texto (Google Lens)».`,
      })
    }

    const data = (await response.json().catch(() => ({}))) as {
      error?: { message?: string }
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>
    }

    if (!response.ok) {
      lastError = data.error?.message || `Error HTTP ${response.status} al consultar Gemini.`
      if (
        response.status === 404 ||
        /no longer available|not found|not supported/i.test(lastError)
      ) {
        continue
      }
      return res.status(502).json({ error: lastError })
    }

    const parts = data.candidates?.[0]?.content?.parts ?? []
    const rawText = parts
      .filter((p) => !p.thought)
      .map((p) => p.text ?? '')
      .join('')
    const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()

    if (!cleaned) {
      return res.status(502).json({ error: 'La IA no devolvió datos legibles de la factura.' })
    }

    try {
      return res.status(200).json(JSON.parse(cleaned))
    } catch {
      return res.status(502).json({ error: 'La respuesta de Gemini no tuvo formato JSON válido.' })
    }
  }

  return res.status(502).json({ error: lastError })
}