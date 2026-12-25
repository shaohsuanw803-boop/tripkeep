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
  if (rows.length) lookup = venueIndex(rows)
  transit = createCatalogue(JSON.parse(source) as CatalogueRow[])
  for (const ask of pending.values()) reply(ask)
  pending.clear()
}
self.onmessage = (event: MessageEvent<Ask | { type: 'data'; bytes?: ArrayBuffer }>) => {
  const message = event.data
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
