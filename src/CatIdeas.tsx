import { useEffect, useRef, useState } from 'react'
import { ChevronRight, RefreshCw, Navigation } from 'lucide-react'
import { categorySearch, discoveryIntent, guidePicks, localPicks, type IdeaQuery } from './discovery.ts'
import { guideFor } from './guideLookup.ts'
import { tr } from './language.ts'
import { suggestPlaces } from './localPlaces.ts'
import { distanceFrom, relativeTo, type SearchOrigin } from './searchOrigin.ts'
import { venueIcon, venueLabel } from './venueSymbols.ts'
import { usePlaceViewer } from './PlaceViewer.tsx'
import type { PublicVenue } from './venueFacts.ts'
import type { Favorite } from './favorites.ts'
import type { TravelMode } from './placeMatch.ts'
import type { Point } from './types.ts'

export type ChooseIdea = (point: Point, index: number, mode?: TravelMode) => void
type Picks = { query: IdeaQuery; origin: SearchOrigin; places: PublicVenue[]; index: number }

function reason(place: PublicVenue) {
  const guide = guideFor(place)
  if (!guide) return place.point.detail
  // Brief highlights only. The place sheet holds sources and full visitor information.
  switch (guide.name) {
    case 'St Kilda Beach':
      return tr(
        'Walk along the pier at sunset for views of the bay and city skyline.',
        '日落时走上码头，可以看海湾和城市天际线。',
      )
    case 'Elwood Beach':
      return tr(
        'Picnic by the water with barbecues and a playground nearby.',
        '适合海边野餐，附近有烧烤区和儿童游乐场。',
      )
    case 'Dendy Street Beach':
      return tr(
        'Photograph Brighton’s colourful bathing boxes right on the sand.',
        '适合拍照，沙滩边就是布莱顿的彩色小屋。',
      )
    default:
      return tr(...guide.info)
  }
}

function IdeaCard({ picks, choose, next }: { picks: Picks; choose: ChooseIdea; next: () => void }) {
  const { query, origin, places, index } = picks
  const place = places[index]
  const { open } = usePlaceViewer()
  const Icon = venueIcon(place.kind)
  const summary = reason(place)
  const address = query.area && !query.near ? place.point.detail : undefined
  const label = query.near
    ? relativeTo(origin)
    : place.point.name === 'St Kilda Beach' && !query.area && !query.focus
      ? tr('A Melbourne favourite', '墨尔本热门海滩')
      : venueLabel(place.kind)
  const select = (index: number) => choose(place.point, index, query.mode)
  return (
    <div className="islandAnswer ideaCard">
      <div aria-live="polite" aria-atomic="true">
        <button
          type="button"
          className="ideaDetail"
          aria-label={tr('About ', '了解') + place.point.name}
          onClick={() => open({ place, focused: 1, choose: select })}
        >
          <span className="ideaIcon">
            <Icon size={22} aria-hidden />
          </span>
          <span className="ideaName">
            <small>
              {label}
              {address && ' · ' + address}
              {query.near && ' · ' + distanceFrom(origin, place.point)}
            </small>
            <b className="ideaTitle">{place.point.name}</b>
          </span>
          <ChevronRight size={18} aria-hidden />
        </button>
        {summary && summary !== address && <p>{summary}</p>}
      </div>
      <div className="ideaActions">
        {places.length > 1 && (
          <button type="button" onClick={next}>
            <RefreshCw size={15} aria-hidden />
            {tr('Another pick', '换一个')}
          </button>
        )}
        <button className="ideaGo" type="button" onClick={() => select(1)}>
          <Navigation size={16} aria-hidden />
          {tr('Directions', '路线')}
        </button>
      </div>
    </div>
  )
}

// Keep one turn of context across edits and microphone starts. Neither the
// raw question nor a guessed address is passed to the map or a provider.
export function useDiscovery(pins: Favorite[], origin: SearchOrigin, choose: ChooseIdea) {
  const [picks, show] = useState<Picks>()
  const [notice, setNotice] = useState('')
  const last = useRef<Picks>(undefined)
  const pending = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => pending.current?.(), [])
  function clear() {
    pending.current?.()
    pending.current = undefined
    setNotice('')
    show(undefined)
  }
  function update(p: Picks) {
    setNotice('')
    last.current = p
    show(p)
  }
  function next(p: Picks) {
    update({ ...p, index: (p.index + 1) % p.places.length })
  }
  function ask(raw: string): string | undefined {
    // Consume one follow-up. Only showing another card creates fresh context.
    const prior = last.current
    last.current = undefined
    const intent = discoveryIntent(raw, pins, prior?.query)
    if (!intent) return
    if (intent.type === 'stop' || intent.type === 'clarifyPlace') {
      clear()
      setNotice(
        intent.type === 'stop'
          ? tr('Suggestions stopped.', '已停止推荐。')
          : tr('Which place do you mean?', '你指的是哪个地点？'),
      )
    } else if (intent.type === 'unsupported') {
      setNotice(
        tr(
          'I can suggest a quieter beach, but I can’t see live crowd levels.',
          '我可以推荐清静一些的海滩，但看不到实时人流。',
        ),
      )
    } else if (intent.type === 'next' && prior) {
      if (prior.places.length > 1) next(prior)
      else {
        setNotice(
          tr(
            'That’s my only match. Try another area or a different preference.',
            '只找到这一处。可以换个区域或偏好。',
          ),
        )
      }
    } else if (intent.type === 'choose' && prior) {
      choose(prior.places[prior.index].point, 1, prior.query.mode)
    } else if (intent.type === 'ideas') {
      const { query } = intent
      const places = guidePicks(query)
      if (places.length) update({ query, origin, places, index: 0 })
      else {
        setNotice(tr('Looking on the map…', '正在地图中查找…'))
        pending.current = suggestPlaces(categorySearch(query), origin.point, (matches) => {
          const options = localPicks(query, matches)
          if (options.length) update({ query, origin, places: options, index: 0 })
          else
            setNotice(
              tr(
                'No matching places here. Try a Melbourne suburb.',
                '这里没有匹配的地点，试试墨尔本的其他城区。',
              ),
            )
        })
      }
      return intent.display
    } else {
      setNotice(
        tr(
          'What sounds good? Try a beach, a café or a museum.',
          '想去哪里？可以问海滩、咖啡馆或博物馆。',
        ),
      )
    }
    return raw
  }
  return {
    ask,
    clear,
    panel: picks ? (
      <IdeaCard picks={picks} choose={choose} next={() => next(picks)} />
    ) : notice ? (
      <div className="guideNotice" role="status">
        {notice}
      </div>
    ) : null,
  }
}
