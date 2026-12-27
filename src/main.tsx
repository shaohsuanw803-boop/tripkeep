import type { CatPick, MapPick } from './catDestination.ts'
import type { ChooseIdea } from './CatIdeas.tsx'
import { PlaceViewer } from './PlaceViewer.tsx'
import { tr } from './language.ts'
import { choicesWithEvidence } from './candidates.ts'
import { time } from './utils.ts'
import { GRACE_MS } from './retention.ts'
import { stashForDemo, takeAfterDemo } from './drafts.ts'
import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/manrope/index.css'
import { Search, X, ChevronUp, ChevronLeft, ArrowRight } from 'lucide-react'
import FavoritePlaces from './FavoritePlaces.tsx'
import {
  headlineLookup,
  recentAddresses,
  type Lookup,
  type LookupDraft,
  type CaptureLookup,
} from './lookup.ts'
import { MapControls, AppMenu, ResumeTrip, ResumeLookup } from './MapControls.tsx'
import MapView from './MapView.tsx'
import { Settings, type Scenario } from './Settings.tsx'
import { useFeatures, useSpeechAlerts, useRealtime, useReplay } from './useRealtime.ts'
import { type Provider } from './cloudContract.ts'
import { WaitHint } from './WaitingPanel.tsx'
import { lineLabel } from './live.ts'
import { demoMode, switchMode, waitDemo } from './scope.ts'
import { samePoint } from './shortcuts.ts'
import { ambiguousPlaces, endpointLabels } from './places.ts'
import { CatAvatar } from './CatAvatar.tsx'
import { centre, type SearchOrigin } from './searchOrigin.ts'
import { Planner, contact, type Draft, type MapSearch } from './Planner.tsx'
import Itinerary from './Itinerary.tsx'
import { useAlerts } from './useAlerts.ts'
import { assess } from './risk.ts'
import { demoResults, DEMO_NOW, demoChanges } from './demo.ts'
import { useRefresh } from './useRefresh.ts'
import type { Journey, Point, Change, Result } from './types.ts'
import * as store from './store.ts'
import { defaultPreference, serviceName, type Preference } from './ranking.ts'
import { Recent } from './Recent.tsx'
import { TripStatus } from './TripStatus.tsx'
import { usePace, PaceConsent, deletePace } from './Pace.tsx'
import { useLibrary } from './useLibrary.ts'
import './style.css'
import './english.css'
import './custom.css'
import './passenger.css'
import './simple.css'
import './map-first.css'
import { useRoadPreview, RoadSummary, type TransitView } from './RoadPreview.tsx'
import type { RoadMode } from './road.ts'
import type { Favorite } from './favorites.ts'
import { AskTrip } from './AskTrip.tsx'
import { runAgent, goalFrom } from './agent.ts'
import type { AgentHost } from './AgentCard.tsx'
import { Guide, MiniIsland } from './Guide.tsx'
import './v2.css'
import './lookup.css'
import './companion.css'
import './live-planner.css'

type Panel =
  | 'guide'
  | 'question'
  | 'repeat'
  | 'menu'
  | 'favorites'
  | 'history'
  | 'settings'
  | 'pace'
  | 'search'
  | 'results'
  | 'clear'
  | 'switch'
type Session = store.Library
const demos = demoResults()
// A shareable view affects the first screen only. Keep ordinary recovery on reload.
const entryURL = new URL(window.location.href)
const entry = entryURL.searchParams.get('view') ?? entryURL.hash.slice(1)
const openSettings = entry === 'settings' && !demoMode
const livePlanner = entry === 'plan' && !demoMode && !!contact
const tramExample = entry === 'tram' || entry === 'tram58'
const publicTram = tramExample && !demoMode && !!contact
const showMap =
  livePlanner ||
  entry === 'map' ||
  tramExample ||
  entry === 'menu' ||
  entry === 'history' ||
  openSettings
// Public examples stay local until a mode is chosen. No location or cloud access.
function publicStopDraft(preference: Preference): Draft {
  const points =
    entry === 'tram58'
      ? [
          { name: 'Flagstaff Station/William St #7', lat: -37.81203, lon: 144.95651 },
          { name: 'Melbourne Zoo/Royal Park #26', lat: -37.78243, lon: 144.94925 },
        ]
      : [
          {
            name: tr('Melbourne Central · Stop 8', 'Melbourne Central · 8 号站牌'),
            lat: -37.8098,
            lon: 144.96388,
          },
          {
            name: tr('Melbourne University · Stop 1', 'Melbourne University · 1 号站牌'),
            lat: -37.79882,
            lon: 144.96423,
          },
        ]
  return {
    tramTrial: true,
    fields: points.map((p) => p.name),
    points,
    focused: 1,
    pref: preference,
    saved: preference,
    mode: 'transit',
  }
}
if (showMap || entry === 'sample') {
  entryURL.searchParams.delete('view')
  entryURL.hash = ''
  window.history.replaceState(null, '', entryURL)
}
const titles: Record<Panel, string> = {
  guide: tr('Ask Tripkeep', '小途助手'),
  question: tr('Ask about this trip', '问这趟'),
  history: tr('Recent trips', '最近行程'),
  settings: tr('Settings & privacy', '设置与隐私'),
  pace: tr('Walking pace', '本次步速授权'),
  repeat: tr('Plan again', '重新查路'),
  menu: 'Tripkeep',
  favorites: tr('Saved places', '常用地点'),
  search: tr('Edit route', '编辑路线'),
  results: tr('Choose a route', '选择路线'),
  clear: demoMode ? tr('Clear demo trips?', '清空演示行程？') : tr('Clear all trips?', '清空全部行程？'),
  switch: tr('Switch trip alerts?', '切换行程提醒？'),
}

function Sheet({
  page,
  close,
  children,
}: {
  page: Panel
  close: () => void
  children: React.ReactNode
}) {
  const el = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = el.current
    if (!d) return
    d.showModal()
    // Keep both ends of the recommendation inside the visible part of the map.
    const parent = d.parentElement
    const observer = new ResizeObserver(([entry]) => {
      parent?.style.setProperty('--sheet-height', entry.contentRect.height + 'px')
    })
    observer.observe(d)
    return () => {
      observer.disconnect()
      parent?.style.removeProperty('--sheet-height')
      d.close()
    }
  }, [])
  if (page === 'guide' || page === 'question')
    return (
      <MiniIsland title={titles[page]} close={close} trip={page === 'question'}>
        {children}
      </MiniIsland>
    )
  return (
    <dialog
      aria-labelledby="dialogTitle"
      ref={el}
      className={'sheet-' + page}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="sheetInner">
        <div className="dialogTitle">
          <h2 id="dialogTitle">
            {page === 'menu' && <img src="./green-cat.svg" alt="" width="30" height="30" />}
            {titles[page]}
            {page === 'menu' && <small>Melbourne</small>}
          </h2>
          <button aria-label={tr('Close', '关闭')} className="iconBtn" onClick={close}>
            <X size={20} />
          </button>
        </div>
        <div className="sheetBody">{children}</div>
      </div>
    </dialog>
  )
}

type Replay = { row: Lookup; draft: Extract<LookupDraft, { mode: 'transit' }>; question?: string }
function App({
  initial,
  failed,
  demoStarted,
}: {
  initial: Session
  failed: boolean
  demoStarted: boolean
}) {
  const { lib, warning, failure, commit, sync } = useLibrary(initial, failed)
  const { history, followed, favorites, lookups } = lib
  const latest = headlineLookup(lib)
  const places = React.useMemo(() => recentAddresses(lib), [lib])
  const hasEntries = !!(history.length || lookups.length)
  const [replay, setReplay] = useState<Replay>()
  const [demoList, setDemoList] = useState<string | undefined>(
    demoStarted || entry === 'sample'
      ? initial.lookups.find((r) => r.mode === 'transit' && !r.detour)?.id
      : undefined,
  )
  const [lostPreview, setLostPreview] = useState(false)
  // Reserve order at request start. A response may arrive after a newer tab or a clear.
  const capture = React.useCallback<CaptureLookup>(
    (detour) => {
      const reservation = store.beginLookup().catch(() => undefined)
      return async (draft, signal) => {
        const id = await reservation
        if (signal.aborted) return
        try {
          if (!id) throw new Error('storage')
          if (!(await store.saveLookup(id, draft, Date.now(), detour))) return
          await sync(true)
          setLostPreview(false)
          return id
        } catch {
          setLostPreview(true)
          failure()
        }
      }
    },
    [sync, failure],
  )
  const [missingLabel, setMissingLabel] = useState('')
  const showFavorites = (label = '') => {
    setMissingLabel(label)
    setPage('favorites')
  }
  const [restored] = useState(() => takeAfterDemo(initial.selected?.id))
  const [selected, setJ] = useState<Journey | undefined>(
    showMap || restored.exploring || headlineLookup(initial) ? undefined : initial.selected,
  )
  const [recovered, setRecovered] = useState(!!selected && !waitDemo)
  const [editing, setEditing] = useState(
    livePlanner || publicTram || (!selected && !showMap && !!restored.query),
  )
  const home = !selected
  const [searchOrigin, setSearchOrigin] = useState<SearchOrigin>(centre)
  const { road, showRoad, closeRoad, restoreRoad } = useRoadPreview(demoMode, capture)
  // Set exclusively by clicking Transit on a road preview. Restoring a trip
  // from storage or typing into the editor never triggers a mode request.
  const [transitSwitch, setTransitSwitch] = useState<TransitView | 'query'>()
  useEffect(() => {
    if (transitSwitch) setTransitSwitch(undefined)
  }, [transitSwitch])
  const [guideRevision, newGuide] = useState(0)
  const [guideText, setGuideText] = useState<string>()
  // The planner consumes this once into component state. Never persist the raw utterance.
  useEffect(() => {
    if (guideText) setGuideText(undefined)
  }, [guideText])
  const [question, setQuestion] = useState('')
  const [confirmedIndex, setConfirmedIndex] = useState<number>()
  const [ai, setAi] = useState<Provider>()
  const [mixedSpeech, setMixedSpeech] = useState(false)
  const speech = useSpeechAlerts()
  const landing = home && !editing && !road
  const previewMap = React.useMemo<MapSearch | undefined>(
    () =>
      road
        ? {
            points: road.result ? [road.result.from, road.result.to] : [road.from, road.to],
            focused: 1,
            result: true,
          }
        : undefined,
    [road],
  )
  // Trip-only hooks are dormant until a route has actually been opened.
  const j = selected ?? demos[0].journey
  const ambiguous = React.useMemo(() => ambiguousPlaces([...history, ...lookups]), [history, lookups])
  const [fromLabel, toLabel] = endpointLabels(j.from, j.to, ambiguous)
  const newDraft = useRef<Draft | undefined>(
    livePlanner ? undefined : publicTram ? publicStopDraft(initial.preference) : restored.query,
  )
  const editDraft = useRef<Draft | undefined>(restored.edit)
  const [editSignal, startEditing] = useState(0)
  const expectedFollow = useRef<string | null>(null)
  const past = history.map((journey) => {
    const { changes, checkedAt } = lib.meta[journey.id]
    return { journey, changes, checkedAt }
  })
  function enterDemo(view?: 'history') {
    if (!demoMode)
      stashForDemo({
        owner: lib.selected?.id,
        exploring: home,
        query: newDraft.current,
        edit: editDraft.current,
      })
    switchMode(!demoMode, demoMode ? undefined : (view ?? 'sample'))
  }
  const [mapPick, setMapPick] = useState<MapPick>()
  const [searchMap, setSearchMap] = useState<MapSearch>()
  // Drawing a recommendation must not open, save or follow it.
  const [suggestion, setSuggestion] = useState<{
    journey?: Journey
    pins: MapSearch
    lookupId?: string
    busy?: boolean
  }>()
  const serial = useRef(0)
  const [page, setPage] = useState<Panel | undefined>(
    openSettings
      ? 'settings'
      : entry === 'history'
        ? 'history'
        : entry === 'menu'
          ? 'menu'
          : demoMode &&
              !selected &&
              !showMap &&
              (demoStarted || entry === 'sample' || !initial.lookups.length)
            ? 'results'
            : undefined,
  )
  const [pref, setPref] = useState<Preference>(initial.preference)
  const [choices, setChoices] = useState<Result[]>(demoMode ? demos : [])
  const [directBatch, setDirectBatch] = useState(false)
  const [ask, setAsk] = useState(false)
  const [pending, setPending] = useState(false)
  const [fallback, setFallback] = useState<Record<string, Change[]>>({})
  const [online, setOnline] = useState(navigator.onLine)
  const [visible, setVisible] = useState(!document.hidden)
  const [tick, setTick] = useState(Date.now()),
    [focus, setFocus] = useState<Point>(),
    [mapExpanded, setMapExpanded] = useState(false)
  const [toast, setToast] = useState('')
  const close = () => {
    setPage(undefined)
    setConfirmedIndex(undefined)
  }
  const session = usePace(message, failure, close)
  const { pace: currentPace, measuring, allowed, resetPace } = session
  const seen = useRef(new Set<string>())
  const timer = useRef<number | undefined>(undefined)
  const scroll = useRef<HTMLDivElement>(null)
  const dragStart = useRef<number | undefined>(undefined)
  const ignoreClick = useRef(false)
  useEffect(() => {
    scroll.current?.scrollTo({ top: 0 })
  }, [currentPace])
  const playback = useReplay(
    j,
    waitDemo && !home && j.id === demos[0].journey.id,
    visible && !page && !road,
  )
  const demo = demoMode,
    now = demo
      ? (playback?.now ?? (j.replaces ? DEMO_NOW + 26 * 60_000 : DEMO_NOW))
      : Math.max(tick, Date.now())
  const active = !home && j.id === followed,
    meta = home ? undefined : lib.meta[j.id]
  const features = useFeatures(!demo && online && (page === 'settings' || active || !!ai || mixedSpeech))
  const useMixed = !demo && online && mixedSpeech && features.speech === 'qianwen-cn'
  const { refreshNow, busy, cancel } = useRefresh(
    j,
    online,
    !!contact,
    sync,
    message,
    failure,
    !demo && active && features.victoria && !road && visible,
  )
  useEffect(() => {
    if (!active || page || road) speech.stop()
  }, [active, page, road, j.id])
  const replaced = j.replaces ? history.find((old) => old.id === j.replaces) : undefined
  function withUpdates(r: Result): Result {
    const c = fallback[r.journey.id] ?? lib.meta[r.journey.id]?.changes
    return {
      journey: r.journey,
      changes: c?.length || (c && r.journey.source === 'live') ? c : r.changes,
    }
  }
  const options = choicesWithEvidence(choices.map(withUpdates), null, past)
  const changes =
    playback?.changes ??
    withUpdates({ journey: j, changes: demo ? demoChanges(j, 'normal') : [] }).changes
  const monitor = useRealtime(
    j,
    !demo && features.victoria && active && !road,
    visible,
    online,
    sync,
    changes,
    now,
  )
  const first = changes[0]
  const scenario: Scenario =
    first?.status === 'cancelled'
      ? 'cancel'
      : first?.status === 'skipped'
        ? 'skipped'
        : first?.start !== undefined && first.start > j.legs[first.index].start
          ? 'delay'
          : 'normal'
  const followedJourney = history.find((h) => h.id === followed)
  const prev = useRef(lib)
  function message(t: string) {
    clearTimeout(timer.current)
    setToast(t)
    timer.current = window.setTimeout(() => setToast(''), 4200)
  }
  useEffect(() => {
    const online = () => setOnline(navigator.onLine)
    window.addEventListener('online', online)
    window.addEventListener('offline', online)
    const onShow = () => {
      setVisible(!document.hidden)
      setTick(Date.now())
    }
    document.addEventListener('visibilitychange', onShow)
    const clock = window.setInterval(() => setTick(Date.now()), 15000)
    return () => {
      window.removeEventListener('online', online)
      window.removeEventListener('offline', online)
      document.removeEventListener('visibilitychange', onShow)
      clearInterval(clock)
      clearTimeout(timer.current)
    }
  }, [])
  // A background tab can delete a trip. Drop any pending refresh and all old candidates.
  useEffect(() => {
    const gone = prev.current.lookups.filter((r) => !lookups.some((n) => n.id === r.id))
    if (gone.some((r) => r.id === demoList)) setDemoList(undefined)
    if (road?.lookupId && gone.some((r) => r.id === road.lookupId)) {
      closeRoad()
      if (home) {
        setEditing(false)
        setReplay(undefined)
        setSearchMap(undefined)
        newDraft.current = undefined
      }
    }
    // A same-page re-query replaces its older snapshot while the planner is busy.
    if (!road && !suggestion?.busy && gone.some((row) => row.id === suggestion?.lookupId)) {
      setReplay(undefined)
      setEditing(false)
      setSearchMap(undefined)
      setSuggestion(undefined)
      newDraft.current = undefined
      if (page === 'results' || page === 'search' || page === 'repeat') close()
    }
    const removed = prev.current.history.filter((h) => !lib.meta[h.id])
    prev.current = lib
    if (!removed.length) return
    for (const h of removed) seen.current.delete(h.id)
    setFallback({})
    setPage((p) => (p === 'results' ? undefined : p))
    if (!home && removed.some((h) => h.id === j.id)) {
      closeRoad()
      setQuestion('')
      cancelPending()
      resetPace()
      setAsk(false)
      setFocus(undefined)
      const next = lib.selected
      editDraft.current = undefined
      newDraft.current = undefined
      setSearchMap(undefined)
      setDirectBatch(false)
      setJ(next)
      setEditing(false)
      setRecovered(!!next)
      setChoices(demo ? demos : [])
      setMapExpanded(false)
      scroll.current?.scrollTo(0, 0)
      setPage((p) => (p === 'history' || p === 'settings' ? p : undefined))
    } else if (!demo) setChoices((old) => old.filter((r) => !removed.some((h) => r.journey.id === h.id)))
  }, [lib])
  function cancelPending() {
    cancel()
    clearTimeout(timer.current)
    setToast('')
  }
  function navigate(next: Journey, all?: Result[], preference?: Preference, direct?: boolean) {
    cancelPending()
    closeRoad()
    setQuestion('')
    if (home || next.id !== j.id) {
      resetPace()
      setAsk(false)
      setFocus(undefined)
    }
    newDraft.current = undefined
    editDraft.current = undefined
    setSearchMap(undefined)
    setMapPick(undefined)
    setJ(next)
    setReplay(undefined)
    setDemoList(undefined)
    setEditing(false)
    setRecovered(false)
    setMapExpanded(false)
    if (direct !== undefined) setDirectBatch(direct)
    else if (next.source === 'demo' || !choices.some((c) => c.journey.id === next.id))
      setDirectBatch(false)
    if (all) setChoices(all)
    else if (next.source === 'demo') setChoices(demos)
    else if (!choices.some((c) => c.journey.id === next.id)) setChoices([])
    if (preference) setPref(preference)
    scroll.current?.scrollTo(0, 0)
    close()
  }
  async function pick(
    r: Result,
    all?: Result[],
    preference?: Preference,
    direct?: boolean,
    lookupId?: string,
    askText?: string,
    requiredId?: string,
  ) {
    if (requiredId === r.journey.id || (!requiredId && lib.meta[r.journey.id]))
      return openHistory(r.journey, all, preference, direct, askText, lookupId)
    const intent = ++serial.current
    try {
      const record = await store.remember(r.journey, r.changes, Date.now(), lookupId, requiredId)
      if (intent !== serial.current) return
      const list = all ?? choices
      const next = list
        .map((item) =>
          item.journey.id === r.journey.id ? { journey: record.journey, changes: record.changes } : item,
        )
        .filter((item, i, items) => items.findIndex((o) => o.journey.id === item.journey.id) === i)
      navigate(record.journey, next, preference, direct)
      if (askText) {
        setQuestion(askText)
        setPage('question')
      }
      await sync(true)
    } catch (error) {
      if (error instanceof store.LookupGone) {
        backToMap()
        message(tr('This search was removed. Search again.', '这条查询已移除，请重新查路。'))
        await sync().catch(failure)
        return
      }
      if (intent !== serial.current) return
      failure()
      navigate(r.journey, all, preference, direct)
      setFallback((old) => ({ ...old, [r.journey.id]: r.changes }))
    }
  }
  async function openHistory(
    h: Journey,
    all?: Result[],
    preference?: Preference,
    direct?: boolean,
    askText?: string,
    lookupId?: string,
  ) {
    const intent = ++serial.current
    try {
      if (!(await store.selectExisting(h.id, lookupId))) {
        await sync()
        close()
        message(tr('This trip is no longer saved.', '这趟行程已被清理'))
        return
      }
      await sync(true)
    } catch {
      failure()
    }
    if (intent === serial.current) {
      navigate(h, all, preference, direct)
      setRecovered(!all)
      if (askText) {
        setQuestion(askText)
        setPage('question')
      }
    }
  }
  function backToMap() {
    ++serial.current
    setReplay(undefined)
    setDemoList(undefined)
    setSuggestion(undefined)
    closeRoad()
    setQuestion('')
    cancelPending()
    resetPace()
    setAsk(false)
    setFocus(undefined)
    setMapExpanded(false)
    setMapPick(undefined)
    setSearchMap(undefined)
    newDraft.current = undefined
    editDraft.current = undefined
    setChoices(demo ? demos : [])
    setDirectBatch(false)
    setJ(undefined)
    setEditing(false)
    startEditing(0)
    setRecovered(false)
    close()
  }

  async function openLookup(row: Lookup, question?: string, loaded?: LookupDraft) {
    const intent = ++serial.current
    try {
      const data = loaded ?? (await store.loadLookup(row.id))
      if (intent !== serial.current) return
      if (!data) {
        close()
        await sync(true)
        message(tr('This search was removed. Search again.', '这条查询已移除，可重新查路。'))
        return
      }
      if (data.mode === 'transit') {
        backToMap()
        setReplay({ row, draft: data, question })
        setEditing(true)
      } else {
        if (!row.detour || row.detour !== selected?.id) backToMap()
        else close()
        setFocus(undefined)
        setMapExpanded(false)
        restoreRoad(data.route, row)
      }
    } catch {
      failure()
      close()
      message(tr('Couldn’t load recent searches.', '暂时无法读取查询记录。'))
    }
  }
  async function resumeLatest(raw: string) {
    const goal = goalFrom(raw, favorites)
    if (goal?.type !== 'resume') return
    const ticket = ++serial.current
    const result = await runAgent(goal, agent.env)
    if (ticket !== serial.current) return
    if (result.kind === 'notice') message(result.message)
    if (result.kind === 'lookup' || result.kind === 'trip') agent.open(result)
  }
  function askAboutTrip(text: string, at?: number) {
    setConfirmedIndex(at)
    if (selected) {
      setQuestion(text)
      setPage('question')
    } else if (latest?.mode === 'transit') void openLookup(latest, text)
    else if (latest) {
      close()
      message(
        tr(
          'Your last route was walking or driving. Choose a transit trip from Recent trips.',
          '上次是步行或驾车路线。请在最近行程中选一趟公交。',
        ),
      )
    } else if (history[0]) void openHistory(history[0], undefined, undefined, undefined, text)
    else {
      close()
      message(
        tr(
          'Open a transit trip to ask about platforms or changes.',
          '先打开一趟公交行程，再问站台或换乘。',
        ),
      )
    }
  }

  function prepareRoute(text: string) {
    newGuide((v) => v + 1)
    // Fill an editable draft only. No requests for a location or an address are sent here.
    if (selected) {
      editDraft.current = undefined
      setConfirmedIndex(undefined)
      setGuideText(text)
      setPage('search')
      return
    }
    newDraft.current = undefined
    setReplay(undefined)
    setGuideText(text)
    setSearchMap(undefined)
    setMapPick(undefined)
    setMapExpanded(false)
    startEditing(0)
    setEditing(true)
    close()
  }

  function confirmFavorite(f: Favorite) {
    if (lib.recentEnabled) void commit(store.confirmFavorite(f.id, undefined, f)).catch(failure)
  }
  function previewRoad(from: Point, to: Point, mode: RoadMode, transit?: TransitView) {
    if (!demo && (!online || !contact)) {
      close()
      message(
        online
          ? tr(
              'Online routing is unavailable in this build. Try the demo.',
              '此版本尚未开启在线查路，请先体验演示。',
            )
          : tr('Connect to plan a walk or drive.', '当前离线，联网后可查道路路线。'),
      )
      return
    }
    ++serial.current
    cancelPending()
    setFocus(undefined)
    setMapExpanded(false)
    setMapPick(undefined)
    showRoad(from, to, mode, selected?.id, transit)
    close()
  }
  function leaveRoad(toTransit = false) {
    if (!road) return
    const savedDraft = (home ? newDraft : editDraft).current
    const prior = road.transit
    const liveTab = !prior?.lookupId || lookups.some((row) => row.id === prior.lookupId)
    if (toTransit) setTransitSwitch(prior && liveTab ? prior : 'query')
    const points = [road.from, road.to]
    const draft: Draft = {
      fields: [road.from.name, road.to.name],
      privatePicks: points.map(
        (p, i) =>
          !!prior?.privatePicks[i] ||
          favorites.some((f) => samePoint(f.point, p)) ||
          !!savedDraft?.points.some((prior, i) => savedDraft.privatePicks?.[i] && samePoint(prior, p)),
      ),
      points,
      focused: 1,
      pref: prior?.pref ?? lib.preference,
      saved: lib.preference,
      tramTrial: prior?.tramOnly,
      mode: toTransit ? 'transit' : road.mode,
    }
    setMapExpanded(false)
    setFocus(undefined)
    closeRoad()
    if (home) {
      startEditing(0)
      setReplay(undefined)
      newDraft.current = draft
      setEditing(true)
      // Only the planner should expose pins after applying its privacy rules.
      setSearchMap(undefined)
    } else if (toTransit) {
      editDraft.current = draft
      setPage('search')
    } else {
      editDraft.current = undefined
    }
  }
  useEffect(() => {
    if (!road || page) return
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') leaveRoad()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [road, page, selected, lib.preference])

  function startSearch() {
    if (!demo && !contact) enterDemo()
    else {
      close()
      setMapExpanded(false)
      setEditing(true)
      startEditing((v) => v + 1)
    }
  }

  function pickFromGuide(guide: CatPick) {
    // Use the same mounted editor as a map tap. It owns the selected
    // start, mode and any privacy flags associated with that start.
    setEditing(true)
    setMapExpanded(false)
    setMapPick({ guide })
    close()
  }

  const chooseIdea: ChooseIdea = (point, index, mode) => {
    if (home && !road && !replay && !searchMap?.result) {
      return pickFromGuide({ candidate: { point, label: point.name, reason: 'guide' }, index, mode })
    }
    // From a trip, open a fresh editable draft. Never reuse a historical
    // location as today's starting point.
    const points = index === 1 ? [undefined, point] : [point, undefined]
    const draft: Draft = {
      points,
      fields: points.map((p) => p?.name ?? ''),
      focused: 1 - index,
      mode,
      pref: lib.preference,
      saved: lib.preference,
    }
    if (road) closeRoad()
    setConfirmedIndex(undefined)
    setMapExpanded(false)
    if (!home) {
      editDraft.current = draft
      setPage('search')
      return
    }
    newDraft.current = draft
    newGuide((v) => v + 1)
    startEditing(0)
    setReplay(undefined)
    setSearchMap(undefined)
    setEditing(true)
    close()
  }

  function pickOnMap(point: Point, index?: number) {
    if (!contact && !demo) return startSearch()
    setEditing(true)
    setMapPick({ point, index })
    setMapExpanded(false)
  }

  async function savePreference(p: Preference) {
    try {
      await commit(store.savePreference(p))
      setPref(p)
    } catch {
      failure()
      message(tr('Couldn’t save your preference.', '默认偏好未保存'))
    }
  }
  function setUpdates(data: Change[]) {
    const id = j.id
    setFallback((old) => ({ ...old, [id]: data }))
    const job = meta ? store.updateTrip(id, { changes: data }) : store.remember(j, data)
    void commit(job)
      .then(() =>
        setFallback((old) => {
          if (old[id] !== data) return old
          const next = { ...old }
          delete next[id]
          return next
        }),
      )
      .catch(failure)
  }
  const assessment = assess(j, changes, now, currentPace, demo ? undefined : meta?.lastArrival)
  const severity = assessment.level
  const lookup = demo || (online && contact) ? 'ready' : online ? 'disabled' : 'offline'
  const canRecheck =
    !home && !demo && now < Math.max(j.legs.at(-1)!.end, meta?.lastArrival ?? 0) + GRACE_MS
  const suppressCurrent = useAlerts(
    j,
    changes,
    now,
    assessment,
    active,
    visible && !page && !road,
    message,
    speech.speak,
    !!playback,
  )
  useEffect(() => {
    if (active && severity === 'ended' && !canRecheck) {
      void commit(store.follow(undefined, j.id)).catch(failure)
    }
    if (severity === 'ended' && allowed) resetPace()
  }, [active, severity, allowed, j.id, canRecheck])
  async function toggleFollow() {
    if (pending) return
    if (!active && followedJourney && page !== 'switch') {
      expectedFollow.current = followedJourney.id
      setPage('switch')
      return
    }
    if (page === 'switch' && expectedFollow.current !== (followed ?? null)) {
      close()
      message(tr('The trip you follow changed. Please confirm again.', '提醒中的行程已改变，请重新确认'))
      return
    }
    setPending(true)
    try {
      if (!active && !meta && warning) throw new Error('storage unavailable')
      if (
        !(await store.follow(
          active ? undefined : j.id,
          active ? j.id : page === 'switch' ? expectedFollow.current : null,
        ))
      ) {
        await sync()
        message(tr('This trip changed. Please confirm again.', '行程已更改，请重新确认'))
        close()
        return
      }
      suppressCurrent()
      await sync(true)
      setAsk(!active && !seen.current.has(j.id) && !allowed)
      seen.current.add(j.id)
      if (active) message(tr('Alerts are off for this trip.', '已关闭这趟提醒'))
      close()
    } catch {
      failure()
      message(tr('Couldn’t update alerts. Check local storage.', '未能更改提醒，请检查本机存储'))
      close()
    } finally {
      setPending(false)
    }
  }
  async function startSample() {
    if (!demo) return
    const signal = new AbortController()
    const id = await capture()(
      { mode: 'transit', routes: demos, preference: lib.preference, directBatch: false },
      signal.signal,
    )
    setDemoList(id)
    setChoices(demos)
    setPage('results')
  }
  async function clearTrips() {
    try {
      ++serial.current
      closeRoad()
      setReplay(undefined)
      setDemoList(undefined)
      await commit(store.clearTrips())
      seen.current.clear()
      resetPace()
      setAsk(false)
      cancelPending()
      setJ(undefined)
      setRecovered(false)
      setEditing(false)
      newDraft.current = undefined
      editDraft.current = undefined
      setSearchMap(undefined)
      setMapExpanded(false)
      setDirectBatch(false)
      setChoices(demo ? demos : [])
      setFocus(undefined)
      setFallback({})
      message(
        demo
          ? tr('Demo trips cleared.', '已清空演示行程')
          : tr('Recent trips cleared.', '已清空最近行程'),
      )
    } catch {
      failure()
      message(
        tr('Couldn’t delete. Check browser storage permissions.', '删除失败，请检查浏览器存储权限'),
      )
    }
    close()
  }

  const agent: AgentHost = {
    victoria: !demo && features.victoria && active,
    ai: !demo && ai === features.ai ? ai : undefined,
    mixedSpeech: useMixed,
    route: prepareRoute,
    onward: (r) => {
      if (selected && r.journey.replaces === selected.id) void pick(r, [], undefined, false)
    },
    env: {
      now,
      clock: demo ? undefined : Date.now,
      online,
      current: selected ? { journey: selected, changes } : past[0],
      currentViewOrder: lib.meta[selected?.id ?? past[0]?.journey.id]?.viewOrder,
      authorized:
        selected && allowed && currentPace ? { id: selected.id, pace: currentPace } : undefined,
      latest: selected ? undefined : latest,
      lookups: lib.companion ? [...lookups, lib.companion] : lookups,
      originals: past,
      candidates: selected ? options : [],
      favorites,
      preference: lib.preference,
      read: store.loadLookup,
    },
    canQuery: !demo && !!contact,
    active: selected?.id,
    capture,
    open(d) {
      if (d.kind === 'lookup') return void openLookup(d.row, d.question, d.draft)
      if (selected?.id === d.trip.id && d.question) {
        setConfirmedIndex(undefined)
        setQuestion(d.question)
        setPage('question')
        return
      }
      void openHistory(d.trip, undefined, undefined, undefined, d.question)
    },
    pick(d) {
      const { routes, lookupId, directBatch } = d.batch
      // A prior service may be returned with a new ID. Require the original to
      // still exist in the same transaction that merges fresh service evidence.
      void pick(d.best.r, routes, d.preference, !!directBatch, lookupId, undefined, d.savedId)
    },
  }
  const inResults = !!suggestion && (page === 'results' || page === 'search' || page === 'repeat')
  return (
    <PlaceViewer
      mixed={useMixed}
      library={{
        favorites,
        save: async (label, p) => {
          await commit(store.saveFavorite(label, p))
        },
      }}
    >
      <div
        className={
          'app ' +
          (mapExpanded ? 'expanded ' : '') +
          (home ? 'home ' : '') +
          (road ? 'showRoad ' : '') +
          (landing ? 'landing ' : '') +
          (demo ? 'demoMode' : '')
        }
      >
        <main>
          <div className="mapRegion">
            {!inResults && (
              <MapControls
                landing={landing}
                online={online}
                demo={demo}
                sandbox={!demo && !contact}
                editing={home && !landing && !road && !searchMap?.result}
                liveAvailable={!!contact}
                demoTime={time(now)}
                hasTrips={hasEntries && !page}
                road={!!road}
                onGuide={() => setPage('guide')}
                onBack={road ? () => leaveRoad() : backToMap}
                onSearch={startSearch}
                history={() => setPage('history')}
                menu={() => setPage('menu')}
              />
            )}
            <MapView
              onReference={setSearchOrigin}
              journey={road ? undefined : suggestion ? suggestion.journey : selected}
              road={road?.result}
              labels={home || road || suggestion ? undefined : [fromLabel, toLabel]}
              focus={road || suggestion ? undefined : focus}
              locate={message}
              search={previewMap ?? suggestion?.pins ?? (home ? searchMap : undefined)}
              landing={landing && !suggestion}
              previewOnly={demo || !contact}
              expanded={mapExpanded}
              unfocus={() => setFocus(undefined)}
              onPick={pickOnMap}
            />
            {inResults && (suggestion?.journey || demo) && (
              <div className={'recommendationPin' + (demo ? ' demoEntry' : '')}>
                {demo ? tr('Demo · ', '演示 · ') : ''}
                {suggestion?.journey
                  ? time(suggestion.journey.legs[0].start) +
                    tr(' · Suggested ', ' 出发 · 推荐') +
                    serviceName(suggestion.journey)
                  : tr('No suggested routes', '暂无推荐路线')}
              </div>
            )}
            {landing && (
              <div className="mapSignature">
                <img src="./mark.svg" width="21" height="21" alt="" />
                Tripkeep
              </div>
            )}
            {landing && (warning || lostPreview) && (
              <p className="mapWarning" role="status">
                {tr(
                  'Storage unavailable. This route won’t be restored after closing.',
                  '无法使用本机存储，关闭后无法恢复路线。',
                )}
              </p>
            )}
            {landing && !page && latest && !latest.dismissed && (
              <ResumeLookup
                row={latest}
                now={tick}
                open={() => void openLookup(latest)}
                hide={() => void commit(store.hideLookup(latest.id)).catch(failure)}
              />
            )}
            {landing && !page && !latest && past[0] && (
              <ResumeTrip
                item={past[0]}
                ambiguous={ambiguous}
                now={now}
                open={() => openHistory(past[0].journey)}
                history={() => setPage('history')}
              />
            )}
          </div>
          {!landing && (
            <aside>
              <button
                className="handle"
                onPointerDown={(e) => {
                  ignoreClick.current = false
                  dragStart.current = e.clientY
                  e.currentTarget.setPointerCapture(e.pointerId)
                }}
                onPointerCancel={() => {
                  dragStart.current = undefined
                }}
                onPointerUp={(e) => {
                  if (dragStart.current === undefined) return
                  const dy = e.clientY - dragStart.current
                  dragStart.current = undefined
                  if (Math.abs(dy) < 18) return
                  ignoreClick.current = true
                  if (dy < 0) setFocus(undefined)
                  setMapExpanded(dy > 0)
                }}
                aria-label={
                  mapExpanded
                    ? road
                      ? tr('Expand route', '展开路线')
                      : home
                        ? tr('Expand search', '展开查询')
                        : tr('Back to trip', '返回行程')
                    : tr('Expand map', '展开地图')
                }
                onClick={(event) => {
                  if (event.detail && ignoreClick.current) {
                    ignoreClick.current = false
                    return
                  }
                  if (mapExpanded) setFocus(undefined)
                  setMapExpanded((v) => !v)
                }}
              >
                {mapExpanded && (!home || road) ? (
                  <span className="backToSteps">
                    <ChevronUp size={16} />
                    {road ? tr('Expand route', '展开路线') : tr('Back to trip', '返回行程')}
                  </span>
                ) : (
                  <i />
                )}
              </button>
              {road ? (
                <RoadSummary
                  road={road}
                  demo={demo}
                  hasOriginal={!!selected}
                  onBack={() => leaveRoad()}
                  onTransit={() => leaveRoad(true)}
                  onRoad={(m) => previewRoad(road.from, road.to, m, road.transit)}
                />
              ) : home ? (
                <>
                  {mapExpanded && (
                    <button className="homeExpand" onClick={() => setMapExpanded(false)}>
                      <Search size={17} />
                      {tr('Keep planning', '继续查路线')}
                    </button>
                  )}
                  <div className="plannerScroll">
                    {warning && (
                      <p className="notice">
                        {tr(
                          'Browser storage unavailable. You may lose this route on closing.',
                          '浏览器存储不可用，无法保证重开后恢复。',
                        )}
                      </p>
                    )}
                    <Planner
                      key={replay?.row.id ?? 'lookup' + guideRevision}
                      capture={capture}
                      recentPlaces={places}
                      restoredLookup={replay?.row}
                      pendingQuestion={replay?.question}
                      recentIds={lib.recentEnabled ? lib.recentIds : undefined}
                      onConfirmFavorite={confirmFavorite}
                      onAsk={selected || hasEntries ? askAboutTrip : undefined}
                      onRoad={previewRoad}
                      transitSwitch={transitSwitch}
                      mapOrigin={searchOrigin}
                      home
                      startFirst={livePlanner && !editSignal && !mapPick}
                      utterance={guideText}
                      draft={newDraft}
                      history={past}
                      editSignal={editSignal}
                      online={online}
                      mapPick={mapPick}
                      mixedSpeech={useMixed}
                      onMapChange={setSearchMap}
                      onPreview={setSuggestion}
                      onMapHandled={() => setMapPick(undefined)}
                      initial={replay ? 'results' : 'search'}
                      choices={replay?.draft.routes ?? (demo ? options : [])}
                      directBatch={replay?.draft.directBatch ?? false}
                      onDemo={() => enterDemo()}
                      favorites={favorites}
                      onManagePlaces={home ? showFavorites : undefined}
                      onResume={hasEntries ? resumeLatest : undefined}
                      onPick={pick}
                      current={replay?.draft.preference ?? pref}
                      saved={lib.preference}
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="searchWrap">
                    <button
                      className="tripAddress"
                      onClick={() =>
                        setPage(options.length ? 'results' : severity === 'ended' ? 'repeat' : 'search')
                      }
                      aria-label={
                        options.length
                          ? tr('Back to results', '返回查询结果')
                          : severity === 'ended'
                            ? tr('Plan again', '重新查路')
                            : tr('Edit route', '编辑路线')
                      }
                      title={
                        options.length
                          ? tr('Back to results', '返回查询结果')
                          : tr('Edit route', '编辑路线')
                      }
                      aria-description={fromLabel + tr(' to ', ' 到 ') + toLabel}
                    >
                      {options.length > 0 && <ChevronLeft className="returnResults" size={18} />}
                      <span title={fromLabel}>{fromLabel}</span>
                      <ArrowRight size={15} />
                      <span title={toLabel}>{toLabel}</span>
                      {!options.length && <Search size={16} />}
                    </button>
                    <button
                      type="button"
                      className="askThis"
                      aria-label={tr('Ask about this trip', '问这趟')}
                      aria-haspopup="dialog"
                      title={tr('Ask Tripkeep about this service', '问小途这趟车')}
                      onClick={() => askAboutTrip('')}
                    >
                      <CatAvatar size={29} />
                      <span>{tr('Ask', '问这趟')}</span>
                    </button>
                  </div>
                  <div className="scroll" ref={scroll}>
                    {warning && (
                      <p className="notice">
                        {tr(
                          'Browser storage unavailable. You may lose this route on closing.',
                          '浏览器存储不可用，无法保证重开后恢复。',
                        )}
                      </p>
                    )}
                    <Itinerary
                      key={j.id}
                      j={j}
                      changes={changes}
                      now={now}
                      pace={currentPace}
                      showPace={() => {
                        setAsk(false)
                        seen.current.add(j.id)
                        setPage('pace')
                      }}
                      measuring={measuring}
                      onFocus={(p) => {
                        setFocus({ ...p })
                        setMapExpanded(true)
                      }}
                      risk={assessment}
                      lookup={lookup}
                      active={active}
                      checking={page === 'question'}
                      monitor={playback ? tr('Demo trip', '演示行程') : monitor}
                      waiting={
                        <>
                          {replaced && (
                            <div className="originalLink">
                              <button
                                type="button"
                                className="backToPlan"
                                onClick={() => void openHistory(replaced)}
                              >
                                <ChevronLeft size={16} />
                                {tr('Original trip', '返回原行程')}
                              </button>
                              {followed === replaced.id && (
                                <span role="status">
                                  {tr('Alerts paused here', '原行程提醒已暂停')}
                                </span>
                              )}
                            </div>
                          )}
                          {active && visible && !road && !page && (demo || (!!contact && online)) && (
                            <WaitHint
                              key={j.id}
                              j={j}
                              changes={changes}
                              now={now}
                              onCheck={(i) =>
                                askAboutTrip(
                                  tr('Still waiting for ', '我还在等 ') + lineLabel(j.legs[i]),
                                  i,
                                )
                              }
                            />
                          )}
                        </>
                      }
                      toggle={toggleFollow}
                      ask={ask}
                      skip={() => {
                        setAsk(false)
                        resetPace()
                      }}
                      fallbackAction={
                        (options.length > 1 || lookup === 'ready') &&
                        ['miss', 'cancelled', 'skipped'].includes(severity)
                          ? {
                              label:
                                options.length > 1
                                  ? tr('Other services', '查看其他车次')
                                  : tr('Plan again', '重新查路'),
                              open: () => setPage(options.length > 1 ? 'results' : 'repeat'),
                            }
                          : undefined
                      }
                      recovered={recovered && !!meta && !warning}
                      savedLabel={
                        warning
                          ? tr('This tab only', '仅此窗口')
                          : meta?.pinned
                            ? tr('Kept on device', '本机已保留')
                            : recovered
                              ? ''
                              : meta
                                ? tr('Saved', '已自动保存')
                                : tr('Saving…', '保存中…')
                      }
                      status={
                        <TripStatus
                          j={j}
                          changes={changes}
                          now={now}
                          refresh={refreshNow}
                          busy={busy}
                          ended={severity === 'ended'}
                          canRecheck={canRecheck}
                          lookup={lookup}
                        />
                      }
                    />
                  </div>
                </>
              )}
            </aside>
          )}
        </main>

        {page && (
          <Sheet key={page} page={page} close={close}>
            {page === 'guide' && (
              <Guide
                origin={searchOrigin}
                chooseIdea={chooseIdea}
                agent={agent}
                onRoute={prepareRoute}
                onPick={home && !road && !replay && !searchMap?.result ? pickFromGuide : undefined}
              />
            )}
            {page === 'question' && selected && (
              <>
                <AskTrip
                  origin={searchOrigin}
                  chooseIdea={chooseIdea}
                  agent={agent}
                  key={selected.id + question}
                  journey={selected}
                  changes={changes}
                  now={now}
                  pace={currentPace}
                  protectedUntil={demo ? undefined : meta?.lastArrival}
                  onWalk={(a, b) => previewRoad(a, b, 'walk')}
                  onRefresh={() => void refreshNow()}
                  busy={busy}
                  demo={demo}
                  initialQuestion={question}
                  confirmedIndex={confirmedIndex}
                />
                {toast && (
                  <p role="status" className="questionNote">
                    {toast}
                  </p>
                )}
              </>
            )}
            {(page === 'repeat' || page === 'search' || page === 'results') && (
              <Planner
                capture={capture}
                recentPlaces={places}
                freshListId={page === 'results' && !selected ? demoList : undefined}
                onPreview={setSuggestion}
                recentIds={lib.recentEnabled ? lib.recentIds : undefined}
                onConfirmFavorite={confirmFavorite}
                onAsk={selected || hasEntries ? askAboutTrip : undefined}
                onRoad={previewRoad}
                transitSwitch={transitSwitch}
                mapOrigin={searchOrigin}
                pace={currentPace}
                base={selected}
                history={past}
                utterance={guideText}
                mixedSpeech={useMixed}
                draft={page === 'repeat' ? undefined : editDraft}
                online={online}
                choices={options}
                directBatch={directBatch}
                initial={page === 'results' ? 'results' : 'search'}
                current={pref}
                saved={lib.preference}
                onPick={pick}
                onDemo={() => enterDemo()}
                favorites={favorites}
                onManagePlaces={home ? showFavorites : undefined}
                onResume={hasEntries ? resumeLatest : undefined}
              />
            )}
            {page === 'menu' && (
              <AppMenu
                demo={demo}
                history={() => setPage('history')}
                settings={() => setPage('settings')}
                changeMode={() => enterDemo()}
                favorites={() => showFavorites()}
              />
            )}
            {page === 'favorites' && (
              <FavoritePlaces
                favorites={favorites}
                demo={demo}
                online={!!contact && online}
                initialLabel={missingLabel}
                recent={[...(searchMap?.points ?? []), ...places]}
                save={async (label, p, old) => {
                  await commit(store.saveFavorite(label, p, old))
                  if (missingLabel) close()
                }}
                remove={(old) => commit(store.deleteFavorite(old))}
              />
            )}
            {page === 'history' && (
              <Recent
                library={lib}
                ambiguous={ambiguous}
                selected={selected?.id}
                demo={demo}
                onStart={demo ? () => void startSample() : startSearch}
                onSample={() => enterDemo('history')}
                onLookup={(row) => void openLookup(row)}
                onOpen={openHistory}
                onPin={(id, pinned, allowExpired) =>
                  commit(store.updateTrip(id, { pinned, allowExpired }))
                }
                onDelete={(ids, pins) => commit(store.forgetTrips(ids, pins))}
                onMode={(mode, approved) => commit(store.setCleanup(mode, approved))}
              />
            )}
            {page === 'switch' && (
              <>
                <p>
                  {tr('Move alerts to ', '改为提醒')} {serviceName(j)}{' '}
                  {tr(' and turn them off for ', '后，将关闭')}{' '}
                  {followedJourney ? serviceName(followedJourney) : tr('the previous trip', '上一趟')}{' '}
                  {tr('. You can still view both trips.', '的提醒。两条原路线都能回看。')}
                </p>
                <button className="primary wide" onClick={toggleFollow}>
                  {tr('Follow this trip', '切换到这趟')}
                </button>
                <button className="secondary wide" onClick={close}>
                  {tr('Keep existing alerts', '继续提醒原行程')}
                </button>
              </>
            )}
            {page === 'clear' && (
              <>
                <p>
                  {demo
                    ? tr(
                        'Only sample trips and alerts will be cleared.',
                        '仅删除演示行程和模拟提醒。实际行程不受影响。',
                      )
                    : tr(
                        'This removes your trips on this device, including trips you kept, and stops all alerts. You can delete your saved walking pace separately in Settings.',
                        '这会删除本机所有实际行程，包括已保留的路线，并关闭行程提醒。平均步速可在设置中单独删除。',
                      )}
                </p>
                <button className="primary wide danger" onClick={clearTrips}>
                  {tr('Clear trips', '确认清空')}
                </button>
                <button className="secondary wide" onClick={close}>
                  {tr('Cancel', '取消')}
                </button>
              </>
            )}
            {page === 'pace' && (
              <PaceConsent session={session} demo={demo} ended={severity === 'ended'} />
            )}
            {page === 'settings' && (
              <Settings
                features={features}
                ai={features.ai === ai ? ai : undefined}
                setAi={setAi}
                mixedSpeech={useMixed}
                setMixedSpeech={setMixedSpeech}
                speech={speech}
                replay={
                  playback && active
                    ? () => {
                        cancelPending()
                        playback.restart()
                        close()
                      }
                    : undefined
                }
                recentEnabled={lib.recentEnabled}
                setRecent={(enabled) => {
                  void commit(store.setRecentEnabled(enabled)).catch(failure)
                }}
                saved={lib.preference}
                save={savePreference}
                onHistory={() => setPage('history')}
                onPace={() => setPage('pace')}
                onClear={() => setPage('clear')}
                onDeletePace={async () => {
                  resetPace()
                  try {
                    await deletePace()
                    message(tr('Saved walking pace deleted.', '本机平均步速已删除'))
                  } catch {
                    failure()
                    message(
                      tr(
                        'Couldn’t delete. Check browser storage permissions.',
                        '删除失败，请检查浏览器存储权限',
                      ),
                    )
                  }
                  close()
                }}
                hasTrip={!home}
                hasHistory={hasEntries}
                scenario={scenario}
                simulate={(s) => {
                  setUpdates(demoChanges(j, s))
                  scroll.current?.scrollTo({ top: 0, behavior: 'smooth' })
                  close()
                }}
              />
            )}
          </Sheet>
        )}
        {toast && !page && (
          <div className="toast" role="alert">
            <span>{toast}</span>
            <button aria-label={tr('Dismiss', '关闭提示')} onClick={() => setToast('')}>
              <X size={16} />
            </button>
          </div>
        )}
      </div>
    </PlaceViewer>
  )
}

async function mount() {
  let initial: Session = {
      history: [],
      unreadable: 0,
      lookups: [],
      companion: undefined,
      favorites: [],
      recentEnabled: false,
      recentIds: [],
      meta: {},
      cleanup: 'daily',
      preference: defaultPreference,
      followed: undefined,
      selected: undefined,
      expired: [],
    },
    failed = false,
    demoStarted = false
  try {
    initial = await store.library()
    if (waitDemo) {
      const sample = demos[0]
      await store.remember(sample.journey, sample.changes)
      await store.follow(sample.journey.id)
      initial = await store.library()
    }
    // The empty history link is an explicit request for a sample. A plain reload
    // after clearing demo data must leave the empty history alone.
    const exampleRequested = entry === 'history' || entry === 'sample'
    if (
      demoMode &&
      (!showMap || exampleRequested) &&
      !initial.selected &&
      !initial.lookups.length &&
      ((await store.firstDemoList()) || exampleRequested)
    ) {
      const id = await store.beginLookup()
      demoStarted = await store.saveLookup(id, {
        mode: 'transit',
        routes: demos,
        preference: initial.preference,
        directBatch: false,
      })
      initial = await store.library()
    }
  } catch {
    failed = true
  }
  createRoot(document.getElementById('root')!).render(
    <App initial={initial} failed={failed} demoStarted={demoStarted} />,
  )
}
void mount()
