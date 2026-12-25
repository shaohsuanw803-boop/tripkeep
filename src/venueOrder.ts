import type { VenueKind } from './venueData.ts'

export const city = new Set<VenueKind>([
  'beach',
  'airport',
  'stadium',
  'zoo',
  'museum',
  'market',
  'university',
  'hospital',
  'mall',
  'sight',
])
export const district = new Set<VenueKind>([
  'park',
  'gallery',
  'library',
  'garden',
  'cinema',
  'supermarket',
  'fuel',
  'charging',
  'theatre',
  'gym',
  'hotel',
  'pharmacy',
  'department',
])
export function placeOrder(kind: VenueKind, signal = 0) {
  return (city.has(kind) ? 0 : district.has(kind) ? 1 : 2) - signal
}

// These named beaches are destinations in Visit Melbourne’s urban beaches
// guide. The two featured in its overview have a slightly stronger signal.
// This is an editorial tie-break, not a rating or a count of visitors.
// https://www.visitmelbourne.com/regions/melbourne/see-and-do/nature-and-wildlife/beaches-and-coastlines
const bay = new Set([
  'Port Melbourne Beach',
  'South Melbourne Beach',
  'Middle Park Beach',
  'Elwood Beach',
  'Williamstown Beach',
  'Altona Beach',
  'Beaumaris Beach',
  'Kerferd Road Beach',
])
export function guideWeight(name: string) {
  if (name === 'Brighton Beach' || name === 'St Kilda Beach') return 1.85
  return bay.has(name) ? 1.22 : 1
}
