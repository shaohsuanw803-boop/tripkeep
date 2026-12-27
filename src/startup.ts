import { takeAfterDemo } from './drafts.ts'
import { tr } from './language.ts'
import { headlineLookup } from './lookup.ts'
import type { Draft } from './Planner.tsx'
import { defaultPreference, type Preference } from './ranking.ts'
import { demoMode, waitDemo } from './scope.ts'
import * as store from './store.ts'
import type { Result } from './types.ts'

// Public examples stay local until a mode is chosen. No location or cloud access.
function publicStopDraft(entry: string, preference: Preference): Draft {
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

// A deep link overrides the first screen only. Never request a new route or
// the user's location when opening a stored preview or consuming a link.
export async function startSession(demos: Result[], configured: boolean) {
  const entryURL = new URL(window.location.href)
  const entry = entryURL.searchParams.get('view') ?? entryURL.hash.slice(1)
  const openSettings = entry === 'settings' && !demoMode
  const livePlanner = entry === 'plan' && !demoMode && configured
  const tramExample = entry === 'tram' || entry === 'tram58'
  const publicTram = tramExample && !demoMode && configured
  const showMap =
    livePlanner ||
    entry === 'map' ||
    tramExample ||
    entry === 'menu' ||
    entry === 'history' ||
    openSettings

  if (showMap || entry === 'sample') {
    entryURL.searchParams.delete('view')
    entryURL.hash = ''
    window.history.replaceState(null, '', entryURL)
  }

  let initial: store.Library = {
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

  const restored = takeAfterDemo(initial.selected?.id)
  const selected =
    showMap || restored.exploring || headlineLookup(initial) ? undefined : initial.selected
  const page = openSettings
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
          : undefined
  const demoList =
    demoStarted || entry === 'sample'
      ? initial.lookups.find((r) => r.mode === 'transit' && !r.detour)?.id
      : undefined
  return {
    initial,
    failed,
    selected,
    page,
    livePlanner,
    demoList,
    editing: livePlanner || publicTram || (!selected && !showMap && !!restored.query),
    query: livePlanner
      ? undefined
      : publicTram
        ? publicStopDraft(entry, initial.preference)
        : restored.query,
    edit: restored.edit,
  } as const
}
