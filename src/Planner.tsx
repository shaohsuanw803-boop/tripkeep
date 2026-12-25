import { usePlaceViewer } from './PlaceViewer.tsx'
import type { VenueKind } from './venueData.ts'
import { localOnlyTerm } from './venueData.ts'
import { catDestination, type MapPick } from './catDestination.ts'
import { routeRequest } from './routeRequest.ts'
import {
  PlaceHints,
  InfoButton,
  PublicInfo,
  Distance,
  useSuggestions,
  type Hint,
} from './PlaceHints.tsx'
import { originFor, relativeTo, type SearchOrigin } from './searchOrigin.ts'
import { tr, english, language, savedLabel, displayName, placeLabel, matchReason } from './language.ts'
import { useEffect, useMemo, useRef, useState, useLayoutEffect, type RefObject } from 'react'
import {
  ArrowDownUp,
  History,
  Search,
  MapPin,
  ChevronRight,
  TrainFront,
  ArrowLeft,
  LoaderCircle,
  LocateFixed,
  X,
  Building2,
} from 'lucide-react'
import type { Journey, Point, Result } from './types.ts'
import { lookupTime, type CaptureLookup, type Lookup } from './lookup.ts'
import { day, time, short } from './utils.ts'
import { geocode, plan } from './api.ts'

import { aliasKey, type Favorite } from './favorites.ts'
import { samePoint, suggestions } from './shortcuts.ts'
import { plannerDraftText, plannerInput } from './plannerInput.ts'
import type { PlaceCandidate } from './placeMatch.ts'
import { TransportTabs, type TravelMode, type TransitView } from './RoadPreview.tsx'
import { VoiceControl } from './VoiceControl.tsx'
import { preparePlaceSearch } from './localPlaces.ts'
import './planner-v2.css'
import { PlaceIcon, placeName } from './FavoritePlaces.tsx'
import { distinguishPlaces, landmarks, historyPoint, endpointLabels } from './places.ts'
import { demoMode } from './scope.ts'
import { choicesWithEvidence } from './candidates.ts'
export const contact = import.meta.env.VITE_PROJECT_CONTACT as string | undefined

import { isDemoCross } from './roadSamples.ts'
import { RouteRow } from './RouteChoice.tsx'
import type { DirectionChoice } from './utterance.ts'
import { rank, paceForService, modes, type Preference } from './ranking.ts'
import { DEMO_NOW } from './demo.ts'

export type Draft = {
  fields: string[]
  points: (Point | undefined)[]
  privatePicks?: boolean[]
  focused: number
  pref: Preference
  saved: Preference
  mode?: TravelMode
  tramTrial?: boolean
}
export type MapSearch = {
  points: (Point | undefined)[]
  focused: number
  result: boolean
  options?: Point[]
  matches?: Point[]
  venueKinds?: VenueKind[]
}
export function Planner({
  home = false,
  capture,
  restoredLookup,
  recentPlaces = [],
  pendingQuestion,
  freshListId,
  history = [],
  favorites,
  recentIds,
  onConfirmFavorite,
  onRoad,
  transitSwitch,
  mapOrigin,
  onAsk,
  utterance,
  onManagePlaces,
  onResume,
  editSignal = 0,
  draft,
  online,
  mapPick,
  startFirst,
  mixedSpeech,
  onMapChange,
  onPreview,
  onMapHandled,
  base,
  choices,
  directBatch,
  pace,
  initial,
  onPick,
  onDemo,
  current,
  saved,
}: {
  capture: CaptureLookup
  freshListId?: string
  restoredLookup?: Lookup
  recentPlaces?: Point[]
  pendingQuestion?: string
  base?: Journey
  draft?: RefObject<Draft | undefined>
  online: boolean
  home?: boolean
  history?: Result[]
  favorites: Favorite[]
  recentIds?: string[]
  onConfirmFavorite?: (favorite: Favorite) => void
  onRoad: (from: Point, to: Point, mode: 'car' | 'walk', transit?: TransitView) => void
  transitSwitch?: TransitView | 'query'
  mapOrigin?: SearchOrigin
  onAsk?: (question: string) => void
  utterance?: string
  onManagePlaces?: (label?: string) => void
  onResume?: (raw: string) => void
  editSignal?: number
  mapPick?: MapPick
  startFirst?: boolean
  mixedSpeech?: boolean
  onMapChange?: (m: MapSearch) => void
  onPreview?: (value?: { journey?: Journey; pins: MapSearch; lookupId?: string; busy?: boolean }) => void
  onMapHandled?: () => void
  choices: Result[]
  directBatch: boolean
  pace?: number
  initial: 'search' | 'results'
  current: Preference
  saved: Preference
  onPick: (
    r: Result,
    all: Result[],
    pref: Preference,
    directBatch: boolean,
    lookupId?: string,
    askText?: string,
  ) => void
  onDemo: () => void
}) {
  const restore = initial === 'search' ? draft?.current : undefined
  const [activation] = useState(() => restore && transitSwitch)
  const previousTab = activation !== 'query' ? activation : undefined
  const seedTrip = base ?? (initial === 'results' ? choices[0]?.journey : undefined)
  // Two new addresses should never inherit the origin of the open trip.
  const seed = utterance
    ? [undefined, undefined]
    : [historyPoint(seedTrip?.from), historyPoint(seedTrip?.to)]
  const [pref, setPref] = useState(restore?.pref ?? (initial === 'search' ? saved : current))
  const [directOnly, setDirectOnly] = useState(
    previousTab?.directOnly ?? (initial === 'results' && directBatch),
  )
  const [lookupId, setLookupId] = useState(previousTab?.lookupId ?? restoredLookup?.id ?? freshListId)
  const [savedAt, setSavedAt] = useState<number | undefined>(
    previousTab?.savedAt ?? restoredLookup?.opened,
  )
  const [replayedAt, setReplayedAt] = useState(previousTab?.replayedAt ?? restoredLookup?.opened)
  const [extra, setExtra] = useState<Result[] | null>(previousTab?.extra ?? null)
  const firstText = initial === 'search' ? utterance?.trim() : undefined
  const [spokenRoute] = useState(() => {
    if (!firstText || demoMode || !contact) return
    const entry = plannerInput(firstText, favorites, 1, false)
    if (['choose', 'pair', 'place'].includes(entry.kind)) return
    return routeRequest(firstText, favorites)
  })
  const [mode, setMode] = useState<TravelMode>(spokenRoute?.mode ?? restore?.mode ?? 'transit')
  // Dispatch only after an explicit place selection has landed in the draft.
  // Restored trips, typed commands and focus changes never start a request.
  const routeAfterPick = useRef(false)
  const [pickedStart, setPickedStart] = useState<PlaceCandidate>()
  const [numberStreet, setNumberStreet] = useState('')
  const [spokenFields, setSpokenFields] = useState([!!spokenRoute?.from, !!firstText])
  const { open: openPlace } = usePlaceViewer()
  const [venueKinds, setVenueKinds] = useState<VenueKind[]>()
  const [fields, setFields] = useState(() => {
    const previous = restore?.fields ?? seed.map((p) => p?.name ?? '')
    if (spokenRoute) return [spokenRoute.from ?? '', spokenRoute.to]
    return firstText ? [previous[0], firstText] : previous
  })
  const [points, setPoints] = useState<(Point | undefined)[]>(() => {
    const previous = restore?.points ?? seed
    return firstText ? [undefined, undefined] : previous
  })
  // The public trial is scoped to the two prefilled stops. Editing either
  // endpoint creates a new Point. There is no persistent transport filter.
  const [trialStops] = useState(() => (restore?.tramTrial ? restore.points : undefined))
  const tramOnly = !!trialStops && trialStops.every((point, i) => point && point === points[i])
  const [focused, setFocused] = useState(
      spokenRoute ? 0 : firstText ? 1 : (restore?.focused ?? (home && !startFirst ? 1 : 0)),
    ),
    [hits, setHits] = useState<Point[] | null>(null)
  // A favorite may move or disappear in another tab. Keep its privacy attached to
  // this selection. Only an explicit pick in this editor can supply a label.
  const [picks, setPicks] = useState<{ private: boolean; favoriteId?: string; review?: boolean }[]>(() =>
    points.map((point, i) => ({ private: !!point && !!restore?.privatePicks?.[i] })),
  )
  function tag(index: number, favoriteId?: string, review = false) {
    setPicks((old) =>
      old.map((v, i) => (i === index ? { private: !!favoriteId, favoriteId, review } : v)),
    )
  }
  const pendingMatches = useRef<
    { index: number; term: string; matches: Point[]; error?: string } | undefined
  >(undefined)
  const [changing, setChanging] = useState(false)
  const [allPicks, setAllPicks] = useState(false)
  const input = useRef<(HTMLInputElement | null)[]>([])
  const block = useRef<HTMLDivElement>(null)
  const lastDefault = useRef(restore?.saved ?? saved)
  useEffect(() => {
    const before = lastDefault.current
    const changed = before.mode !== saved.mode || before.tolerance !== saved.tolerance
    if (changed) setPref(saved)
    lastDefault.current = saved
  }, [saved])
  // An opened result list follows changes from other tabs. A new query owns its results.
  const [localResults, setResults] = useState<Result[] | null | undefined>(
    previousTab?.results ?? (initial === 'search' ? null : undefined),
  )
  const results = localResults === undefined ? choices : localResults
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const [tabQuery, setTabQuery] = useState(activation === 'query')
  const showing = results !== null || tabQuery
  // One explicit Transit click from a walk/drive without a transit list.
  // Allow React to tear down a test mount before dispatching the request.
  useEffect(() => {
    if (activation !== 'query') return
    let active = true
    queueMicrotask(() => {
      if (active)
        void query().finally(() => {
          if (active) setTabQuery(false)
        })
    })
    return () => {
      active = false
    }
  }, [])
  useLayoutEffect(() => {
    const region = block.current?.closest('.sheetBody, .plannerScroll')
    region?.scrollTo(0, 0)
  }, [showing, hits])
  useLayoutEffect(() => {
    if (home && mapPick && !showing) {
      if ('guide' in mapPick) {
        const { guide } = mapPick
        if (guide.mode) setMode(guide.mode)
        let focus: number | undefined
        if ('term' in guide) {
          edit(1, guide.term, true)
          if (guide.addNumber) setNumberStreet(guide.term)
          focus = 1
        } else {
          const c = guide.candidate
          const index = guide.index ?? 1
          select(index, c.point, c.favoriteId)
          if (!points[1 - index]) focus = 1 - index
        }
        onMapHandled?.()
        if (focus !== undefined) {
          const next = focus
          focusNext(next, 'term' in guide && guide.addNumber)
        }
        return
      }
      const { point, index = focused } = mapPick
      const choice =
        index === focused &&
        shortcut.kind === 'choose' &&
        shortcut.choices.find((c) => !c.favoriteId && samePoint(c.point, point))
      if (choice) choosePlace(choice)
      else if (index === focused && hits?.some((hit) => samePoint(hit, point))) chooseMatch(point)
      else select(index, point)
      onMapHandled?.()
      block.current?.closest('.plannerScroll')?.scrollTo(0, 0)
    }
  }, [mapPick])
  useEffect(() => {
    if (!home || !editSignal || mapPick) return
    invalidate()
    setResults(null)
    setExtra(null)
    const id = requestAnimationFrame(() => input.current[focused]?.focus())
    return () => cancelAnimationFrame(id)
  }, [editSignal])
  function invalidate(keepSelection = false) {
    routeAfterPick.current = false
    request.current?.abort()
    setInspectId(undefined)
    setInspected(undefined)
    pendingMatches.current = undefined
    setBusy(false)
    setHits(null)
    setVenueKinds(undefined)
    setNumberStreet('')
    setError('')
    if (!keepSelection) {
      setPickedStart(undefined)
    }
  }
  function focusNext(index: number, addNumber = false) {
    requestAnimationFrame(() => {
      const field = input.current[index]
      if (!field || field.disabled) return
      field.focus({ preventScroll: true })
      if (addNumber) field.setSelectionRange(0, 0)
    })
  }
  function dictateField(i: number, raw: string) {
    // A spoken destination remains editable until a choice is confirmed.
    const target = english && i === 1 ? catDestination(raw, favorites) : undefined
    if (!target) return edit(i, raw, true)
    if (target.mode) setMode(target.mode)
    if ('term' in target) return edit(i, target.term, true)
    const c = target.candidate
    return edit(i, c.favoriteId ? savedLabel(c.label) : (c.street ?? c.point.name), true)
  }
  function typeInField(i: number, field: HTMLInputElement) {
    // After choosing the street, typing just "241" is enough. Keep the
    // cursor beside the digits even if the user also types the space.
    const adding = i === 1 && !!numberStreet && field.value.endsWith(numberStreet)
    if (adding) {
      const prefix = field.value.slice(0, -numberStreet.length)
      const number = prefix.trimEnd()
      if (!number && prefix) field.setRangeText('', 0, prefix.length, 'start')
      else if (/^\d+[a-z]?$/i.test(number) && prefix !== number + ' ')
        field.setRangeText(' ', number.length, prefix.length, 'start')
    }
    edit(i, field.value)
    if (adding) setNumberStreet(numberStreet)
  }
  function edit(i: number, value: string, spoken = false) {
    invalidate()
    setFocused(i)
    tag(i)
    setSpokenFields((old) =>
      old.map((wasSpoken, n) => (i === n ? spoken || (wasSpoken && !!value) : wasSpoken)),
    )
    setFields((old) => old.map((v, n) => (i === n ? value : v)))
    setPoints((old) => old.map((v, n) => (i === n ? undefined : v)))
  }
  function confirmDestination(point: Point, id?: string) {
    if (!id) return
    const selected = favorites.find((f) => f.id === id && samePoint(f.point, point))
    if (selected) onConfirmFavorite?.(selected)
  }
  function select(i: number, p: Point, favoriteId?: string, recent = false, explicit = true) {
    invalidate()
    // Pressing Enter on a private alias alone is a local preview, not permission to route it.
    routeAfterPick.current = explicit && !picks[1 - i]?.review
    if (recent) setPicks((old) => old.map((v, n) => (n === i ? { private: true } : v)))
    else tag(i, favoriteId, !explicit)
    if (i === 1) confirmDestination(p, favoriteId)
    setSpokenFields((old) => old.map((wasSpoken, n) => (i === n ? false : wasSpoken)))
    setFields((old) => old.map((v, n) => (i === n ? p.name : v)))
    setPoints((old) => old.map((v, n) => (i === n ? p : v)))
    setFocused(1 - i)
    setChanging(false)
    setAllPicks(false)
    if (document.activeElement === input.current[i]) input.current[i]?.blur()
    block.current?.closest('.sheetBody, .plannerScroll')?.scrollTo(0, 0)
  }
  function clear(i: number) {
    edit(i, '')
    input.current[i]?.focus()
  }
  function swap() {
    invalidate()
    // An unsubmitted private command stays local, even when its order changes.
    routeAfterPick.current = !picks.some((p) => p.private)
    setPicks([...picks].reverse())
    setSpokenFields((old) => [...old].reverse())
    setFields([...fields].reverse())
    setPoints([...points].reverse())
    setFocused(1 - focused)
  }
  async function query(
    lookup?: { index: number; term: string; other?: string },
    direct = pref.mode === 'direct',
    supplement = false,
    pair?: [Point, Point],
    requested = pref,
  ) {
    invalidate()
    if (!demoMode && (!online || !contact)) {
      setError(
        online
          ? tr(
              'Online search is unavailable. Try a demo route.',
              '此版本未开启在线查询，可先体验演示路线。',
            )
          : tr('You’re offline. Reconnect to search.', '当前离线，联网后可继续查询。'),
      )
      return
    }
    const controller = new AbortController(),
      signal = controller.signal
    request.current = controller
    setBusy(true)
    try {
      if (lookup) {
        setFocused(lookup.index)
        const read = async (term: string, index: number) => {
          try {
            const found = demoMode
              ? landmarks.slice(0, 2).filter((p) => p.name.toLowerCase().includes(term.toLowerCase()))
              : await geocode(term, signal)
            return {
              term,
              index,
              matches: distinguishPlaces(found),
              error: found.length
                ? undefined
                : tr(
                    'No matches. Add a suburb or choose a point on the map.',
                    '未找到匹配地点，试试补充城区或在地图上选点。',
                  ),
            }
          } catch (e) {
            return { term, index, matches: [], error: (e as Error).message }
          }
        }
        const [first, next] = await Promise.all([
          read(lookup.term, lookup.index),
          lookup.other ? read(lookup.other, 1 - lookup.index) : undefined,
        ])
        if (signal.aborted) return
        pendingMatches.current = next
        setHits(first.matches)
        setError(first.error ?? '')
        return
      }
      const [a, b] = pair ?? points
      if (!a || !b) throw new Error(tr('Choose a start and destination first.', '请先选择起点和终点。'))
      if (Math.abs(a.lat - b.lat) + Math.abs(a.lon - b.lon) < 0.0001)
        throw new Error(tr('Choose two places farther apart.', '起点和终点太近，请选择不同地点'))
      if (demoMode && (!isDemoCross(a) || !samePoint(b, landmarks[1])))
        throw new Error(
          tr(
            'The demo goes from Southern Cross to the University of Melbourne. Swap the stops.',
            '演示路线仅从 Southern Cross 到墨尔本大学，请交换起终点。',
          ),
        )
      const record = capture(
        base && samePoint(base.from, a) && samePoint(base.to, b) ? base.id : undefined,
      )
      const routes = demoMode
        ? choices
        : await plan(
            a,
            b,
            signal,
            direct,
            tramOnly && a === points[0] && b === points[1] ? 'TRAM' : undefined,
          )
      if (signal.aborted) return
      if (routes.length) {
        const batch = supplement && results ? choicesWithEvidence(results, routes, []) : routes
        const nextPreference =
          direct && !supplement
            ? { ...requested, mode: 'direct' as const }
            : !direct && requested.mode === 'direct'
              ? { ...requested, mode: 'fewer' as const }
              : requested
        const id = await record(
          {
            mode: 'transit',
            routes: batch,
            preference: nextPreference,
            directBatch: direct && !supplement,
          },
          signal,
        )
        if (signal.aborted) return
        setLookupId(id)
        setSavedAt(Date.now())
        setReplayedAt(undefined)
      } else if (!supplement) {
        setLookupId(undefined)
        setSavedAt(undefined)
        setReplayedAt(undefined)
      }
      setPoints([a, b])
      setFields([a.name, b.name])
      setChanging(false)
      if (supplement) {
        setExtra(routes)
        return
      }
      setDirectOnly(direct)
      setExtra(null)
      setResults(routes)
    } catch (e) {
      if (!signal.aborted) setError((e as Error).message)
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  function myLocation() {
    invalidate()
    if (!navigator.geolocation) {
      setError(tr('Location is unavailable on this device.', '当前设备不支持定位'))
      return
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    navigator.geolocation.getCurrentPosition(
      ({ coords: c }) => {
        if (controller.signal.aborted) return
        const here = { name: '我的位置', lat: c.latitude, lon: c.longitude }
        select(focused, here)
      },
      () => {
        if (!controller.signal.aborted) {
          setBusy(false)
          setError(
            tr('Check location permission or enter an address.', '定位不可用，请检查权限或手动输入地址'),
          )
        }
      },
      { timeout: 10000 },
    )
  }
  const target = focused ? tr('destination', '终点') : tr('start', '起点')
  const destinationFirst = (demoMode || !contact) && home && focused === 1 && !points[1] && !fields[0]
  const unavailable = !demoMode && (!online || !contact)
  const unresolved = !points[focused] ? focused : points.findIndex((point) => !point)
  const raw = !showing && unresolved >= 0 ? fields[unresolved] : ''
  const find = !!raw.trim()
  const originSet = !!fields[0].trim()
  const shortcut = useMemo(
    () => plannerInput(raw, favorites, unresolved, originSet, recentIds, pickedStart),
    [raw, favorites, unresolved, originSet, recentIds, pickedStart],
  )
  const postcode = /^3\d{2,3}$/.test(raw.trim())
  const canSuggest =
    !showing &&
    !busy &&
    !hits &&
    !!find &&
    // The suggestion index is local. Spoken fields still require explicit approval for online search.
    unresolved === focused &&
    (postcode ||
      (shortcut.kind === 'help' && localOnlyTerm(raw)) ||
      (shortcut.kind === 'address' && shortcut.term === raw.trim()))
  const origin = useMemo(
    () => originFor(points[1 - focused], focused, mapOrigin),
    [points, focused, mapOrigin],
  )
  const numberPrompt =
    focused === 1 && numberStreet && raw === numberStreet
      ? tr('Enter a street number', '输入门牌号')
      : undefined
  const hints = useSuggestions(
    !showing && !!contact && !demoMode,
    canSuggest ? raw : '',
    points[1 - focused],
    favorites,
    recentPlaces,
    origin,
    !!numberPrompt,
  )
  useEffect(() => {
    if (!draft || showing) return
    // Keep the resolved point and a privacy flag, never the alias or the command.
    const draftFields = fields.map((f, i) => {
      const point = points[i]
      if (point) return point.name
      if (!f || spokenFields[i]) return ''
      const entry = i === unresolved ? shortcut : plannerInput(f, favorites, i, false)
      if (entry.kind === 'address') return plannerDraftText(entry.term, spokenFields[i], favorites)
      if (entry.kind === 'point') return entry.point.name
      if (
        entry.kind === 'choose' &&
        entry.choices.some((c) => !c.favoriteId && c.point.name === f.trim())
      )
        return plannerDraftText(f, spokenFields[i], favorites)
      return ''
    })
    const privatePicks = picks.map((pick) => pick.private)
    draft.current = {
      fields: draftFields,
      points,
      privatePicks,
      focused,
      pref,
      saved,
      mode,
      tramTrial: tramOnly,
    }
  }, [
    tramOnly,
    fields,
    points,
    picks,
    focused,
    pref,
    showing,
    saved,
    mode,
    draft,
    spokenFields,
    favorites,
    unresolved,
    shortcut,
  ])
  useEffect(() => {
    if (!home) return
    // A typed private nickname must not move the tile viewport before route confirmation.
    const pins = showing
      ? points
      : points.map((p, i) =>
          picks[i].private || (p && favorites.some((f) => samePoint(f.point, p))) ? undefined : p,
        )
    const options =
      shortcut.kind === 'choose' &&
      !busy &&
      (shortcut.choices.length > 1 ||
        shortcut.choices.some((c) => /\b(?:campus|university)\b/i.test(c.point.name))) &&
      shortcut.choices.every((c) => !c.favoriteId)
        ? shortcut.choices.map((c) => c.point)
        : undefined
    onMapChange?.({
      points: pins,
      focused,
      result: showing,
      options,
      matches: hits?.length ? hits : undefined,
      venueKinds,
    })
  }, [home, points, picks, focused, showing, shortcut, busy, favorites, onMapChange, hits, venueKinds])
  useEffect(() => {
    if (!routeAfterPick.current) return
    routeAfterPick.current = false
    if (showing || unavailable || !points[0] || !points[1] || points.some((p) => p?.name === '上次定位'))
      return
    directions(mode, [points[0], points[1]])
  }, [points])
  const demo = results?.[0]?.journey.source === 'demo'
  const merged = results ? choicesWithEvidence(results, extra, history) : []
  const ranked = results
    ? rank(
        merged,
        pref,
        demo ? DEMO_NOW : Date.now(),
        base ? paceForService(merged, base, pace) : undefined,
      )
    : undefined
  // The previous map line is still a useful reference when live predictions have gone stale.
  const capturedBest = useMemo(
    () =>
      savedAt && results ? rank(results, pref, demo ? DEMO_NOW : savedAt).best?.r.journey : undefined,
    [savedAt, results, pref, demo],
  )
  // Hover and keyboard preview are ephemeral. The saved trip changes only on click.
  const [inspectId, setInspectId] = useState<string>()
  const [inspected, setInspected] = useState<string>()
  useEffect(() => {
    if (!inspectId) {
      setInspected(undefined)
      return
    }
    const timer = window.setTimeout(() => setInspected(inspectId), 110)
    return () => window.clearTimeout(timer)
  }, [inspectId])
  const preview =
    ranked?.ordered.find((item) => item.r.journey.id === inspected)?.r.journey ??
    ranked?.best?.r.journey ??
    capturedBest ??
    (savedAt ? ranked?.warnings[0]?.r.journey : undefined)
  // Leaving the list restores the top route, including its original departure.
  // A change in vehicle evidence need not recenter an unchanged route.
  useLayoutEffect(() => {
    if (!showing || !onPreview) return
    onPreview({ journey: preview, lookupId, busy, pins: { points, focused: 1, result: true } })
    return () => onPreview(undefined)
  }, [showing, preview?.id, points, onPreview, lookupId, busy])
  if (ranked || tabQuery) {
    const header = (
      <>
        {demo && contact && !home && (
          <a href={'?view=plan&lang=' + language} className="demoPlannerLink">
            <span>{tr('Demo', '演示')}</span>
            {tr('Plan a real trip', '实际查路')}
            <ChevronRight size={16} />
          </a>
        )}
        {!demo && (
          <button
            className="link backLink"
            onClick={() => {
              invalidate()
              setTabQuery(false)
              setExtra(null)
              setResults(null)
              setPref(saved)
            }}
          >
            <ArrowLeft size={16} /> {tr('Edit start and destination', '编辑起终点')}
          </button>
        )}
        <h3>
          {points[0] && points[1]
            ? endpointLabels(points[0], points[1]).join(' → ')
            : fields.map(short).join(' → ')}
        </h3>
        <TransportTabs
          mode="transit"
          onMode={(next) => {
            if (next === 'transit') return
            const [from, to] = points
            if (!from || !to) return
            invalidate()
            onRoad(
              from,
              to,
              next,
              results
                ? {
                    results,
                    extra,
                    directOnly,
                    pref,
                    lookupId,
                    savedAt,
                    replayedAt,
                    privatePicks: picks.map((p) => p.private),
                    tramOnly,
                    question: pendingQuestion ?? previousTab?.question,
                  }
                : undefined,
            )
          }}
        />
      </>
    )
    if (!ranked)
      return (
        <div className="choiceList" ref={block}>
          {header}
          <p className="roadPending" role="status">
            <LoaderCircle size={17} className="spin" aria-hidden />
            {tr('Finding transit routes…', '正在查询公交路线…')}
          </p>
        </div>
      )
    const { ordered, warnings, best, direct } = ranked
    const hasDirectSearch = extra !== null || directOnly
    const choose = (row: (typeof ordered)[number]) =>
      onPick(
        row.r,
        merged,
        pref,
        directOnly,
        lookupId,
        replayedAt ? (pendingQuestion ?? previousTab?.question) : undefined,
      )
    const limited = directOnly && pref.mode !== 'direct'
    const waiting = pref.mode === 'direct' && !direct
    return (
      <div className="choiceList" ref={block}>
        {header}
        {replayedAt && (
          <p className="replayInfo" role="status">
            {demo
              ? lookupTime(replayedAt, Date.now()) + tr(' searched', '查过')
              : day(replayedAt) + ' ' + time(replayedAt) + tr(' search', ' 的查询')}
            {(pendingQuestion ?? previousTab?.question)
              ? tr(' · Select a service to ask about it', ' · 请先选择要问的班次')
              : !online
                ? tr(' · Saved options, offline', ' · 离线查看原方案')
                : tr(' · Original search', ' · 未重新查路')}
          </p>
        )}
        {(!savedAt || !warnings.length) && (!best || limited || pref.mode === 'direct') && (
          <div className="resultsInfo" aria-live="polite">
            {!best
              ? waiting
                ? tr('No suitable direct service found.', '这次没找到合适的直达车。')
                : tr('No suitable route found.', '这次没有合适的路线。')
              : limited
                ? tr('Only direct services were checked.', '本次只查了直达。')
                : tr('Direct only', '只看直达')}
          </div>
        )}
        {!demo && !online && !replayedAt && (
          <p className="notice" role="status">
            {tr(
              'You’re offline. These are your saved options.',
              '当前离线，保留本次查询结果。联网后可重新查询。',
            )}
          </p>
        )}
        {!demo && online && !replayedAt && !best && !directOnly && !waiting && !warnings.length && (
          <button className="secondary wide" disabled={busy || !online} onClick={() => void query()}>
            {tr('Search again', '再查一次')}
          </button>
        )}
        {!demo && online && !(replayedAt && warnings.length) && (limited || (!best && directOnly)) && (
          <button
            className="secondary wide"
            disabled={busy || !online}
            onClick={() => {
              if (pref.mode === 'direct') setPref({ ...pref, mode: 'fewer' })
              void query(undefined, false)
            }}
          >
            {busy
              ? tr('Searching…', '正在查询…')
              : tr('Include changes in a new search', '重新查含换乘的路线')}
          </button>
        )}
        {waiting && !directOnly && (
          <button
            className="link wide"
            disabled={busy}
            onClick={() => setPref({ ...pref, mode: 'fewer' })}
          >
            {tr('Show routes with changes', '显示含换乘的路线')}
          </button>
        )}
        {error && (
          <p role="alert" className="notice">
            {error}
          </p>
        )}
        {ordered.map((item) => (
          <RouteRow
            key={item.r.journey.id}
            item={item}
            active={base?.id === item.r.journey.id}
            best={ordered.length > 1 && best === item}
            inspect={home ? setInspectId : undefined}
            onClick={() => choose(item)}
          />
        ))}
        {!demo && online && !replayedAt && !hasDirectSearch && !direct && pref.mode !== 'early' && (
          <button
            className="link directRetry"
            disabled={busy || !online}
            onClick={() => void query(undefined, true, true)}
          >
            {busy ? tr('Searching…', '正在查询…') : tr('Search direct only', '单独查一次直达')}
          </button>
        )}
        {warnings.length > 0 && (
          <details className="otherDepartures" open={!best}>
            <summary>
              {tr('Check before travelling (', '需核对的路线（')}
              {warnings.length}
              {tr(')', '）')}
            </summary>
            {warnings.map((item) => (
              <RouteRow
                key={item.r.journey.id}
                item={item}
                active={base?.id === item.r.journey.id}
                onClick={() => choose(item)}
              />
            ))}
          </details>
        )}
        {(replayedAt || (savedAt && !best && !!warnings.length)) && !demo && online && (
          <button
            type="button"
            className="link directRetry"
            disabled={busy}
            onClick={() => void query()}
          >
            {busy
              ? tr('Searching…', '查询中…')
              : tr('Search the same route again', '用原起终点重新查路')}
          </button>
        )}
        <p className="disclosure">
          {demo
            ? tr('Demo times only.', '演示时刻，仅供体验。')
            : lookupId
              ? tr('Melbourne time · Saved to Recent trips.', '墨尔本时间 · 已存到最近行程。')
              : tr('Melbourne time · Choose a route.', '墨尔本时间 · 请选择一条路线。')}
          {pace &&
            merged.some((r) => r.journey.id === base?.id) &&
            tr('Personal pace applies only to this trip.', '仅当前行程按本趟步速估算。')}
        </p>
      </div>
    )
  }
  const hasSelection = fields.some(Boolean) && !destinationFirst
  const boundLabels = points.map(
    (point, i) =>
      favorites.find((item) => item.id === picks[i].favoriteId && samePoint(item.point, point))?.label,
  )
  const savedPicks = suggestions(favorites, points[1 - focused])
  const pair = shortcut.kind === 'pair' ? shortcut : undefined
  const ready = unresolved < 0 || !!pair
  const transport = pair?.mode ?? mode
  const direct = pair?.preference
    ? pair.preference.mode === 'direct'
    : pair?.direct || pref.mode === 'direct'
  // Only combine two reviewed, public terms. Keep private labels local.
  const otherIndex = 1 - unresolved
  const other =
    !demoMode && shortcut.kind === 'address' && !points[otherIndex] && fields[otherIndex]?.trim()
      ? plannerInput(fields[otherIndex], favorites, otherIndex, false)
      : undefined
  const otherTerm =
    other?.kind === 'address' &&
    !other.mode &&
    !other.preference &&
    other.term === fields[otherIndex].trim() &&
    shortcut.kind === 'address' &&
    other.term.toLowerCase() !== shortcut.term.toLowerCase()
      ? other.term
      : undefined
  const items = hints.items
  const hasHints = items.length > 0
  const localGroup = !otherTerm && items.some((item) => item.group)
  const mapChoices = items.filter((item) => item.group && item.venue)
  const exactHint = items.filter(
    (h) =>
      h.kind !== 'recent' &&
      h.kind !== 'saved' &&
      !h.corrected &&
      h.title.toLowerCase() === raw.trim().toLowerCase(),
  )
  function details(point: Point, kind: VenueKind) {
    openPlace({ place: { point, kind }, focused, choose: (i) => select(i, point) })
  }
  function chooseHint(item: Hint) {
    select(focused, item.point, item.favoriteId, item.kind === 'recent')
    if (!fields[1 - focused]) input.current[1 - focused]?.focus({ preventScroll: true })
  }
  const findLabel = otherTerm
    ? tr('Find both places', '查找两个地点')
    : unresolved === 0
      ? tr('Find starting point', '查找起点')
      : tr('Find destination', '查找终点')
  // “莫大” can also be a local abbreviation for Monash. Keep both campuses
  // behind one explicit choice and never redirect a user's matching favorite.
  const monashOption =
    shortcut.kind === 'choose' &&
    shortcut.choices.length === 1 &&
    !shortcut.choices[0].favoriteId &&
    shortcut.choices[0].label === '墨大' &&
    /莫\s*大/.test(raw)
  const showChoices = !find && (unresolved >= 0 || changing) && !busy
  const [homeLabel, schoolLabel] = ['家', '学校'].map((k) =>
    favorites.some((f) => aliasKey(f.label) === k),
  )
  const hint =
    homeLabel && schoolLabel
      ? tr('Address or “from home to school”', '地址或「从家到学校」')
      : schoolLabel
        ? tr('Address or “go to school”', '地址或「我要去学校」')
        : tr('Where to?', '搜索目的地')
  const demoPlaces = landmarks.slice(0, 2)
  const local = demoMode ? demoPlaces : landmarks
  const addresses = demoMode
    ? []
    : recentPlaces.filter(
        (p) => !samePoint(p, points[1 - focused]) && !savedPicks.some((f) => samePoint(f.point, p)),
      )
  const visiblePicks = savedPicks.slice(0, addresses.length ? 2 : 3)
  const recentOptions = allPicks ? [] : addresses.slice(0, Math.min(2, 3 - visiblePicks.length))
  const examples = (allPicks ? [] : local)
    .filter((p) => !recentOptions.some((r) => samePoint(r, p)))
    .filter((p) => !samePoint(p, points[1 - focused]) && !savedPicks.some((f) => samePoint(p, f.point)))
    .slice(0, 3 - visiblePicks.length - recentOptions.length)
  function applyOptions(next?: TravelMode, direct?: boolean, choice?: DirectionChoice) {
    if (next) setMode(next)
    if (choice) setPref((old) => ({ ...old, ...choice }))
    else if (direct) setPref((old) => ({ ...old, mode: 'direct' }))
  }
  function acceptPair(start: PlaceCandidate, end: PlaceCandidate, selected = transport): [Point, Point] {
    invalidate()
    const stops: [Point, Point] = [start.point, end.point]
    const tags = [start, end].map(({ favoriteId }) => ({ private: !!favoriteId, favoriteId }))
    const names = stops.map((p) => p.name)
    // Opening a road preview can unmount this editor before the draft effect runs.
    if (draft && selected !== 'transit') {
      draft.current = {
        fields: names,
        points: stops,
        privatePicks: tags.map((tag) => tag.private),
        focused,
        pref,
        saved,
        mode: selected,
      }
    }
    setPicks(tags)
    confirmDestination(end.point, end.favoriteId)
    setSpokenFields([false, false])
    setPoints(stops)
    setFields(names)
    setChanging(false)
    setAllPicks(false)
    input.current[focused]?.blur()
    return stops
  }
  function choosePlace(candidate: PlaceCandidate) {
    if (shortcut.kind !== 'choose') return
    if (shortcut.choosingOrigin) {
      setPickedStart(candidate)
      return
    }
    applyOptions(shortcut.mode, shortcut.direct, shortcut.preference)
    if (shortcut.start) {
      acceptPair(shortcut.start, candidate)
      routeAfterPick.current = true
    } else select(unresolved, candidate.point, candidate.favoriteId)
  }
  function chooseMatch(point: Point) {
    const next = pendingMatches.current
    if (shortcut.kind === 'address') applyOptions(shortcut.mode, shortcut.direct, shortcut.preference)
    select(focused, point)
    if (next && next.index !== focused && fields[next.index].trim() === next.term) {
      setHits(next.matches)
      setError(next.error ?? '')
    }
  }
  function directions(
    next: TravelMode,
    stops: [Point, Point],
    choice?: DirectionChoice,
    onlyDirect = false,
  ) {
    const [a, b] = stops
    if (samePoint(a, b))
      return setError(tr('Choose two places farther apart.', '起点和终点太近，请选择不同地点'))
    const requested = { ...pref, ...choice }
    if (onlyDirect && !choice) requested.mode = 'direct'
    setMode(next)
    setPref(requested)
    if (next !== 'transit') return onRoad(a, b, next)
    void query(undefined, requested.mode === 'direct', false, stops, requested)
  }
  function changeTransport(next: TravelMode) {
    if (busy && (next === mode || !ready)) return
    invalidate(true)
    setMode(next)
    if (unavailable || !ready) return
    const [a, b] = pair ? acceptPair(pair.origin, pair.destination, next) : points
    if (a && b) directions(next, [a, b], pair?.preference, !!pair?.direct)
  }
  function submit(confirmed = false) {
    if (busy) return
    // Enter accepts a unique literal place. A category opens the same public
    // candidates on the map without a second geocoder or location request.
    if (!confirmed && !otherTerm && exactHint.length === 1) return chooseHint(exactHint[0])
    if (localGroup) {
      invalidate()
      setVenueKinds(mapChoices.map((h) => h.venue!))
      setHits(mapChoices.map((h) => h.point))
      return
    }
    if (shortcut.kind === 'point') {
      // Keep typed coordinates paired with a private saved point local until a mode tap.
      if (confirmed) select(unresolved, shortcut.point, undefined, false, !picks[1 - unresolved].private)
      return
    }
    if (shortcut.kind === 'resume') {
      // A resume opens the stored preview without a new request.
      if (onResume) onResume(raw)
      else setError(tr('No route to resume yet.', '还没有可恢复的路线。'))
      return
    }
    if (shortcut.kind === 'unbound') return onManagePlaces?.(shortcut.label)
    if (shortcut.kind === 'place')
      return select(unresolved, shortcut.place.point, shortcut.place.id, false, confirmed)
    if (!confirmed && unresolved < 0 && !pair) return changeTransport(mode)
    // A rider can submit an explicitly typed, single public address using
    // the search key. Keep voice, compound commands and pairs behind review.
    if (!confirmed) {
      if (
        shortcut.kind !== 'address' ||
        unavailable ||
        demoMode ||
        spokenFields[unresolved] ||
        otherTerm ||
        raw.trim() !== shortcut.term ||
        hits?.length
      ) {
        block.current
          ?.querySelector<HTMLButtonElement>(
            'form .primary.wide, form .transportTabs [aria-pressed="true"]',
          )
          ?.focus()
        return
      }
    }
    if (unavailable) return
    if (shortcut.kind === 'address')
      return void query({ index: unresolved, term: shortcut.term, other: otherTerm })
    if (ready) changeTransport(transport)
  }
  const needsLocation = points.some((p) => p?.name === '上次定位')
  return (
    <div
      className={
        'planner' + (destinationFirst ? ' pickDestination' : '') + (hasHints ? ' hasHints' : '')
      }
      ref={block}
    >
      {needsLocation && (
        <div className="planHead">
          <strong>{tr('Check the original locations', '核对上次的起终点')}</strong>
        </div>
      )}
      {unavailable && (
        <div className="networkHint" role="status">
          <span>
            {!online
              ? tr('Offline · You can still view saved trips.', '当前离线，可回看已保存的行程。')
              : tr('Offline demo · Online search is disabled.', '当前为离线体验版，在线查路未配置。')}
          </span>
          <button className="link" onClick={onDemo}>
            {tr('Try the demo', '体验演示')}
          </button>
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="inputBlock">
          {fields.map((f, i) =>
            destinationFirst && !i ? null : (
              <div
                className={
                  'endpoint ' + (focused === i ? 'target ' : '') + (points[i] ? 'resolved' : '')
                }
                key={i}
              >
                <label>
                  {destinationFirst ? (
                    <Search size={20} aria-hidden />
                  ) : (
                    <span className={'placeDot ' + (i ? 'dest' : '')} />
                  )}
                  <span className="fieldValue">
                    {points[i] && (
                      <span aria-hidden>
                        {boundLabels[i] && <em>{savedLabel(boundLabels[i])} · </em>}
                        {displayName(f)}
                        {points[i]?.detail && <small>{points[i]?.detail}</small>}
                      </span>
                    )}
                    <input
                      ref={(el) => {
                        input.current[i] = el
                      }}
                      name={i ? 'destination' : 'origin'}
                      placeholder={
                        destinationFirst
                          ? hint
                          : i
                            ? tr('To · Address or place', '终点 · 地址或地点')
                            : tr('From · Address or place', '起点 · 地址或地点')
                      }
                      enterKeyHint={spokenFields[i] || otherTerm ? 'next' : 'search'}
                      autoComplete="off"
                      aria-autocomplete="list"
                      aria-controls={hasHints && focused === i ? 'tripkeep-places' : undefined}
                      aria-activedescendant={
                        hasHints && focused === i && hints.active >= 0
                          ? 'hint-' + hints.active
                          : undefined
                      }
                      aria-label={i ? tr('Destination', '终点') : tr('Start', '起点')}
                      aria-description={(i === 1 && numberPrompt) || points[i]?.detail}
                      value={points[i] ? displayName(f) : f}
                      onFocus={(e) => {
                        if (focused !== i) invalidate()
                        setFocused(i)
                        setChanging(true)
                        e.target.select()
                      }}
                      onChange={(e) => typeInField(i, e.currentTarget)}
                      onKeyDown={(e) => {
                        if (hasHints && i === focused && hints.keyboard(e, chooseHint)) return
                        if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
                        e.preventDefault()
                        submit()
                      }}
                    />
                  </span>
                </label>
                {!f && focused === i && !busy && (
                  <div className="plannerVoice">
                    <VoiceControl
                      mixed={mixedSpeech}
                      waveform={!demoMode && !!contact && !!home}
                      hints={favorites.map((item) => item.label)}
                      onListening={preparePlaceSearch}
                      onText={(value) => dictateField(i, value)}
                    />
                  </div>
                )}
                {f && (
                  <button
                    type="button"
                    className="clearPoint"
                    aria-label={i ? tr('Clear destination', '清除终点') : tr('Clear start', '清除起点')}
                    onClick={() => clear(i)}
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
            ),
          )}
          {hasSelection && (points.some(Boolean) || fields.every(Boolean)) && (
            <button
              type="button"
              className="swap"
              aria-label={tr('Swap start and destination', '交换起终点')}
              onClick={swap}
            >
              <ArrowDownUp size={18} />
            </button>
          )}
        </div>
        {hasHints && (
          <PlaceHints
            items={items}
            prompt={numberPrompt}
            active={hints.active}
            origin={origin}
            select={chooseHint}
            details={(h) => h.venue && details(h.point, h.venue)}
            showGroup={localGroup ? () => submit(true) : undefined}
          />
        )}
        {needsLocation && !hasHints && (
          <p className="oldLocation">
            {tr(
              'Previous location is where you searched last time. Select the start and tap My location to update it.',
              '“上次定位”是原来查路的位置。要从现在的位置出发，请选中起点后重新定位。',
            )}
          </p>
        )}
        {!hits?.length && !busy && shortcut.kind === 'place' && (
          <div className="branchMatch">
            <button
              className="listItem placeRow matchedPlace placeCandidate"
              type="button"
              onClick={() => submit(true)}
            >
              <PlaceIcon label={shortcut.place.label} />
              <span>
                {savedLabel(shortcut.place.label)}
                <small>{placeName(shortcut.place.point)}</small>
              </span>
              {!demoMode && <Distance origin={origin} point={shortcut.place.point} />}
              <ChevronRight size={16} />
            </button>
            {!demoMode && <PublicInfo point={shortcut.place.point} show={details} />}
          </div>
        )}
        {!busy && shortcut.kind === 'choose' && (
          <div className="placeChoices">
            <p role="status">
              {shortcut.choosingOrigin
                ? tr('Choose a start', '请选择起点')
                : shortcut.start
                  ? tr('From ', '从') +
                    placeLabel(shortcut.start) +
                    tr(' · Choose a destination', '出发，请选择终点')
                  : shortcut.choices.length === 1 && /读音|拼写/u.test(shortcut.choices[0].reason)
                    ? tr('Did you mean “', '你是说「') +
                      placeLabel(shortcut.choices[0]) +
                      tr('”?', '」吗？')
                    : tr('Confirm ', '请确认') +
                      (unresolved === 1 ? tr('destination', '终点') : tr('start', '起点'))}
            </p>
            {shortcut.choices.map((candidate, i) => (
              <div className="branchMatch" key={candidate.favoriteId ?? i}>
                <button
                  className="listItem placeRow placeCandidate"
                  type="button"
                  onClick={() => choosePlace(candidate)}
                >
                  {candidate.favoriteId ? (
                    <PlaceIcon label={candidate.label} />
                  ) : (
                    <MapPin size={18} aria-hidden />
                  )}
                  <span>
                    <b>
                      {placeLabel(candidate)}
                      {candidate.point.name.includes(' · ') &&
                      !candidate.label
                        .toLowerCase()
                        .includes(candidate.point.name.split(' · ').at(-1)!.toLowerCase())
                        ? ' · ' + candidate.point.name.split(' · ').at(-1)
                        : ''}
                    </b>
                    {candidate.reason !== '本地地名' && (
                      <em>
                        {matchReason(candidate.reason)}
                        {candidate.favoriteId &&
                          recentIds?.includes(candidate.favoriteId) &&
                          tr(' · Recent', ' · 近期选过')}
                      </em>
                    )}
                    {(!english ||
                      candidate.favoriteId ||
                      !candidate.point.name.includes(' · ') ||
                      candidate.point.detail) && <small>{placeName(candidate.point)}</small>}
                  </span>
                  {!demoMode && <Distance origin={origin} point={candidate.point} />}
                  <ChevronRight size={16} aria-hidden />
                </button>
                {!demoMode && !shortcut.start && !shortcut.choosingOrigin && (
                  <PublicInfo point={candidate.point} show={details} />
                )}
              </div>
            ))}
            <button
              className="link"
              type="button"
              onClick={() => {
                invalidate()
                if (shortcut.choices[0]?.street) {
                  edit(unresolved, shortcut.choices[0].street, true)
                  focusNext(unresolved, true)
                  return
                }
                if (monashOption)
                  return edit(unresolved, raw.replace(/莫\s*大/, '莫纳什大学'), spokenFields[unresolved])
                input.current[unresolved]?.focus()
                input.current[unresolved]?.select()
              }}
            >
              {shortcut.choices[0]?.street
                ? tr('Find an address on ', '查找街道地址 · ') + shortcut.choices[0].street
                : monashOption
                  ? tr('View Monash campuses', '查看莫纳什大学校区')
                  : tr('Edit request', '修改输入')}
            </button>
          </div>
        )}
        {shortcut.kind === 'question' &&
          (onAsk ? (
            <button type="button" className="listItem matchedPlace" onClick={() => onAsk(shortcut.text)}>
              <History size={18} aria-hidden />
              {tr('Ask about last trip', '问上一趟')}
              <ChevronRight size={16} aria-hidden />
            </button>
          ) : (
            <p className="disclosure" role="status">
              {tr('Open a transit trip to ask about it.', '请先打开一趟公交行程，再询问这趟车。')}
            </p>
          ))}
        {shortcut.kind === 'resume' && (
          <button type="submit" className="listItem matchedPlace">
            <History size={18} />
            {tr('Resume last trip', '继续上次路线')}
          </button>
        )}
        {shortcut.kind === 'pair' && (
          <p className="pairPreview" role="status">
            <b>
              {placeLabel(shortcut.origin)} → {placeLabel(shortcut.destination)}
              {transport === 'transit' && shortcut.preference && ' · ' + modes[shortcut.preference.mode]}
            </b>
            <span>
              {placeName(shortcut.origin.point)} → {placeName(shortcut.destination.point)}
            </span>
          </p>
        )}
        {shortcut.kind === 'unbound' &&
          (onManagePlaces ? (
            <button className="link bindShortcut" type="submit">
              {tr('Set ', '设置「')}
              {savedLabel(shortcut.label)}
              {tr(' address', '」的地址')}
            </button>
          ) : (
            <p className="disclosure" role="status">
              {tr('First set this in Saved places · ', '请先在主菜单的「常用地点」设置「')}
              {savedLabel(shortcut.label)}
              {tr('.', '」。')}
            </p>
          ))}
        {shortcut.kind === 'help' && !hasHints && !hits?.length && (
          <p className="disclosure" role="status">
            {shortcut.message}
          </p>
        )}
        {!demoMode &&
          !destinationFirst &&
          !unavailable &&
          !find &&
          (!points[focused] || needsLocation) &&
          !hits?.length && (
            <div className="locatorRow">
              <button type="button" className="link" onClick={myLocation} disabled={busy}>
                <LocateFixed size={17} />
                {focused === 0
                  ? points[1] && mode === 'transit'
                    ? tr('Plan from my location', '从当前位置查路线')
                    : tr('Start at my location', '从当前位置出发')
                  : tr('Use my location as destination', '把当前位置设为终点')}
              </button>
            </div>
          )}
        {!destinationFirst && (ready || (!find && !hits?.length && !busy)) && (
          <TransportTabs mode={transport} onMode={changeTransport} />
        )}
        {ready && busy && (
          <p className="roadPending" role="status">
            <LoaderCircle size={17} className="spin" aria-hidden />
            {tr('Finding transit routes…', '正在查询公交路线…')}
          </p>
        )}
        {ready &&
          !busy &&
          !unavailable &&
          !changing &&
          (!error || (direct && transport === 'transit')) && (
            <p className="modeNote">
              {tramOnly
                ? tr('Choose Transit for trams only.', '点公交只查电车。')
                : direct && transport === 'transit'
                  ? tr('Choose Transit for direct services.', '点公交只查直达。')
                  : tr('Choose a travel mode for directions.', '选择出行方式查看路线。')}
            </p>
          )}
        {!hits?.length &&
          !unavailable &&
          !demoMode &&
          shortcut.kind === 'address' &&
          (!hasHints || otherTerm) && (
            <p role="status" className="lookupConsent">
              {tr('Search Transitous for “', '向 Transitous 查询「')}
              <b>
                {otherTerm
                  ? (unresolved === 0 ? [shortcut.term, otherTerm] : [otherTerm, shortcut.term]).join(
                      tr('” and “', '」和「'),
                    )
                  : shortcut.term}
              </b>
              {tr('”', '」')}
            </p>
          )}
        {!ready &&
          !localGroup &&
          !hits?.length &&
          (shortcut.kind === 'point' || (!unavailable && (shortcut.kind === 'address' || busy))) && (
            <button
              type="button"
              aria-label={hasHints ? findLabel : undefined}
              onClick={() => submit(true)}
              className="primary wide"
              disabled={busy}
            >
              {busy ? <LoaderCircle size={18} className="spin" /> : <Search size={18} />}
              {busy ? (
                tr('Searching…', '正在查询…')
              ) : hasHints && !otherTerm ? (
                <span>
                  {tr('Search Transitous for “', '向 Transitous 查询「')}
                  {raw.trim()}
                  {tr('”', '」')}
                </span>
              ) : (
                findLabel
              )}
            </button>
          )}
      </form>
      {error && (
        <div role="alert" className="notice">
          {error}
          {ready && !unavailable && (
            <button
              type="button"
              className="link retryDirections"
              onClick={() => changeTransport(transport)}
            >
              {tr('Retry', '重试')}
            </button>
          )}
        </div>
      )}
      {hits?.length ? (
        <>
          <h4 className="matchHeading">
            <span>
              {tr('Choose a ', '请选择')}
              {target}
            </span>
            {!demoMode && <small>{relativeTo(origin)}</small>}
          </h4>
          {hits.map((p, i) => (
            <div className={venueKinds?.[i] ? 'hintLine hasProfile' : 'matchLine'} key={i}>
              <button className="listItem" type="button" onClick={() => chooseMatch(p)}>
                <span aria-hidden className="matchNumber">
                  {i + 1}
                </span>
                <span>
                  {displayName(p.name)}
                  <small>{p.detail || [p.lat.toFixed(4), p.lon.toFixed(4)].join(', ')}</small>
                </span>
                {!demoMode && <Distance origin={origin} point={p} />}
                {!venueKinds?.[i] && <ChevronRight />}
              </button>
              {venueKinds?.[i] && (
                <InfoButton hint={{ point: p }} onShow={() => details(p, venueKinds[i])} />
              )}
            </div>
          ))}
          <button
            className="link backLink"
            onClick={() => {
              invalidate()
              input.current[focused]?.focus()
            }}
          >
            <ArrowLeft size={15} />
            {tr('Edit ', '重新输入')}
            {target}
          </button>
        </>
      ) : (
        <>
          {showChoices && (
            <section className="shortcuts">
              <div className="quickHead">
                <h4>
                  {demoMode
                    ? tr('Demo places', '演示地点')
                    : recentOptions.length
                      ? tr('Select ', '选择') + target
                      : destinationFirst
                        ? visiblePicks.length
                          ? examples.length
                            ? tr('Choose a destination', '选择目的地')
                            : tr('Saved places', '常用地点')
                          : tr('Melbourne landmarks', '墨尔本地标')
                        : tr('Select ', '选择') + target}
                </h4>
                {savedPicks.length > visiblePicks.length && (
                  <button className="link" type="button" onClick={() => setAllPicks(!allPicks)}>
                    {allPicks ? tr('Show less', '收起') : tr('All saved places', '全部收藏')}
                  </button>
                )}
              </div>
              <div className="quickList">
                {(allPicks ? savedPicks : visiblePicks).map((f) => (
                  <button
                    key={f.id}
                    className="listItem placeRow"
                    onClick={() => select(focused, f.point, f.id)}
                  >
                    <PlaceIcon label={f.label} />
                    <span>
                      {savedLabel(f.label)}
                      <small>{placeName(f.point)}</small>
                    </span>
                    <ChevronRight size={16} />
                  </button>
                ))}
                {recentOptions.map((p) => (
                  <button
                    key={'recent-' + p.lat + '-' + p.lon}
                    className="listItem recentAddress"
                    aria-description={tr('Recent places', '最近用过的地址')}
                    onClick={() => select(focused, p, undefined, true)}
                  >
                    <History size={17} aria-hidden />
                    <span>
                      {displayName(p.name)}
                      {p.detail && <small>{p.detail}</small>}
                    </span>
                    <small aria-hidden>{tr('Recent', '最近')}</small>
                  </button>
                ))}
                {examples.map((p) => {
                  const Icon = p.name.endsWith('Station') ? TrainFront : Building2
                  return (
                    <button key={p.name} className="listItem" onClick={() => select(focused, p)}>
                      <Icon size={17} />
                      <span>{displayName(p.name)}</span>
                      <ChevronRight size={16} />
                    </button>
                  )
                })}
              </div>
            </section>
          )}
          {demoMode ? (
            <p className="disclosure">
              {tr(
                'Demo route · Southern Cross → University of Melbourne',
                '演示路线仅支持 Southern Cross → 墨尔本大学',
              )}
            </p>
          ) : (
            !unavailable &&
            shortcut.kind !== 'address' && (
              <p className="disclosure">
                {tr('Routes stay on this device. Search sends locations to', '路线存本机 · 查询时向')}{' '}
                <a href="https://transitous.org/privacy/" target="_blank" rel="noreferrer">
                  Transitous
                </a>{' '}
                {tr('', '发送地点。')}
                {contact && (
                  <>
                    {' '}
                    ·{' '}
                    <a href={contact} target="_blank" rel="noreferrer">
                      {tr('Contact', '联系')}
                    </a>
                  </>
                )}
              </p>
            )
          )}
        </>
      )}
    </div>
  )
}
