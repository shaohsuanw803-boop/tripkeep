import type { Change, Journey, Leg, Point, Result } from './types.ts'

// Illustrative Melbourne paths, with synthetic times and IDs. Never query a
// provider for these trips. The fixed offset keeps replay independent of host TZ.
export const DEMO_NOW = Date.parse('2026-03-03T08:21:00+11:00')
const MINUTE = 60_000
const at = (minutesFromNow: number) => DEMO_NOW + minutesFromNow * MINUTE

type Scenario = 'normal' | 'delay' | 'cancel' | 'skipped'
type Coordinate = Leg['path'][number]

function point(name: string, lon: number, lat: number): Point {
  return { name, lon, lat }
}

// Named intermediate points are stops. Bare coordinate pairs bend the path
// along a street or track without adding imaginary stops to the itinerary.
function leg(
  mode: Leg['mode'],
  from: Point,
  to: Point,
  start: number,
  end: number,
  distance: number,
  via: (Point | Coordinate)[],
  route: string,
  direction: string,
  platform?: string,
): Leg {
  return {
    mode,
    from,
    to,
    start: at(start),
    end: at(end),
    distance,
    route,
    direction,
    ...(mode === 'walk' ? {} : { tripId: `demo-${mode}-${route}-${start}` }),
    ...(platform ? { platform } : {}),
    path: [from, ...via, to].map((p) => (Array.isArray(p) ? p : [p.lon, p.lat])),
    stops: via.filter((p): p is Point => !Array.isArray(p)),
  }
}

const origin = point('Southern Cross Station', 144.95451, -37.81929)
const campus = point('The University of Melbourne', 144.9635, -37.8002)
const platform9 = point('Southern Cross Station', 144.95232, -37.81875)
const central = point('Melbourne Central Station', 144.9626, -37.80994)
const swanston = point('Melbourne Central Station/Swanston St #8', 144.96421, -37.81037)
const university = point('Melbourne University/Swanston St #1', 144.96422, -37.79921)
const william = point('Collins St/William St #4', 144.95898, -37.81734)
const hospital = point('Royal Melbourne Hospital/Flemington Rd #14', 144.95553, -37.79999)
const king = point('King St/Lonsdale St', 144.95547, -37.81435)
const lonsdale = point('Melbourne Central/Lonsdale St', 144.96382, -37.81219)

function toCampus(route: string, start: number): Leg[] {
  return [
    leg(
      'tram',
      swanston,
      university,
      start,
      start + 7,
      1270,
      [
        [144.96394, -37.80979],
        point('RMIT University/Swanston St #7', 144.96321, -37.80815),
        [144.96286, -37.80739],
        [144.96285, -37.80722],
        point('Queensberry St/Swanston St #4', 144.96312, -37.8056),
        point('Lincoln Square/Swanston St #3', 144.96366, -37.8025),
        [144.96404, -37.80027],
      ],
      route,
      'Melbourne University',
      '8',
    ),
    leg(
      'walk',
      university,
      campus,
      start + 7,
      start + 9,
      150,
      [
        [144.96408, -37.80013],
        [144.964, -37.80024],
      ],
      '',
      'Grattan St',
    ),
  ]
}

for (const [name, p] of Object.entries({
  swanston,
  university,
  william,
  hospital,
  platform9,
  central,
  king,
  lonsdale,
}))
  p.id = 'demo-stop-' + name
const cityLoop = [
  leg(
    'walk',
    origin,
    platform9,
    0,
    8,
    600,
    [
      [144.95416, -37.81854],
      [144.95349, -37.81707],
      [144.95277, -37.81727],
      [144.95169, -37.81756],
      [144.952, -37.81818],
    ],
    '',
    'Spencer St · Bourke St Bridge',
  ),
  leg(
    'train',
    platform9,
    central,
    9,
    13,
    1650,
    [
      [144.95168, -37.81747],
      [144.95123, -37.81652],
      [144.95103, -37.81589],
      [144.951, -37.81549],
      [144.95104, -37.81513],
      [144.95115, -37.81472],
      [144.95138, -37.81424],
      [144.95175, -37.81381],
      [144.95222, -37.81341],
      [144.95281, -37.81303],
      [144.95351, -37.81268],
      [144.95438, -37.81236],
      point('Flagstaff Station', 144.95567, -37.81198),
      [144.95726, -37.81151],
      [144.96001, -37.81071],
    ],
    'Mernda',
    'Mernda via City Loop',
    '9',
  ),
  leg(
    'walk',
    central,
    swanston,
    13,
    16,
    220,
    [
      [144.96354, -37.80968],
      [144.96378, -37.80962],
      [144.96408, -37.81027],
      [144.96419, -37.81024],
    ],
    '',
    'Swanston St',
  ),
  ...toCampus('3', 19),
]

const directTram = [
  leg(
    'walk',
    origin,
    william,
    0,
    7,
    510,
    [
      [144.95541, -37.81902],
      [144.95674, -37.81863],
      [144.95833, -37.81817],
      [144.95923, -37.81791],
    ],
    '',
    'Collins St',
  ),
  leg(
    'tram',
    william,
    hospital,
    11,
    23,
    2040,
    [
      point('Bourke St/William St #5', 144.95822, -37.81568),
      [144.95747, -37.81405],
      point('Flagstaff Station/William St #7', 144.95666, -37.81226),
      [144.9561, -37.81104],
      [144.95562, -37.80997],
      [144.95557, -37.80969],
      point('Queen Victoria Market/Peel St #9', 144.95568, -37.80893),
      point('Victoria St/Peel St #10', 144.95593, -37.80725),
      point('Queensberry St/Peel St #11', 144.95644, -37.80351),
      point('Flemington Rd/Peel St #12', 144.95672, -37.80146),
      [144.95679, -37.80103],
      [144.95677, -37.8009],
      [144.95668, -37.80078],
      [144.95651, -37.80064],
    ],
    '58',
    'West Coburg',
    '4',
  ),
  leg(
    'walk',
    hospital,
    campus,
    23,
    34,
    810,
    [
      [144.95524, -37.79978],
      [144.95505, -37.79959],
      [144.95508, -37.79935],
      [144.95763, -37.79961],
      [144.9585, -37.7997],
      [144.96042, -37.79988],
      [144.96226, -37.80007],
    ],
    '',
    'Grattan St',
  ),
]

const busAndTram = [
  leg(
    'walk',
    origin,
    king,
    0,
    11,
    780,
    [
      [144.95416, -37.81854],
      [144.95349, -37.81707],
      [144.95264, -37.81519],
      [144.95434, -37.81469],
      [144.95489, -37.81453],
    ],
    '',
    'Spencer St · Lonsdale St',
  ),
  leg(
    'bus',
    king,
    lonsdale,
    14,
    21,
    780,
    [
      point('Supreme Court/Lonsdale St', 144.95731, -37.81388),
      point('Queen St/Lonsdale St', 144.95941, -37.8133),
      point('Elizabeth St/Lonsdale St', 144.96167, -37.81272),
    ],
    '905',
    'The Pines SC',
  ),
  leg(
    'walk',
    lonsdale,
    swanston,
    21,
    25,
    300,
    [
      [144.96493, -37.81188],
      [144.96428, -37.81046],
    ],
    '',
    'Swanston St',
  ),
  ...toCampus('72', 28),
]

/** Only the first service changes. Leave the original connection in place. */
export function demoChanges(journey: Journey, scenario: Scenario): Change[] {
  const first = journey.legs.findIndex((l) => l.mode !== 'walk')
  return journey.legs.flatMap((l, index): Change[] => {
    if (l.mode === 'walk') return []
    if (index === first && (scenario === 'cancel' || scenario === 'skipped')) {
      return [{ index, status: scenario === 'cancel' ? 'cancelled' : 'skipped', checkedAt: DEMO_NOW }]
    }
    const delay = index === first && scenario === 'delay' ? 6 * MINUTE : 0
    return [
      { index, status: 'updated', start: l.start + delay, end: l.end + delay, checkedAt: DEMO_NOW },
    ]
  })
}

export function demoResults(): Result[] {
  return [cityLoop, directTram, busAndTram].map((legs) => {
    const journey = structuredClone<Journey>({
      id: 'demo-' + legs[1].route,
      source: 'demo',
      savedAt: DEMO_NOW,
      from: origin,
      to: campus,
      legs,
    })
    return { journey, changes: demoChanges(journey, 'normal') }
  })
}
