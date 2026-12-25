import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import {
  Info,
  Bus,
  TrainFront,
  TramFront,
  Star,
  History,
  MapPin,
  Landmark,
  CornerUpLeft,
} from 'lucide-react'
import { tr, displayName, savedLabel } from './language.ts'
import { byProximity, distanceFrom, relativeTo, type SearchOrigin } from './searchOrigin.ts'
import { publicSearchPlaces } from './placeNames.ts'
import { samePoint } from './shortcuts.ts'
import type { Favorite } from './favorites.ts'
import type { Point } from './types.ts'
import type { MatchPlace, PlaceKind } from './placeCatalogue.ts'
import { publicBranch, suggestPlaces } from './localPlaces.ts'
import { landmarkVenue } from './venueData.ts'
import type { PublicVenue } from './venueFacts.ts'
import { categories, type VenueKind } from './venueData.ts'
import { venueLabel, venueIcon } from './venueSymbols.ts'
import './suggestions.css'

export type Hint = {
  point: Point
  kind: PlaceKind | 'saved' | 'recent' | 'landmark' | 'venue'
  venue?: VenueKind
  group?: boolean
  title: string
  detail: string
  corrected?: boolean
  favoriteId?: string
}
type Request = { term: string; items: MatchPlace[] }
const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s.,'-]+/g, ' ')
    .trim()
const icons = {
  train: TrainFront,
  tram: TramFront,
  bus: Bus,
  area: MapPin,
  saved: Star,
  recent: History,
  landmark: Landmark,
  venue: MapPin,
}
const kinds = {
  train: tr('Train station', '火车站'),
  tram: tr('Tram stop', '电车站'),
  bus: tr('Bus stop', '公交站'),
  area: tr('Locality', '地区'),
  saved: tr('Saved', '收藏'),
  recent: tr('Recent', '最近'),
  landmark: tr('Landmark', '地标'),
  venue: tr('Place', '地点'),
}
function makeHint(match: MatchPlace): Hint {
  const { point, kind, corrected } = match
  if (match.venue) {
    return {
      point,
      kind,
      corrected,
      venue: match.venue,
      group: match.group,
      title: point.name,
      detail: [venueLabel(match.venue), point.detail].filter(Boolean).join(' · '),
    }
  }
  const tram = kind === 'tram' ? point.name.match(/\s*#([a-z]?\d+[a-z]?)$/i) : null
  return {
    point,
    kind,
    corrected,
    title: tram ? point.name.slice(0, tram.index) : point.name,
    detail:
      kind === 'area'
        ? [point.detail, tr('Area centre', '区域中心')].filter(Boolean).join(' · ')
        : kinds[kind] + (tram ? ' ' + tram[1] : ''),
  }
}

// Favorites and trip history stay in this component. The local index uses
// just the query and a distance reference. Typing never requests GPS.
export function useSuggestions(
  enabled: boolean,
  term: string,
  opposite: Point | undefined,
  favorites: Favorite[],
  recent: Point[],
  origin: SearchOrigin,
  addingNumber = false,
) {
  const [result, setResult] = useState<Request>()
  const [active, setActive] = useState(-1)
  const [hidden, setHidden] = useState(false)
  const query = term.trim()
  const { lat, lon } = origin.point
  useEffect(() => {
    setHidden(false)
    setResult(undefined)
  }, [enabled, query])
  useEffect(() => {
    // Opening the sheet shifts the map centre. Keep this query's options
    // visible while distances refresh and respect an earlier Escape.
    setActive(-1)
    if (!enabled || query.length < 2 || query.length > 96) return
    let stop: (() => void) | undefined
    const timer = window.setTimeout(() => {
      stop = suggestPlaces(query, { lat, lon }, (items) => setResult({ term: query, items }))
    }, 55)
    return () => {
      clearTimeout(timer)
      stop?.()
    }
  }, [enabled, query, lat, lon])
  const items = useMemo(() => {
    if (!enabled || hidden || query.length < 2 || query.length > 96) return []
    const q = normalize(query)
    if (!q) return []
    const list: Hint[] = []
    const catalog = result?.term === query ? result.items : []
    const venues = catalog.filter((m) => m.kind === 'venue')
    const grouped = venues.some((m) => m.group)
    const limit = grouped ? 10 : venues.some((m) => m.exact) ? 6 : 4
    const add = (item: Hint) => {
      // An explicit street-address choice has just ruled out the station.
      if (addingNumber && normalize(item.point.name) === q + ' station') return
      if (
        list.length >= limit ||
        samePoint(item.point, opposite) ||
        list.some(
          (h) =>
            samePoint(h.point, item.point) ||
            (normalize(h.point.name) === normalize(item.point.name) &&
              (item.venue && h.venue
                ? h.venue === item.venue &&
                  h.point.detail === item.point.detail &&
                  Math.abs(h.point.lat - item.point.lat) + Math.abs(h.point.lon - item.point.lon) <
                    0.0005
                : h.point.detail === item.point.detail)),
        )
      )
        return
      list.push(item)
    }
    // A short Latin prefix such as "do" should match Docklands, not the
    // middle of Bundoora. Mandarin place names need no space boundary.
    const includes = (s: string) => {
      const normalized = normalize(s)
      return /^[a-z]{2,3}$/.test(q)
        ? normalized.startsWith(q) || normalized.includes(' ' + q)
        : normalized.includes(q)
    }
    for (const f of favorites)
      if (includes(f.label) || includes(savedLabel(f.label)) || includes(f.point.name)) {
        add({
          point: f.point,
          kind: 'saved',
          favoriteId: f.id,
          title: savedLabel(f.label),
          detail: displayName(f.point.name),
        })
      }
    for (const point of recent)
      if (includes(point.name) && list.length < 2) {
        add({
          point,
          kind: 'recent',
          title: displayName(point.name),
          detail: [kinds.recent, point.detail].filter(Boolean).join(' · '),
        })
      }
    const major = publicSearchPlaces.filter((s) => s.variants.some(includes)).slice(0, 2)
    const stops = catalog.filter((m) => m.kind !== 'venue')
    const exact = stops.filter(
      (m) => m.exact || normalize(m.point.name) === q || m.point.detail === 'VIC ' + q,
    )
    // Named categories like "beach" refer to actual destinations, not bus
    // stops on Beach Road. A full station name still selects the station.
    // A stop sign such as Melbourne Zoo/Royal Park must not disappear
    // just because the last word also matches a place category.
    // "South bank" is also the complete suburb name Southbank. Keep
    // that choice above the list of businesses in the bank category.
    if (grouped) {
      for (const m of exact) {
        if (/[/#]/u.test(query) || (m.exact && (m.kind === 'area' || m.kind === 'train')))
          add(makeHint(m))
      }
    }
    if (grouped) {
      venues.forEach((m) => add(makeHint(m)))
      if (venues.length && !venues.some((m) => m.corrected)) return list
    }
    exact.forEach((m) => add(makeHint(m)))
    venues.filter((m) => m.exact).forEach((m) => add(makeHint(m)))
    for (const { point } of major) {
      const kind = point.name.endsWith(' Station') ? 'train' : 'landmark'
      add({ point, kind, title: point.name, detail: point.detail ?? kinds[kind] })
    }
    const nearby = byProximity(stops, origin)
    const first = nearby[0]
    if (first && first.kind === 'area' && (!first.corrected || !venues.some((m) => !m.corrected)))
      add(makeHint(first))
    venues
      .filter((m) => !m.corrected)
      .slice(0, 3)
      .forEach((m) => add(makeHint(m)))
    nearby.forEach((m) => add(makeHint(m)))
    venues.forEach((m) => add(makeHint(m)))
    return list
  }, [enabled, query, opposite, favorites, recent, result, hidden, origin, addingNumber])
  function keyboard(e: KeyboardEvent<HTMLInputElement>, select: (h: Hint) => void) {
    if (!items.length || e.nativeEvent.isComposing) return false
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setHidden(true)
      setActive(-1)
      return true
    }
    if (e.key === 'Enter' && active >= 0 && items[active]) {
      e.preventDefault()
      select(items[active])
      return true
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return false
    e.preventDefault()
    const next =
      e.key === 'ArrowDown' ? (active + 1) % items.length : active <= 0 ? items.length - 1 : active - 1
    setActive(next)
    document.getElementById('hint-' + next)?.scrollIntoView({ block: 'nearest' })
    return true
  }
  const pending = enabled && query.length >= 2 && query.length <= 96 && result?.term !== query
  return { items, active, keyboard, pending }
}

export function Distance({ origin, point }: { origin: SearchOrigin; point: Point }) {
  const dist = distanceFrom(origin, point)
  const label = relativeTo(origin)
  return (
    <span title={label} className="placeDistance" aria-label={dist + ' · ' + label}>
      {dist}
    </span>
  )
}

export function PlaceHints({
  items,
  origin,
  active,
  select,
  showGroup,
  prompt,
  details,
}: {
  items: Hint[]
  showGroup?: () => void
  prompt?: string
  details: (h: Hint) => void
  origin: SearchOrigin
  active: number
  select: (h: Hint) => void
}) {
  if (!items.length) return null
  return (
    <section className="instantPlaces" aria-label={tr('Local suggestions', '本地建议')}>
      <div className="instantHeading">
        {showGroup ? (
          <button
            type="button"
            className="showPlaceMap"
            onMouseDown={(e) => e.preventDefault()}
            onClick={showGroup}
          >
            <MapPin size={15} aria-hidden />
            {tr('Show on map', '在地图上查看')}
          </button>
        ) : (
          <strong>
            {prompt ??
              (items[0]?.corrected ? tr('Did you mean?', '你要找的是') : tr('Suggestions', '搜索建议'))}
          </strong>
        )}
        <span>{relativeTo(origin)}</span>
      </div>
      <div id="tripkeep-places" role="listbox" aria-label={tr('Place suggestions', '地点建议')}>
        {items.map((h, i) => {
          const Icon = h.venue ? venueIcon(h.venue) : icons[h.kind]
          return (
            <div
              className={'hintLine' + (h.venue ? ' hasProfile' : '')}
              role="presentation"
              key={h.kind + '-' + h.point.lat + '-' + h.point.lon + '-' + i}
            >
              <button
                role="option"
                id={'hint-' + i}
                aria-selected={active === i}
                type="button"
                tabIndex={-1}
                className="instantPlace"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => select(h)}
              >
                <span className={'instantIcon ' + (h.venue ? categories[h.venue][2] : h.kind)}>
                  <Icon size={17} aria-hidden />
                </span>
                <span className="instantText">
                  <strong>{h.title}</strong>
                  <small>{h.detail}</small>
                </span>
                <Distance point={h.point} origin={origin} />
                {!h.venue && <CornerUpLeft size={15} aria-hidden />}
              </button>
              {h.venue ? (
                <InfoButton hint={h} onShow={() => details(h)} />
              ) : (
                ['recent', 'saved', 'landmark'].includes(h.kind) && (
                  <PublicInfo point={h.point} show={(point, venue) => details({ ...h, point, venue })} />
                )
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function PublicInfo({ point, show }: { point: Point; show: (p: Point, k: VenueKind) => void }) {
  const [matched, setMatch] = useState<PublicVenue>()
  const { lat, lon, name } = point
  const known = landmarkVenue(point)
  useEffect(() => {
    if (landmarkVenue({ lat, lon, name }) || name.endsWith(' Station')) return
    return publicBranch({ lat, lon, name }, setMatch)
  }, [lat, lon, name])
  // A previous result must not be actionable even for a single render.
  const v =
    known ??
    (matched && matched.point.lat === lat && matched.point.lon === lon && matched.point.name === name
      ? matched
      : undefined)
  if (!v) return null
  return <InfoButton hint={v} onShow={() => show(v.point, v.kind)} />
}

export function InfoButton({ hint, onShow }: { hint: Pick<Hint, 'point'>; onShow: () => void }) {
  const label =
    tr('About ', '查看详情 ') + [hint.point.name, hint.point.detail].filter(Boolean).join(' · ')
  return (
    <button
      className="aboutBranch"
      type="button"
      aria-haspopup="dialog"
      aria-label={label}
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onShow}
    >
      <Info aria-hidden size={19} strokeWidth={1.85} />
    </button>
  )
}
