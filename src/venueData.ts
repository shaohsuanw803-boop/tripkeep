import { guideTerms } from './guideLookup.ts'
// Each group has a short English and Chinese label, a map symbol and search aliases.
export const categories = {
  beach: ['Beach', '海滩', 'coast', 'beaches,sandy beach,beach near me,海边,沙滩,海岸'],
  fuel: [
    'Petrol station',
    '加油站',
    'fuel',
    'gas,gas station,gas stations,fuel,petrol,petrol stations,service station,servo,servos,gasoline,diesel,fuel station,加油,油站',
  ],
  charging: [
    'EV charger',
    '充电站',
    'ev',
    'ev,charging stations,ev charging,charging,ev chargers,charging station,充电桩',
  ],
  cafe: [
    'Café',
    '咖啡馆',
    'cafe',
    'coffee,cafes,coffee shop,coffee shops,coffee house,brunch,咖啡,咖啡店',
  ],
  restaurant: ['Restaurant', '餐厅', 'dining', 'restaurants,dining,eat,eatery,餐馆,饭店,美食'],
  fastfood: ['Fast food', '快餐', 'dining', 'takeaway,takeaway food,fastfood'],
  bar: ['Bar & pub', '酒吧', 'bar', 'pub,pubs,bars,bar'],
  bakery: ['Bakery', '面包店', 'cafe', 'bakeries,bread,pastry,面包'],
  dessert: ['Dessert', '甜品', 'cafe', 'ice cream,gelato,desserts,冰淇淋'],
  food: ['Food court', '美食广场', 'dining', 'food courts'],
  supermarket: ['Supermarket', '超市', 'groceries', 'supermarkets,grocery store'],
  convenience: ['Convenience store', '便利店', 'shop', 'convenience stores,convenience'],
  mall: ['Shopping centre', '购物中心', 'shop', 'mall,malls,shopping mall,shopping center,商场'],
  department: ['Department store', '百货商店', 'shop', 'department stores,百货'],
  market: ['Market', '市场', 'groceries', 'markets,farmers market,菜市场'],
  shop: ['Shop', '商店', 'shop', 'shops,retail,stores,store,店铺'],
  grocery: ['Grocer', '食品店', 'groceries', 'greengrocer,butcher'],
  books: ['Bookshop', '书店', 'shop', 'bookstore,book store,book shop,books'],
  bottle: ['Bottle shop', '酒类商店', 'shop', 'liquor,liquor store,bottleshop,alcohol'],
  hair: ['Hair salon', '理发店', 'shop', 'barber,hairdresser,haircut,hair'],
  fashion: ['Clothing', '服装店', 'shop', 'clothes,clothing store,shoes,fashion'],
  bike: ['Bike shop', '自行车店', 'shop', 'bicycle shop'],
  electronics: ['Electronics', '电子产品', 'shop', 'electronics store'],
  pharmacy: ['Pharmacy', '药房', 'health', 'chemist,chemists,pharmacies,drugstore,药店'],
  hospital: ['Hospital', '医院', 'health', 'hospitals'],
  clinic: ['Clinic', '诊所', 'health', 'doctor,gp,medical centre,doctors'],
  dentist: ['Dentist', '牙医', 'health', 'dental,dentists'],
  vet: ['Veterinarian', '兽医', 'health', 'vet,vets,宠物医院'],
  office: ['Office', '办公楼', 'office', 'offices'],
  bank: ['Bank', '银行', 'office', 'banks'],
  post: ['Post office', '邮局', 'office', 'post offices'],
  parking: ['Car park', '停车场', 'parking', 'parking,carpark,parking lot,car parks,停车'],
  park: ['Park', '公园', 'nature', 'parks'],
  garden: ['Garden', '花园', 'nature', 'gardens,botanic garden'],
  stadium: ['Stadium', '体育场', 'sport', 'arena,stadiums'],
  sport: ['Sports centre', '运动中心', 'sport', 'sports,sports center'],
  gym: ['Gym', '健身房', 'sport', 'fitness,gyms,fitness centre'],
  play: ['Playground', '游乐场', 'nature', 'playgrounds'],
  pool: ['Swimming pool', '游泳池', 'sport', 'pool,pools,swimming'],
  golf: ['Golf course', '高尔夫球场', 'sport', 'golf'],
  library: ['Library', '图书馆', 'library', 'libraries'],
  school: ['School', '学校', 'school', 'schools,college'],
  university: ['University', '大学', 'school', 'universities,uni,campus'],
  worship: ['Place of worship', '宗教场所', 'sight', 'church,temple,mosque'],
  community: ['Community centre', '社区中心', 'office', 'community center'],
  theatre: ['Theatre', '剧院', 'sight', 'theater'],
  cinema: ['Cinema', '电影院', 'sight', 'movies,cinemas,movie theater'],
  museum: ['Museum', '博物馆', 'sight', 'museums'],
  gallery: ['Gallery', '美术馆', 'sight', 'art gallery,galleries'],
  sight: ['Attraction', '景点', 'sight', 'attractions,landmark,landmarks,tourism'],
  zoo: ['Zoo', '动物园', 'nature', 'zoos'],
  lookout: ['Lookout', '观景台', 'nature', 'viewpoint'],
  hotel: ['Hotel', '酒店', 'hotel', 'hotels,accommodation,motel,hostel'],
  camp: ['Campsite', '露营地', 'nature', 'caravan park,campground,camping'],
  airport: ['Airport', '机场', 'airport', 'airports'],
} as const
export type VenueKind = keyof typeof categories
export type SymbolName = (typeof categories)[VenueKind][2]
export type Venue = [
  name: string,
  lat: number,
  lon: number,
  kind: VenueKind,
  suburb?: string,
  address?: string,
  importance?: number,
  alias?: string,
]
export type VenueOrigin = { lat: number; lon: number }
export type Area = { west: number; south: number; east: number; north: number; zoom: number }
export function describeVenue([name, lat, lon, kind, suburb, address]: Venue) {
  const detail = [address, suburb].filter(Boolean).join(', ')
  return { name, lat, lon, ...(detail ? { detail } : {}) }
}
// Two original map shortcuts predate the OSM directory. Link only the
// known public pins to their catalogue records, never a nearby private pin.
export function landmarkVenue(p: { name: string; lat: number; lon: number }) {
  const curated: [string, number, number, Venue][] = [
    [
      'Melbourne Museum',
      -37.8033,
      144.9717,
      ['Melbourne Museum', -37.80323, 144.97235, 'museum', 'Carlton', '11 Nicholson Street'],
    ],
    [
      'State Library Victoria',
      -37.809806,
      144.965,
      ['State Library Victoria', -37.80977, 144.96554, 'library', 'Melbourne', '328 Swanston Street'],
    ],
  ]
  const row = curated.find(([name, lat, lon]) => p.name === name && p.lat === lat && p.lon === lon)?.[3]
  if (row) return { kind: row[3], point: describeVenue(row) }
}
export function hasKind(value: unknown): value is VenueKind {
  return typeof value === 'string' && Object.hasOwn(categories, value)
}

// A raw stop sign or category can match the local catalogue even where the
// stricter public-address filter correctly blocks a network lookup.
const localTerms = new Set(
  Object.values(categories).flatMap(([, zh, , terms]) => [
    zh,
    ...terms.split(',').filter((v) => /\p{Script=Han}/u.test(v)),
  ]),
)
export function localOnlyTerm(raw: string) {
  const term = raw.trim().normalize('NFKC')
  if (!term || term.length > 96) return false
  if (guideTerms.has(term.toLowerCase())) return true
  if (localTerms.has(term.replace(/^附近的?/u, ''))) return true
  if (/^(?:7\/11|(?:nearby )?[\p{L} '-]{2,48} (?:near me|nearby|around me))$/iu.test(term)) return true
  return /^[\p{L}\p{N} .’'-]+(?:\/|&)[\p{L}\p{N} .’'-]+(?: *#\w+)?$/u.test(term)
}
