import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Bus, TrainFront, TramFront, Star, History, MapPin, Landmark, CornerUpLeft } from 'lucide-react'
import { tr, displayName, savedLabel } from './language.ts'
import { byProximity, distanceFrom, relativeTo, type SearchOrigin } from './searchOrigin.ts'
import { publicSearchPlaces } from './placeNames.ts'
import { samePoint } from './shortcuts.ts'
import type { Favorite } from './favorites.ts'
import type { Point } from './types.ts'
import type { MatchPlace, PlaceKind } from './placeCatalogue.ts'
import './suggestions.css'

export type Hint = {
  point: Point
  kind: PlaceKind | 'saved' | 'recent' | 'landmark'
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
}
const kinds = {
  train: tr('Train station', '火车站'),
  tram: tr('Tram stop', '电车站'),
  bus: tr('Bus stop', '公交站'),
  area: tr('Locality', '地区'),
  saved: tr('Saved', '收藏'),
  recent: tr('Recent', '最近'),
  landmark: tr('Landmark', '地标'),
}
function makeHint(match: MatchPlace): Hint {
  const { point, kind, corrected } = match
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

// Search terms do not leave this device. The worker has no access to favorites,
// saved trips or device location. Its only input is a fragment of a place name.
export function useSuggestions(
  enabled: boolean,
  term: string,
  opposite: Point | undefined,
  favorites: Favorite[],
  recent: Point[],
  origin: SearchOrigin,
) {
  const worker = useRef<Worker | undefined>(undefined)
  const [result, setResult] = useState<Request>()
  const [active, setActive] = useState(-1)
  const [hidden, setHidden] = useState(false)
  const query = term.trim()
  useEffect(() => {
    if (!enabled || typeof Worker === 'undefined') return
    let instance: Worker
    try {
      instance = new Worker(new URL('./placeSearch.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      return
    }
    worker.current = instance
    instance.onerror = (e) => {
      e.preventDefault()
      worker.current = undefined
      instance.terminate()
      setResult(undefined)
    }
    return () => {
      instance.terminate()
      worker.current = undefined
    }
  }, [enabled])
  const revision = useRef(0)
  useEffect(() => {
    const current = worker.current
    const id = ++revision.current
    setActive(-1)
    setHidden(false)
    setResult(undefined)
    if (!enabled || !current || query.length < 2 || query.length > 96) return
    current.onmessage = (e: MessageEvent<{ id: number; matches: MatchPlace[] }>) => {
      if (id === revision.current && id === e.data.id) setResult({ term: query, items: e.data.matches })
    }
    current.postMessage({ id, term: query })
    return () => {
      current.onmessage = null
    }
  }, [enabled, query])
  const items = useMemo(() => {
    if (!enabled || hidden || query.length < 2 || query.length > 96) return []
    const q = normalize(query)
    if (!q) return []
    const list: Hint[] = []
    const add = (item: Hint) => {
      if (
        list.length >= 4 ||
        samePoint(item.point, opposite) ||
        list.some(
          (h) =>
            samePoint(h.point, item.point) ||
            (normalize(h.point.name) === normalize(item.point.name) &&
              h.point.detail === item.point.detail),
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
    const catalog = result?.term === query ? result.items : []
    const exact = catalog.filter((m) => normalize(m.point.name) === q || m.point.detail === 'VIC ' + q)
    exact.forEach((m) => add(makeHint(m)))
    for (const { point } of major) {
      const kind = point.name.endsWith(' Station') ? 'train' : 'landmark'
      add({ point, kind, title: point.name, detail: point.detail ?? kinds[kind] })
    }
    if (list.length < 4) byProximity(catalog, origin).forEach((m) => add(makeHint(m)))
    return list
  }, [enabled, query, opposite, favorites, recent, result, hidden, origin])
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
  return { items, active, keyboard }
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
}: {
  items: Hint[]
  origin: SearchOrigin
  active: number
  select: (h: Hint) => void
}) {
  if (!items.length) return null
  return (
    <section className="instantPlaces" aria-label={tr('Local suggestions', '本地建议')}>
      <div className="instantHeading">
        <strong>
          {items[0]?.corrected ? tr('Did you mean?', '你要找的是') : tr('Suggestions', '搜索建议')}
        </strong>
        <span>{relativeTo(origin)}</span>
      </div>
      <div id="tripkeep-places" role="listbox" aria-label={tr('Place suggestions', '地点建议')}>
        {items.map((h, i) => {
          const Icon = icons[h.kind]
          return (
            <button
              role="option"
              id={'hint-' + i}
              aria-selected={active === i}
              type="button"
              tabIndex={-1}
              key={h.kind + '-' + h.point.lat + '-' + h.point.lon + '-' + i}
              className="instantPlace"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => select(h)}
            >
              <span className={'instantIcon ' + h.kind}>
                <Icon size={17} aria-hidden />
              </span>
              <span className="instantText">
                <strong>{h.title}</strong>
                <small>{h.detail}</small>
              </span>
              <Distance point={h.point} origin={origin} />
              <CornerUpLeft size={15} aria-hidden />
            </button>
          )
        })}
      </div>
    </section>
  )
}
