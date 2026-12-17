/**
 * Uploads calculator.zip to the web importer with the user's clan session. The data stays staged
 * until an officer reviews it and presses "Aplicar" in /admin; the web posts the Discord
 * announcement built here (the webhook lives on the server, not in the app).
 *
 * Login: Discord through the browser, loopback flow (see /api/auth/app in the web). The session
 * (a 7-day token, like the web cookie) is kept in DATA_DIR/sesion.json.
 */
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import type { DiffSummary } from './diff.ts'
import { DATA_DIR, type WrittenOutput } from './extract.ts'

export const WEB_URL = (process.env.AZEDORX_URL || 'https://clanhispanos.com').replace(/\/+$/, '')
export const IMPORTER_URL = `${WEB_URL}/admin/globals/clan-settings`
const SESSION_FILE = path.join(DATA_DIR, 'sesion.json')
const LOGIN_TIMEOUT_MS = 5 * 60_000

export interface Uploaded {
  items: number
  stations: number
  recipes: number
  icons: number
  notified: boolean
}

export async function publish(
  out: WrittenOutput,
  meta: { gameDate: string; counts: { items: number; stations: number; recipes: number } },
): Promise<Uploaded> {
  const zip = fs.readFileSync(out.zipPath)
  const aviso = JSON.stringify(discordMessage(out.diff, meta))
  let token = readSession()
  for (let attempt = 0; ; attempt++) {
    token ??= await login()
    const form = new FormData()
    form.append('file', new Blob([zip], { type: 'application/zip' }), 'calculator.zip')
    form.append('aviso', aviso)
    const res = await fetch(`${WEB_URL}/api/wiki/upload`, {
      method: 'POST',
      headers: { Authorization: `JWT ${token}` },
      body: form,
      signal: AbortSignal.timeout(120_000),
    })
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
    // Expired or revoked session: log in again once.
    if (res.status === 401 && attempt === 0) {
      saveSession(null)
      token = null
      continue
    }
    if (!res.ok) throw new Error((body.error as string) ?? `${res.status} ${res.statusText}`)
    return {
      items: Number(body.items ?? 0),
      stations: Number(body.stations ?? 0),
      recipes: Number(body.recipes ?? 0),
      icons: Number(body.icons ?? 0),
      notified: body.notified === true,
    }
  }
}

function readSession(): string | null {
  try {
    return (JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')) as { token?: string }).token || null
  } catch {
    return null
  }
}

function saveSession(token: string | null) {
  if (!token) return fs.rmSync(SESSION_FILE, { force: true })
  fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.writeFileSync(SESSION_FILE, JSON.stringify({ token }))
}

/** Opens the web login in the browser and waits for the web to hand the session to 127.0.0.1. */
async function login(): Promise<string> {
  const state = randomBytes(24).toString('base64url')
  const server = http.createServer()
  const received = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('No se ha completado el inicio de sesión en 5 minutos.')), LOGIN_TIMEOUT_MS)
    server.on('request', (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const token = url.searchParams.get('token')
      if (url.pathname !== '/callback' || url.searchParams.get('state') !== state || !token) {
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' }).end(DONE_PAGE)
      clearTimeout(timer)
      resolve(token)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const url = `${WEB_URL}/api/auth/app?port=${port}&state=${state}`
  console.log('\nInicia sesión con Discord en el navegador que se va a abrir…')
  console.log(`Si no se abre, copia esta dirección en el navegador:\n  ${url}`)
  if (process.platform === 'win32') execFile('rundll32', ['url.dll,FileProtocolHandler', url])
  try {
    const token = await received
    saveSession(token)
    console.log('✔ Sesión iniciada.')
    return token
  } finally {
    server.close()
    server.closeAllConnections()
  }
}

const DONE_PAGE = `<!doctype html><meta charset="utf-8"><title>Extractor de Anvil</title>
<body style="font-family:system-ui;background:#111;color:#eee;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center"><h1>Sesión iniciada</h1><p>Ya puedes cerrar esta pestaña y volver al extractor.</p></div>`

const LABELS = { items: 'Items', stations: 'Estaciones', recipes: 'Recetas' } as const
const MAX_LIST = 15

/** Discord embed: totals per collection plus the names of what is new / changed / removed. */
function discordMessage(diff: DiffSummary, meta: { gameDate: string; counts: { items: number; stations: number; recipes: number } }) {
  const totals = (Object.keys(LABELS) as Array<keyof typeof LABELS>)
    .map((c) => {
      const n = diff.counts[c]
      return `**${LABELS[c]}**: ${meta.counts[c]} · +${n.new} nuevos · ~${n.changed} modificados · −${n.removed} eliminados`
    })
    .join('\n')

  const list = (kind: 'new' | 'changed' | 'removed') => {
    const unique = [...new Set(diff.changes.filter((c) => c.kind === kind).map((c) => c.name || c.slug))]
    if (!unique.length) return null
    const more = unique.length > MAX_LIST ? ` y ${unique.length - MAX_LIST} más` : ''
    return (unique.slice(0, MAX_LIST).join(', ') + more).slice(0, 1024)
  }
  const fields = [
    { name: 'Nuevo', value: list('new') },
    { name: 'Modificado', value: list('changed') },
    { name: 'Eliminado', value: list('removed') },
  ].filter((f): f is { name: string; value: string } => !!f.value)

  const nothing = diff.changes.length === 0
  return {
    embeds: [
      {
        title: nothing ? 'Datos del juego extraídos (sin cambios)' : 'Nuevos datos del juego extraídos',
        url: IMPORTER_URL,
        color: nothing ? 0x64748b : 0xf59e0b,
        description: `${totals}\n\nPendiente de revisión en **/admin → Clan Settings → Importar datos de la WIKI → Calcular diferencias**.`,
        fields,
        footer: { text: `Parche del ${meta.gameDate}` },
        timestamp: new Date().toISOString(),
      },
    ],
  }
}
