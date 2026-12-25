import directory from './data/melbourne-details.bin?url'
import type { DetailPack } from './venueFacts.ts'
import { createCatalogue, type CatalogueRow } from './placeCatalogue.ts'
import { venueIndex, visibleVenues } from './venueIndex.ts'
import type { Area, Venue, VenueOrigin } from './venueData.ts'
import source from './data/melbourne-places.json?raw'

// Only public data is indexed. Messages are transient. No proximity anchor,
// viewport, query or private label goes to a place provider as the user types.
type Ask =
  | { id: number; type: 'search'; term: string; origin: VenueOrigin }
  | { id: number; type: 'area'; area: Area }
let rows: Venue[] = []
let lookup: ReturnType<typeof venueIndex> | undefined
let transit: ReturnType<typeof createCatalogue> | undefined
let started = false
const pins = new Map<number, VenueOrigin>()
function identify(id: number, pin: VenueOrigin) {
  // Binary search only an exact coordinate in the latitude-ordered public file.
  // The local UI still checks the public name and refuses ambiguous results.
  let l = 0,
    h = rows.length
  while (l < h) {
    const i = Math.floor((l + h) / 2)
    if (rows[i][1] < pin.lat) l = i + 1
    else h = i
  }
  const atPin: Venue[] = []
  for (let i = l; i < rows.length && rows[i][1] === pin.lat; i++)
    if (rows[i][2] === pin.lon) atPin.push(rows[i])
  self.postMessage({ id, rows: atPin })
}
const pending = new Map<Ask['type'], Ask>()
function reply(request: Ask) {
  if (request.type === 'area') {
    self.postMessage({ id: request.id, rows: visibleVenues(rows, request.area) })
  } else {
    transit ??= createCatalogue(JSON.parse(source) as CatalogueRow[])
    const places = lookup?.(request.term, request.origin) ?? []
    self.postMessage({ id: request.id, matches: [...transit(request.term), ...places] })
  }
}
async function init(bytes?: ArrayBuffer) {
  try {
    if (bytes) {
      const body = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
      rows = (await new Response(body).json()) as Venue[]
    }
  } catch {
    rows = []
  }
  const area = pending.get('area')
  if (area) reply(area)
  pending.delete('area')
  started = true
  for (const [id, pin] of pins) identify(id, pin)
  pins.clear()
  if (rows.length) lookup = venueIndex(rows)
  transit = createCatalogue(JSON.parse(source) as CatalogueRow[])
  for (const ask of pending.values()) reply(ask)
  pending.clear()
}

// Decode the compressed directory in this worker only after opening a place.
// All lookups share one request, and idle tabs release the expanded records.
let details: Promise<DetailPack> | undefined
let idle: ReturnType<typeof setTimeout> | undefined
async function unpack(): Promise<DetailPack> {
  const res = await fetch(directory, {
    mode: 'same-origin',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(6500),
  })
  if (!res.ok || !res.body) throw new Error('directory unavailable')
  const data = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).json()
  if (data?.version !== 1 || !data.rows || typeof data.rows !== 'object')
    throw new Error('incompatible directory')
  return data
}
async function branch(id: number, key: string) {
  clearTimeout(idle)
  try {
    const { rows } = await (details ??= unpack())
    const entry = Object.hasOwn(rows, key) ? rows[key] : undefined
    self.postMessage({ id, entry })
  } catch {
    details = undefined
    self.postMessage({ id })
  } finally {
    clearTimeout(idle)
    idle = setTimeout(() => {
      details = undefined
    }, 5 * 60_000)
  }
}
self.onmessage = (
  event: MessageEvent<
    | Ask
    | { type: 'identify'; id: number; pin: VenueOrigin }
    | { type: 'detail'; id: number; key: string }
    | { type: 'data'; bytes?: ArrayBuffer }
  >,
) => {
  const message = event.data
  if (message.type === 'identify') {
    if (started) identify(message.id, message.pin)
    else pins.set(message.id, message.pin)
    return
  }
  if (message.type === 'detail') {
    void branch(message.id, message.key)
    return
  }
  if (message.type === 'data') {
    void init(message.bytes)
    return
  }
  if (!started) {
    const stale = pending.get(message.type)
    if (stale) self.postMessage({ id: stale.id })
    pending.set(message.type, message)
  } else reply(message)
}
