import data from './data/melbourne-pois.bin?url'
import type { MatchPlace } from './placeCatalogue.ts'
import type { Area, Venue, VenueOrigin } from './venueData.ts'

// Keep a single public index per tab, shared by the map and both search fields.
type Reply = { id: number; rows?: Venue[]; matches?: MatchPlace[] }
let worker: Worker | undefined,
  serial = 0
const waiting = new Map<number, (result: Reply) => void>()
function getIndex() {
  if (worker) return worker
  const current = new Worker(new URL('./placeSearch.worker.ts', import.meta.url), { type: 'module' })
  current.onerror = (e) => {
    e.preventDefault()
    current.terminate()
    if (worker === current) {
      worker = undefined
      for (const [id, done] of waiting) done({ id })
      waiting.clear()
    }
  }
  current.onmessage = (e: MessageEvent<Reply>) => {
    const { id } = e.data
    waiting.get(id)?.(e.data)
    waiting.delete(id)
  }
  // Always same-origin even in development. There is no dynamic URL input.
  void fetch(data, { mode: 'same-origin', credentials: 'omit', redirect: 'error' })
    .then(async (r) => {
      if (!r.ok) throw new Error('Local places unavailable')
      const bytes = await r.arrayBuffer()
      current.postMessage({ type: 'data', bytes }, [bytes])
    })
    .catch(() => current.postMessage({ type: 'data' }))
  worker = current
  return current
}
function ask(body: object, done: (result: Reply) => void) {
  const id = ++serial
  try {
    const index = getIndex()
    waiting.set(id, done)
    index.postMessage({ ...body, id })
  } catch {
    waiting.delete(id)
    done({ id })
  }
  return () => {
    waiting.delete(id)
  }
}
export function suggestPlaces(term: string, anchor: VenueOrigin, done: (places: MatchPlace[]) => void) {
  return ask({ type: 'search', term, origin: { lat: anchor.lat, lon: anchor.lon } }, (r) =>
    done(r.matches ?? []),
  )
}
export function venuesInArea(area: Area, done: (rows: Venue[]) => void) {
  return ask({ type: 'area', area }, (r) => done(r.rows ?? []))
}
