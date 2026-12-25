import type { VenueKind } from './venueData.ts'
import { website, type PublicVenue, type VenueDetails } from './venueFacts.ts'

// Generic Australian directory pages only. Never interpolate the visitor's search,
// a venue address or coordinates into these links or treat them as branch pages.
const directories: [names: string[], kinds: VenueKind[], href: string][] = [
  [['7-eleven', '7 eleven'], ['fuel', 'convenience'], 'https://www.7eleven.com.au/store-locator.html'],
  [['shell'], ['fuel', 'convenience'], 'https://www.shell.com.au/fuel-finder.html'],
  [
    ['bp', 'bp shop'],
    ['fuel', 'convenience'],
    'https://www.bp.com/en-AU/products-and-services/find-a-station',
  ],
  [['ampol', 'ampol foodary'], ['fuel', 'convenience'], 'https://locations.ampol.com.au/en'],
  [['iga'], ['supermarket', 'convenience'], 'https://www.iga.com.au/stores/'],
  [['chemist warehouse'], ['pharmacy'], 'https://www.chemistwarehouse.com.au/store-locator'],
  [['reddy express'], ['convenience'], 'https://www.reddyexpress.com.au/stores'],
  [['subway'], ['fastfood'], 'https://www.subway.com/en-au/findastore'],
  [['bws'], ['bottle'], 'https://bws.com.au/storelocator/'],
  [
    ['bakers delight', "baker's delight"],
    ['bakery'],
    'https://www.bakersdelight.com.au/pages/store-locator',
  ],
  [['liquorland'], ['bottle'], 'https://www.liquorland.com.au/stores'],
  [["mcdonald's", 'mcdonalds'], ['fastfood'], 'https://www.mcdonalds.com/au/en-au/locations.html'],
  [['foodworks'], ['supermarket'], 'https://www.foodworks.com.au/stores'],
  [['coles', 'coles local'], ['supermarket'], 'https://www.coles.com.au/find-stores'],
  [['aldi'], ['supermarket'], 'https://www.aldi.com.au/storelocator'],
]

function label(text: string) {
  return text.trim().toLowerCase().replaceAll('’', "'").replace(/\s+/g, ' ')
}

export function storeFinder(place: PublicVenue, data?: VenueDetails): string | undefined {
  if (website(data?.website)) return
  const name = label(place.point.name)
  const brand = label(data?.brand ?? '')
  const directory = directories.find(
    ([names, kinds]) => kinds.includes(place.kind) && names.includes(brand || name),
  )
  if (!directory) return

  // OSM can carry a previous operator's brand. Even an exact brand must
  // appear in the branch name, except for Ampol's Foodary shops.
  const [names, , href] = directory
  const foodary = place.kind === 'convenience' && brand === 'ampol' && name === 'foodary'
  if (brand && !foodary && !names.some((alias) => (' ' + name + ' ').includes(' ' + alias + ' '))) return
  return website(href)
}
