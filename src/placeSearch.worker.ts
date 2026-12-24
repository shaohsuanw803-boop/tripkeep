import { createCatalogue, type CatalogueRow } from './placeCatalogue.ts'
import source from './data/melbourne-places.json?raw'

// Build the index off the UI thread. Only the packaged public data and the
// current search term are used here. No requests, storage, GPS or keys.
const search = createCatalogue(JSON.parse(source) as CatalogueRow[])
self.onmessage = (event: MessageEvent<{ id: number; term: string }>) => {
  const { id, term } = event.data
  self.postMessage({ id, matches: search(term) })
}
