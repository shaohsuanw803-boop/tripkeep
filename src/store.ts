import { tr } from './language.ts'
import {
  decodeIndex,
  decodeLookup,
  describeLookup,
  limit,
  lookupExpired,
  sameLookup,
  sameDepartures,
  endpoints,
  type LookupDraft,
  type Lookup,
} from './lookup.ts'
import { reserveSearch, acceptSearch } from './lookupOrder.ts'
import { readablePlan, validChanges } from './records.ts'
import { databaseName, belongsHere } from './scope.ts'
import { readConsent, reconcileChoices } from './placeConsent.ts'
import { newerEvidence, reconcilePreviews, applyRevision, type Revision } from './candidates.ts'
import { sameService } from './identity.ts'
import { isFresh } from './utils.ts'
import { openDB, type DBSchema, type IDBPTransaction } from 'idb'
import { aliasKey, validateLabel, favoritePoint, decodeFavorites, type Favorite } from './favorites.ts'
import type { Change, Journey, Point, Result } from './types.ts'
import { tripState, shouldClean, type TripState, type Cleanup } from './retention.ts'
import { parsePreference, type Preference } from './ranking.ts'

// Keep the pace in a different store. Loading history must never read it.
type StoredJourney = Journey & { platformSchema?: 2 }
interface LocalDB extends DBSchema {
  plans: { key: string; value: StoredJourney }
  state: { key: string; value: string }
  metrics: { key: 'average'; value: number }
}
let connection: ReturnType<typeof openDB<LocalDB>> | undefined
const db = () =>
  (connection ??= openDB<LocalDB>(databaseName, 1, {
    upgrade(database) {
      database.createObjectStore('plans')
      database.createObjectStore('state')
      database.createObjectStore('metrics')
    },
  }))

type Snapshot = Write | IDBPTransaction<LocalDB, ['plans', 'state'], 'readonly'>

// Old installs may be missing metadata. An invalid record, on the other hand,
// cannot own an alert or absorb a valid selection for the same service.
async function savedTrip(tx: Snapshot, id: string, value?: StoredJourney) {
  const plan = value === undefined ? await tx.objectStore('plans').get(id) : value
  if (!readablePlan(plan, id)) return
  const raw = await tx.objectStore('state').get(metaKey(id))
  const meta = metadata(raw)
  if (raw !== undefined && (!meta || meta.changes.some((c) => c.index >= plan.legs.length))) return
  return { plan, meta }
}

// Read keys and values together. Keep invalid data on disk for recovery.
async function scanPlans(tx: Snapshot) {
  const store = tx.objectStore('plans')
  const [rows, keys] = await Promise.all([store.getAll(), store.getAllKeys()])
  const unreadable = new Set<string>()
  const metadataById = new Map<string, TripState>()
  const checked = await Promise.all(
    rows.map(async (row, i) => {
      if (row && (row.source === 'demo' || row.source === 'live') && !belongsHere(row)) return
      const item = await savedTrip(tx, keys[i], row)
      if (!item) unreadable.add(keys[i])
      else if (item.meta) metadataById.set(keys[i], item.meta)
      return item?.plan
    }),
  )
  const plans = checked.filter((item): item is StoredJourney => item !== undefined)
  return { plans, unreadable, metadataById }
}

type Write = IDBPTransaction<LocalDB, ['plans', 'state'], 'readwrite'>
const transaction = async (): Promise<Write> => (await db()).transaction(['plans', 'state'], 'readwrite')
const metaKey = (id: string) => 'trip-' + id
const preferenceKey = 'config-preference'
const favoritesKey = 'config-favorites'
const recentKey = 'config-recent-favorites'
const cleanupKey = 'config-cleanup'
const paceRevision = 'config-pace-deletions'
const requestKey = (id: string) => 'request-' + id
const checkedKey = (id: string) => 'checked-' + id
const viewCounter = 'view-sequence'
const sequence = 'config-query-generation'
function parse(raw?: string) {
  try {
    return raw ? JSON.parse(raw) : undefined
  } catch {
    return undefined
  }
}

// Separate the most recent successful query from a chosen and possibly followed departure.
// This is the existing IndexedDB state store, so upgrading never blocks another open tab.
const lookupKey = 'lookup:index:v1'
const companionKey = 'lookup:chosen:v1'
const lookupTicket = 'lookup:pending:v1'
const payloadKey = (id: string) => 'lookup:data:' + id
const getIndex = async (tx: Write) => decodeIndex(parse(await tx.objectStore('state').get(lookupKey)))
// Preserve the last set of alternatives with its chosen trip, outside the visible
// recent list. There is only one companion, and removing its parent removes it too.
async function getCompanion(tx: Write) {
  const group = decodeIndex([parse(await tx.objectStore('state').get(companionKey))]).at(0)
  return group?.detour && group.mode === 'transit' ? group : undefined
}
async function lookupResult(tx: Write, id: string, journey: Journey) {
  if (!(await getIndex(tx)).some((r) => r.id === id) && (await getCompanion(tx))?.id !== id) return
  const draft = decodeLookup(parse(await tx.objectStore('state').get(payloadKey(id))))
  if (draft?.mode === 'transit')
    return draft.routes.find((r) => r.journey.id === journey.id || sameService(r.journey, journey))
}
async function unlink(tx: Write, group: Lookup) {
  const state = tx.objectStore('state')
  await state.delete(payloadKey(group.id))
  await state.delete(companionKey)
}
async function consume(tx: Write, lookupId: string, owner: string) {
  const state = tx.objectStore('state')
  const row = (await getIndex(tx)).find((x) => x.id === lookupId)
  if (!row) {
    // lookupResult has already verified that the selection belongs to the group.
    const group = await getCompanion(tx)
    if (group?.id === lookupId)
      await state.put(JSON.stringify({ ...group, detour: owner }), companionKey)
    return
  }
  const raw = await state.get(payloadKey(row.id))
  const draft = decodeLookup(parse(raw))
  if (raw && draft?.mode === 'transit' && draft.routes.length > 1) {
    const previous = await getCompanion(tx)
    if (previous) await unlink(tx, previous)
    const id = 'preview-' + crypto.randomUUID()
    await state.put(raw, payloadKey(id))
    await state.put(JSON.stringify({ ...row, id, detour: owner }), companionKey)
  }
  await removeLookups(tx, new Set([lookupId]))
}
async function saveIndex(tx: Write, rows: Lookup[]) {
  const state = tx.objectStore('state')
  if (rows.length) await state.put(JSON.stringify(rows), lookupKey)
  else await state.delete(lookupKey)
}
async function removeLookups(tx: Write, ids: Set<string>, index?: Lookup[]) {
  if (!ids.size) return
  const group = await getCompanion(tx)
  if (group && (ids.has(group.id) || (!!group.detour && ids.has(group.detour)))) await unlink(tx, group)
  const rows = index ?? (await getIndex(tx))
  const keep = rows.filter((r) => !ids.has(r.id) && (!r.detour || !ids.has(r.detour)))
  if (keep.length === rows.length) return
  for (const row of rows)
    if (!keep.includes(row)) await tx.objectStore('state').delete(payloadKey(row.id))
  await saveIndex(tx, keep)
}
async function nextView(tx: Write) {
  const state = tx.objectStore('state')
  const before = Number(await state.get(viewCounter))
  const next = Number.isSafeInteger(before) && before >= 0 ? before + 1 : 1
  await state.put(String(next), viewCounter)
  return next
}
export class LookupGone extends Error {}
export async function beginLookup() {
  const tx = (await db()).transaction('state', 'readwrite')
  const { id, next } = reserveSearch(parse(await tx.store.get(lookupTicket)))
  await tx.store.put(JSON.stringify(next), lookupTicket)
  await tx.done
  return id
}
// A one-option preview is redundant only while that exact service is
// readable as a selected trip. Missing metadata should favour recovery.
async function alreadySaved(tx: Write, journey: Journey, now: number) {
  const { plans, metadataById } = await scanPlans(tx)
  const match = plans.find((item) => item.id === journey.id || sameService(item, journey))
  if (!match) return false
  const state = tx.objectStore('state')
  const saved = metadataById.get(match.id)
  if (!saved) return false
  const cleanup = (await state.get(cleanupKey)) === 'manual' ? 'manual' : 'daily'
  return !shouldClean(saved, now, cleanup)
}

// Only inspect the at most two retained sets for the same pair. Read them
// even if the new set will replace one: a supplement may carry a stale row.
async function matchingPreviews(
  tx: Write,
  rows: Lookup[],
  draft: LookupDraft,
  row: Lookup,
  now: number,
) {
  const peers = new Map<string, Extract<LookupDraft, { mode: 'transit' }>>()
  if (row.detour || draft.mode !== 'transit') return peers
  const state = tx.objectStore('state')
  for (const prior of rows) {
    if (!sameLookup(prior, row)) continue
    const old = decodeLookup(parse(await state.get(payloadKey(prior.id))))
    if (old?.mode !== 'transit') continue
    peers.set(prior.id, old)
    draft.routes = reconcilePreviews(draft.routes, old.routes, now)
  }
  return peers
}

function indexRevisions(row: Lookup, draft: LookupDraft) {
  if (draft.mode !== 'transit') return
  const revisions = draft.routes.flatMap(({ journey, checkedAt, changes }) =>
    checkedAt === undefined ? [] : [{ id: journey.id, checkedAt, changes }],
  )
  if (revisions.length) row.revisions = revisions
}

export async function saveLookup(id: string, raw: LookupDraft, now = Date.now(), detour?: string) {
  const data = decodeLookup(raw)
  if (!data || !Number.isSafeInteger(now) || now < 0) return false
  const tx = await transaction(),
    state = tx.objectStore('state')
  const accepted = acceptSearch(parse(await state.get(lookupTicket)), id)
  if (!accepted || (detour && !(await tx.objectStore('plans').getKey(detour)))) {
    await tx.done
    return false
  }
  const row = describeLookup(id, data, now, await nextView(tx), detour)
  const existing = await getIndex(tx)
  const peers = await matchingPreviews(tx, existing, data, row, now)
  if (peers.size) row.lastArrival = describeLookup(id, data, now, row.viewOrder, detour).lastArrival
  indexRevisions(row, data)
  // Store at most one earlier, genuinely different transit batch. Keep the
  // existing global cap and order, and do not duplicate payloads in the index.
  const keep = [row]
  let compare = !detour && data.mode === 'transit'
  for (const prior of existing) {
    if (keep.length === limit) break
    if (!sameLookup(prior, row)) {
      keep.push(prior)
      continue
    }
    if (!compare || data.mode !== 'transit') continue
    const old = peers.get(prior.id)
    if (!old || sameDepartures(old.routes, data.routes)) continue
    if (old.routes.length === 1 && (await alreadySaved(tx, old.routes[0].journey, now))) continue
    const reconciled = reconcilePreviews(old.routes, data.routes, now)
    if (reconciled.some((route, i) => route !== old.routes[i])) {
      const updated = { ...old, routes: reconciled }
      await state.put(JSON.stringify(updated), payloadKey(prior.id))
      indexRevisions(prior, updated)
    }
    keep.push(prior)
    compare = false
  }
  for (const other of existing) if (!keep.includes(other)) await state.delete(payloadKey(other.id))
  await state.put(JSON.stringify(data), payloadKey(row.id))
  await saveIndex(tx, keep)
  if (accepted.written === accepted.started) await state.delete(lookupTicket)
  else await state.put(JSON.stringify(accepted), lookupTicket)
  await tx.done
  return true
}
export async function loadLookup(id: string, now = Date.now()) {
  const tx = await transaction(),
    state = tx.objectStore('state')
  const index = await getIndex(tx)
  const group = await getCompanion(tx)
  const row = index.find((r) => r.id === id) ?? (group?.id === id ? group : undefined)
  if (!row) {
    await tx.done
    return
  }
  const cleanup = (await state.get(cleanupKey)) === 'manual' ? 'manual' : 'daily'
  const data =
    lookupExpired(row, now, cleanup) ||
    (row.detour && !(await tx.objectStore('plans').getKey(row.detour)))
      ? undefined
      : decodeLookup(parse(await state.get(payloadKey(id))))
  if (!data || !sameLookup(row, { ...row, mode: data.mode, ...endpoints(data) })) {
    await removeLookups(tx, new Set([id]), index)
    await tx.done
    return
  }
  await tx.done
  return data
}
export async function hideLookup(id: string) {
  const tx = await transaction()
  const rows = await getIndex(tx)
  if (rows.some((r) => r.id === id))
    await saveIndex(
      tx,
      rows.map((r) => (r.id === id ? { ...r, dismissed: true } : r)),
    )
  await tx.done
}

function readCheck(raw?: string) {
  const stamp = Number(raw)
  return Number.isSafeInteger(stamp) && stamp > 0 ? stamp : undefined
}

function metadata(raw?: string): TripState | undefined {
  const m = parse(raw)
  if (
    !m ||
    typeof m.pinned !== 'boolean' ||
    !Number.isFinite(m.opened) ||
    !Number.isFinite(m.lastArrival) ||
    m.opened < 0 ||
    m.opened > 8.64e15 ||
    m.lastArrival < 0 ||
    m.lastArrival > 8.64e15 ||
    !validChanges(m.changes)
  )
    return
  return m
}

// Older live snapshots mixed the planned and reported track in one field. Mark
// the uncertainty on read, leaving the stored journey and its identity untouched.
function readJourney({ platformSchema, ...journey }: StoredJourney): Journey {
  if (platformSchema === 2 || journey.source !== 'live') return journey
  return {
    ...journey,
    legs: journey.legs.map((leg) =>
      leg.platform && !leg.platformSource ? { ...leg, platformSource: 'unverified' } : leg,
    ),
  }
}

// First-open sample only. A deliberate clear should not cause a phantom record.
export async function firstDemoList() {
  const tx = (await db()).transaction('state', 'readwrite')
  const first = !(await tx.store.get('config-opened-demo'))
  if (first) await tx.store.put('yes', 'config-opened-demo')
  await tx.done
  return first
}
export async function restore() {
  const tx = (await db()).transaction(['plans', 'state'])
  const [{ plans }, last, followed] = await Promise.all([
    scanPlans(tx),
    tx.objectStore('state').get('last'),
    tx.objectStore('state').get('followed'),
  ])
  await tx.done
  const history = plans.map(readJourney).sort((a, b) => b.savedAt - a.savedAt)
  return {
    history,
    selected: history.find((j) => j.id === last) ?? history.at(0),
    followed: history.some((h) => h.id === followed) ? followed : undefined,
  }
}

// A new preview can be saved. Revisiting history uses selectExisting so another tab's delete wins.
export async function remember(
  journey: Journey,
  changes?: Change[],
  now = Date.now(),
  lookupId?: string,
  requiredId?: string,
) {
  if (!belongsHere(journey))
    throw new Error(tr('Exit demo mode to search live trips.', '请先退出演示再查询实际行程'))
  const tx = await transaction()
  const plans = tx.objectStore('plans'),
    state = tx.objectStore('state')
  const snapshot = lookupId ? await lookupResult(tx, lookupId, journey) : undefined
  if (lookupId && !snapshot) {
    await tx.done
    throw new LookupGone()
  }
  // Match while holding the write transaction. Two tabs choosing the same departure
  // cannot create two records, and a different service never inherits the reminder.
  const parent = journey.replaces ? await savedTrip(tx, journey.replaces) : undefined
  if (journey.replaces && !parent) {
    await tx.done
    throw new LookupGone()
  }
  // A replacement always points back to the first leg of this decision,
  // even if the same two alternatives are chosen repeatedly.
  const rootId = parent?.plan.replaces
  const original = rootId && (await savedTrip(tx, rootId)) ? rootId : journey.replaces
  let old = await plans.get(journey.id)
  if (old !== undefined && !(await savedTrip(tx, journey.id, old))) {
    await tx.done
    throw new LookupGone()
  }
  if (!old && journey.source === 'live')
    old = (await scanPlans(tx)).plans.find((j) => sameService(j, journey))
  if (requiredId && old?.id !== requiredId) {
    await tx.done
    throw new LookupGone()
  }
  const chosenId = old?.id ?? journey.id
  const returnTo = original === chosenId ? undefined : original
  if (old && parent && old.replaces !== returnTo) {
    old = { ...old, replaces: returnTo }
    await plans.put(old, old.id)
  }
  const selected = old ? readJourney(old) : parent ? { ...journey, replaces: returnTo } : journey
  if (!old) await plans.add({ ...selected, platformSchema: 2 }, selected.id)
  const before = metadata(await state.get(metaKey(selected.id)))
  // The caller may have been displaying this search in another tab since
  // before its evidence changed. Read the latest check under the same lock.
  const current =
    snapshot?.checkedAt && snapshot.checkedAt <= now
      ? applyRevision(
          { journey, changes: changes ?? [] },
          { id: journey.id, checkedAt: snapshot.checkedAt, changes: snapshot.changes },
        )
      : undefined
  let incoming = current?.changes ?? changes
  let observedAt = now
  if (!old && current?.checkedAt) await state.put(String(current.checkedAt), checkedKey(selected.id))
  if (old && old.source === 'live' && incoming) {
    const prior = {
      journey: selected,
      changes: before?.changes ?? [],
      checkedAt: readCheck(await state.get(checkedKey(old.id))),
    }
    const update = newerEvidence(prior, { journey, changes: incoming, checkedAt: current?.checkedAt })
    if (!update || update.at > now) incoming = undefined
    else {
      const { at } = update
      incoming = update.changes
      observedAt = at
      await state.put(String(at), checkedKey(old.id))
      const ticket = await state.get(requestKey(old.id))
      if (ticket && Number(ticket.split(':')[1]) < at) await state.delete(requestKey(old.id))
    }
  }
  const meta = tripState(selected, observedAt, before, incoming)
  await markViewed(tx, selected.id, meta)
  if (lookupId) await consume(tx, lookupId, selected.id)
  await tx.done
  return { ...meta, journey: selected }
}

// A monotonic position survives identical timestamps, clock changes and concurrent tabs.
// Only an explicit preview moves a trip. It never changes the clock used for cleanup.
async function markViewed(tx: Write, id: string, meta: TripState) {
  const state = tx.objectStore('state')
  meta.viewOrder = await nextView(tx)
  await state.put(JSON.stringify(meta), metaKey(id))
  await state.put(id, 'last')
}

export async function selectExisting(id: string, lookupId?: string) {
  const tx = await transaction()
  const record = await savedTrip(tx, id)
  if (!record || (lookupId && !(await lookupResult(tx, lookupId, record.plan)))) {
    await tx.done
    return false
  }
  await markViewed(tx, id, record.meta ?? tripState(record.plan, Date.now()))
  if (lookupId) await consume(tx, lookupId, id)
  await tx.done
  return true
}

export async function follow(id?: string, onlyIf?: string | null) {
  const tx = await transaction()
  const state = tx.objectStore('state')
  const current = await state.get('followed')
  // Match the same readable records the history screen can show.
  const visible = current && (await savedTrip(tx, current)) ? current : null
  if (onlyIf !== undefined && visible !== onlyIf) {
    await tx.done
    return false
  }
  if (id && !(await savedTrip(tx, id))) {
    await tx.done
    return false
  }
  if (id) await state.put(id, 'followed')
  else await state.delete('followed')
  await tx.done
  return true
}

export async function wasNewAlert(id: string, key: string, shift?: number) {
  return !!(await claimAlert(id, key, shift))
}

export async function claimAlert(id: string, key: string, shift?: number, correctionOnly = false) {
  const tx = (await db()).transaction('state', 'readwrite')
  const store = tx.store
  const previous = await store.get('warn-' + key)
  // Compare with the last announcement for this ride, not the previous feed.
  // A minute of prediction jitter updates the UI without speaking every minute.
  const prior = Number(previous)
  const changed =
    shift !== undefined &&
    Number.isFinite(shift) &&
    Number.isFinite(prior) &&
    (Math.abs(prior - shift) >= 2 || (shift < 0 && prior >= 0) || (shift === 0 && prior < 0))
  const fresh =
    (await store.get('followed')) === id && ((!correctionOnly && previous === undefined) || changed)
  if (fresh) await store.put(shift === undefined ? 'sent' : String(shift), 'warn-' + key)
  await tx.done
  return fresh ? { prior: Number.isFinite(prior) ? prior : undefined } : undefined
}

// Remove data and pointers together. Preserve user preferences and the separate pace store.
async function remove(tx: Write, ids: Set<string>) {
  if (!ids.size) return
  await removeLookups(tx, ids)
  const state = tx.objectStore('state')
  const group = await getCompanion(tx)
  for (const id of ids) {
    if (group && !id.startsWith('preview-')) {
      const original = await tx.objectStore('plans').get(id)
      if (readablePlan(original, id)) {
        const data = decodeLookup(parse(await state.get(payloadKey(group.id))))
        if (
          data?.mode === 'transit' &&
          data.routes.some((r) => r.journey.id === id || sameService(original, r.journey))
        )
          await unlink(tx, group)
      }
    }
    await tx.objectStore('plans').delete(id)
    await state.delete(metaKey(id))
    await state.delete(checkedKey(id))
    await state.delete(requestKey(id))
  }
  for (const pointer of ['last', 'followed']) {
    const id = await state.get(pointer)
    if (id && ids.has(id)) await state.delete(pointer)
  }
  for (const key of await state.getAllKeys()) {
    if (!key.startsWith('warn-')) continue
    const end = key.lastIndexOf(':', key.lastIndexOf(':') - 1)
    if (end > 5 && ids.has(key.slice(5, end))) await state.delete(key)
  }
}
// The confirmation only grants permission to remove bookmarks explicitly selected as such.
// Recheck under the write lock in case another tab pinned a trip during confirmation.
export async function forgetTrips(ids: string[], approvedPins: string[] = []) {
  const tx = await transaction()
  const approved = new Set(approvedPins)
  for (const id of new Set(ids)) {
    const m = metadata(await tx.objectStore('state').get(metaKey(id)))
    if (m?.pinned && !approved.has(id)) {
      await tx.done
      throw new RetentionConflict([id])
    }
  }
  await remove(tx, new Set(ids))
  if (ids.some((id) => id.startsWith('preview-'))) await tx.objectStore('state').delete(lookupTicket)
  await tx.done
}
export async function clearTrips() {
  const tx = await transaction(),
    state = tx.objectStore('state')
  await tx.objectStore('plans').clear()
  for (const key of await state.getAllKeys()) if (!key.startsWith('config-')) await state.delete(key)
  await tx.done
}

// The tab that began the most recent refresh owns the result, even if responses arrive in reverse.
export async function startRefresh(id: string) {
  const startedAt = Date.now()
  const tx = await transaction(),
    state = tx.objectStore('state')
  if (!(await savedTrip(tx, id))) {
    await tx.done
    return
  }
  const generation = String(Number((await state.get(sequence)) ?? 0) + 1)
  const token = generation + ':' + startedAt
  await state.put(generation, sequence)
  await state.put(token, requestKey(id))
  await tx.done
  return token
}

export async function updateTrip(
  id: string,
  change: { pinned: boolean; allowExpired?: boolean } | { changes: Change[]; ticket?: string },
  now = Date.now(),
) {
  const tx = await transaction(),
    state = tx.objectStore('state')
  const record = await savedTrip(tx, id)
  if (!record) {
    await tx.done
    return
  }
  const { plan: j, meta: before } = record
  if ('ticket' in change && change.ticket !== undefined) {
    if ((await state.get(requestKey(id))) !== change.ticket) {
      await tx.done
      return
    }
    await state.delete(requestKey(id))
    // Consent may have changed in another window while Refresh was running.
    if (change.changes.some((c) => c.origin === 'victoria') && (await state.get('followed')) !== id) {
      await tx.done
      return
    }
  }
  if (j.source === 'live' && 'changes' in change) await state.put(String(now), checkedKey(id))
  const meta = tripState(readJourney(j), now, before, 'changes' in change ? change.changes : undefined)
  if ('pinned' in change) {
    meta.pinned = change.pinned
    if (
      !change.pinned &&
      !change.allowExpired &&
      (await state.get(cleanupKey)) !== 'manual' &&
      shouldClean(meta, now, 'daily')
    ) {
      await tx.done
      throw new RetentionConflict([id])
    }
  }
  await state.put(JSON.stringify(meta), metaKey(id))
  await tx.done
  return meta
}
export class RetentionConflict extends Error {
  due: string[]
  constructor(due: string[]) {
    super(tr('The list changed. Check and try again.', '待清理行程已变化，请核对后重试'))
    this.due = due
  }
}
export async function setCleanup(mode: Cleanup, approved: string[] = [], now = Date.now()) {
  const tx = await transaction(),
    state = tx.objectStore('state')
  if (mode === 'daily') {
    const due = new Set<string>()
    const { metadataById } = await scanPlans(tx)
    for (const [id, meta] of metadataById) if (shouldClean(meta, now, mode)) due.add(id)
    for (const row of await getIndex(tx)) if (lookupExpired(row, now, mode)) due.add(row.id)
    if ([...due].some((id) => !approved.includes(id))) {
      await tx.done
      throw new RetentionConflict([...due])
    }
    await remove(tx, due)
  }
  await state.put(mode, cleanupKey)
  await tx.done
}
export async function savePreference(p: Preference) {
  await (await db()).put('state', JSON.stringify(parsePreference(p)), preferenceKey)
}

// Consent and the list share one key. Revocation removes both without touching other settings.
export async function setRecentEnabled(enabled: boolean): Promise<void> {
  const tx = (await db()).transaction('state', 'readwrite')
  if (enabled !== true) await tx.store.delete(recentKey)
  else if (!readConsent(parse(await tx.store.get(recentKey))))
    await tx.store.put(JSON.stringify({ enabled: true, entries: [] }), recentKey)
  await tx.done
}

// Only an explicit choice calls this. Validate the current policy and favorite under one write lock.
// A UI rendering an earlier snapshot can pass it to guard against a rename or move in another tab.
export async function confirmFavorite(id: string, now = Date.now(), expected?: Favorite): Promise<void> {
  if (!id || !Number.isSafeInteger(now) || now < 0) return
  const before = structuredClone(expected)
  const tx = (await db()).transaction('state', 'readwrite')
  const consent = readConsent(parse(await tx.store.get(recentKey)))
  if (consent) {
    const favorites = decodeFavorites(await tx.store.get(favoritesKey))
    const current = favorites.find((item) => item.id === id)
    if (current && (before === undefined || sameFavorite(current, before))) {
      const next = reconcileChoices(consent, favorites, now, id)
      await tx.store.put(JSON.stringify(next), recentKey)
    }
  }
  await tx.done
}

// State-only transactions serialize the name check and the mutation across tabs.
// No trip, reminder or pace data is touched. clearTrips preserves config-* keys.
async function editFavorites<T>(
  before: Favorite | undefined,
  apply: (items: Favorite[]) => T,
): Promise<T> {
  const tx = (await db()).transaction('state', 'readwrite')
  const items = decodeFavorites(await tx.store.get(favoritesKey), true)
  const result = apply(items)
  // Edits retain the favorite ID. Forget its former meaning atomically with the edit.
  if (before && !items.some((item) => sameFavorite(item, before))) {
    const consent = readConsent(parse(await tx.store.get(recentKey)))
    if (consent) {
      const unchanged = items.filter((item) => item.id !== before.id)
      await tx.store.put(JSON.stringify(reconcileChoices(consent, unchanged)), recentKey)
    }
  }
  await Promise.all([tx.store.put(JSON.stringify(items), favoritesKey), tx.done])
  return result
}

// Match a complete snapshot, not just the alias. Recreating a deleted name gets a new ID.
function sameFavorite(current: Favorite, before: Favorite) {
  const a = current.point,
    b = before?.point
  return (
    !!b &&
    current.id === before.id &&
    current.label === before.label &&
    a.name === b.name &&
    a.lat === b.lat &&
    a.lon === b.lon &&
    a.id === b.id &&
    a.detail === b.detail
  )
}

function currentIndex(items: Favorite[], before: Favorite) {
  const index = items.findIndex((item) => item.id === before?.id)
  const current = items[index]
  if (!current)
    throw new Error(tr('That place was removed. Choose another.', '这条收藏已被删除，请重新选择。'))
  if (!sameFavorite(current, before))
    throw new Error(
      tr(
        'This place changed in another tab. Open it again.',
        '这条收藏已在其他窗口修改，请重新打开后再试。',
      ),
    )
  return index
}

export async function saveFavorite(label: string, point: Point, previous?: Favorite): Promise<Favorite> {
  const name = validateLabel(label)
  const key = aliasKey(name)
  const selected = favoritePoint(point)
  const before = structuredClone(previous)
  return editFavorites(before, (items) => {
    const index = before === undefined ? items.length : currentIndex(items, before)
    if (items.some((item, i) => i !== index && aliasKey(item.label) === key))
      throw new Error(
        tr(
          'Label already in use. Choose another or edit the saved place.',
          '这个收藏名称已存在，请换个名称或编辑原收藏。',
        ),
      )
    // getRandomValues is available even when the local preview has no secure context.
    const id =
      before?.id ??
      Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
        n.toString(16).padStart(2, '0'),
      ).join('')
    const entry = { id, label: name, point: selected }
    items[index] = entry
    return entry
  })
}

export async function deleteFavorite(previous: Favorite): Promise<void> {
  const before = structuredClone(previous)
  await editFavorites(before, (items) => {
    items.splice(currentIndex(items, before), 1)
  })
}

export async function library(now = Date.now()) {
  const tx = await transaction(),
    state = tx.objectStore('state')
  const [
    { plans, unreadable, metadataById },
    last,
    followed,
    mode,
    rawPref,
    rawFavorites,
    rawRecent,
    rows,
  ] = await Promise.all([
    scanPlans(tx),
    state.get('last'),
    state.get('followed'),
    state.get(cleanupKey),
    state.get(preferenceKey),
    state.get(favoritesKey),
    state.get(recentKey),
    getIndex(tx),
  ])
  const favorites = decodeFavorites(rawFavorites)
  const consent = readConsent(parse(rawRecent))
  const recent = consent && reconcileChoices(consent, favorites, now)
  const cleaned = JSON.stringify(recent)
  if (cleaned !== rawRecent) {
    if (recent) await state.put(cleaned, recentKey)
    else await state.delete(recentKey)
  }
  const cleanup: Cleanup = mode === 'manual' ? 'manual' : 'daily'
  const meta: Record<string, TripState & { checkedAt?: number }> = {}
  const expired = new Set<string>()
  for (const j of plans) {
    const before = metadataById.get(j.id)
    const m = before ?? tripState(j, now)
    // On the first 1.1 launch the old 'last' pointer is the only evidence of a revisit.
    if (last === j.id && m.viewOrder === undefined) await markViewed(tx, j.id, m)
    else if (!before) await state.put(JSON.stringify(m), metaKey(j.id))
    if (shouldClean(m, now, cleanup)) expired.add(j.id)
    else {
      const checkedAt = j.source === 'live' ? readCheck(await state.get(checkedKey(j.id))) : undefined
      meta[j.id] = checkedAt ? { ...m, checkedAt } : m
    }
  }
  const lookups = rows.filter((row) => {
    if (row.detour && unreadable.has(row.detour)) return false
    if (lookupExpired(row, now, cleanup) || (row.detour && !meta[row.detour])) {
      expired.add(row.id)
      return false
    }
    return true
  })
  const savedGroup = await getCompanion(tx)
  const parent = savedGroup?.detour
  const blocked = parent !== undefined && unreadable.has(parent)
  if (savedGroup && !blocked && (lookupExpired(savedGroup, now, cleanup) || !parent || !meta[parent]))
    expired.add(savedGroup.id)
  await remove(tx, expired)
  // Removing another saved option can unlink a group. Re-read only after a removal.
  const remaining = expired.size ? await getCompanion(tx) : savedGroup
  const companion = blocked ? undefined : remaining
  await tx.done
  const history = plans
    .filter((j) => !unreadable.has(j.id) && !expired.has(j.id))
    .map(readJourney)
    .sort(
      (a, b) =>
        (meta[b.id].viewOrder ?? 0) - (meta[a.id].viewOrder ?? 0) ||
        meta[b.id].opened - meta[a.id].opened ||
        b.savedAt - a.savedAt,
    )
  return {
    history,
    unreadable: unreadable.size,
    lookups,
    companion,
    meta,
    cleanup,
    preference: parsePreference(parse(rawPref)),
    favorites,
    recentEnabled: !!recent,
    recentIds: recent?.entries.map((entry) => entry.id) ?? [],
    selected: history.find((j) => j.id === last) ?? history.at(0),
    followed: followed && meta[followed] ? followed : undefined,
    expired: [...expired],
  }
}

export type Library = Awaited<ReturnType<typeof library>>

// A completed check can have no predicted times. Do not lose its timestamp
// when projecting immutable journeys into results for the list and assistant.
export function originalResults({
  history,
  meta,
  lookups = [],
  companion,
}: Pick<Library, 'history' | 'meta'> & Partial<Pick<Library, 'lookups' | 'companion'>>) {
  const saved = history.map((journey) => {
    const { changes, checkedAt } = meta[journey.id]
    return { journey, changes, checkedAt }
  })
  const revisions = new Map<string, Revision>()
  for (const row of [...lookups, companion]) {
    for (const patch of row?.revisions ?? []) {
      if ((revisions.get(patch.id)?.checkedAt ?? -1) < patch.checkedAt) revisions.set(patch.id, patch)
    }
  }
  return { saved, revisions }
}

// The UI calls these only after per-trip consent. No GPS or consent flags on disk.
export async function readAverage() {
  return (await db()).get('metrics', 'average')
}
export async function beginMeasurement() {
  const tx = (await db()).transaction(['state', 'metrics'])
  const [average, revision] = await Promise.all([
    tx.objectStore('metrics').get('average'),
    tx.objectStore('state').get(paceRevision),
  ])
  await tx.done
  return { average, revision: revision ?? '0' }
}
export async function setAverage(speed: number, expectedRevision?: string) {
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 2.5) return false
  const tx = (await db()).transaction(['state', 'metrics'], 'readwrite')
  const actual = (await tx.objectStore('state').get(paceRevision)) ?? '0'
  if (expectedRevision !== undefined && actual !== expectedRevision) {
    await tx.done
    return false
  }
  await tx.objectStore('metrics').put(speed, 'average')
  await tx.done
  return true
}
export async function forgetAverage() {
  const tx = (await db()).transaction(['state', 'metrics'], 'readwrite')
  const state = tx.objectStore('state')
  await state.put(String(Number((await state.get(paceRevision)) ?? 0) + 1), paceRevision)
  await tx.objectStore('metrics').delete('average')
  await tx.done
}

// Accept a feed observation only if the same passenger-selected subscription still
// exists. A fresh partial feed cannot clear another leg or move a newer report back.
export async function saveBroadcast(id: string, items: Change[], signal: AbortSignal, now = Date.now()) {
  const tx = await transaction(),
    state = tx.objectStore('state')
  const record = await savedTrip(tx, id)
  if (
    signal.aborted ||
    !record?.meta ||
    record.plan.source !== 'live' ||
    (await state.get('followed')) !== id
  ) {
    await tx.done
    return false
  }
  const { plan: j, meta: before } = record
  const each = new Map(before.changes.map((item) => [item.index, item]))
  let stamp = 0
  for (const item of items) {
    const old = each.get(item.index)
    if (
      !j.legs[item.index] ||
      j.legs[item.index].mode === 'walk' ||
      item.checkedAt > now ||
      now - item.checkedAt > 90_000 ||
      !Number.isSafeInteger(item.checkedAt)
    )
      continue
    const closed = item.status === 'cancelled' || item.status === 'skipped'
    // Official feed timestamps can precede the completion of a manual refresh.
    if (
      item.checkedAt <= (old?.checkedAt ?? 0) &&
      (old?.origin === 'victoria' || item.status === 'unknown')
    )
      continue
    if (
      old &&
      old.origin !== 'victoria' &&
      isFresh(old, now) &&
      (old.status === 'cancelled' || old.status === 'skipped') &&
      !closed
    )
      continue
    each.set(item.index, { ...item, origin: 'victoria' })
    stamp = Math.max(stamp, item.checkedAt)
  }
  if (!stamp || signal.aborted) {
    await tx.done
    return false
  }
  const meta = tripState(readJourney(j), now, before, [...each.values()])
  const prior = Number((await state.get(checkedKey(id))) ?? 0)
  if (signal.aborted) {
    await tx.done
    return false
  }
  await state.put(JSON.stringify(meta), metaKey(id))
  if (stamp > prior) await state.put(String(stamp), checkedKey(id))
  await tx.done
  return true
}
