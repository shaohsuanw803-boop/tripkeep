import {
  Coffee,
  Fuel,
  Plane,
  Zap,
  Waves,
  Utensils,
  Wine,
  ShoppingCart,
  ShoppingBag,
  HeartPulse,
  Building2,
  SquareParking,
  Trees,
  Dumbbell,
  BookOpen,
  GraduationCap,
  Landmark,
  BedDouble,
} from 'lucide-react'
import { categories, type VenueKind } from './venueData.ts'
import { tr } from './language.ts'
export const symbols = {
  coast: Waves,
  fuel: Fuel,
  ev: Zap,
  cafe: Coffee,
  dining: Utensils,
  bar: Wine,
  groceries: ShoppingCart,
  shop: ShoppingBag,
  health: HeartPulse,
  office: Building2,
  parking: SquareParking,
  nature: Trees,
  sport: Dumbbell,
  library: BookOpen,
  school: GraduationCap,
  sight: Landmark,
  hotel: BedDouble,
  airport: Plane,
}
export function venueLabel(k: VenueKind) {
  const [en, zh] = categories[k]
  return tr(en, zh)
}
export function venueIcon(k: VenueKind) {
  return symbols[categories[k][2]]
}

// Marker fill and label ink. White outlines preserve contrast on the map.
export const colors = {
  coast: ['#288baa', '#156078'],
  fuel: ['#47769d', '#355572'],
  ev: ['#287c6a', '#146454'],
  cafe: ['#b76b32', '#84481d'],
  dining: ['#c97538', '#89471e'],
  bar: ['#af586c', '#82394d'],
  groceries: ['#447ca5', '#315c80'],
  shop: ['#537ab1', '#375b89'],
  health: ['#c46163', '#994246'],
  office: ['#697e87', '#455d65'],
  parking: ['#627d9b', '#425e79'],
  nature: ['#48915c', '#29633d'],
  sport: ['#378d79', '#1e6759'],
  library: ['#856eb2', '#644d90'],
  school: ['#7964a4', '#5e4884'],
  sight: ['#8366b2', '#64478e'],
  hotel: ['#a35b95', '#783b6d'],
  airport: ['#487c99', '#305e77'],
} as const
