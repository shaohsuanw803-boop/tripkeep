import { tr } from './language.ts'
import { useState, useEffect } from 'react'
import {
  Bookmark,
  BookmarkCheck,
  Check,
  Trash2,
  ChevronDown,
  BellRing,
  CarFront,
  Footprints,
  History,
  ChevronRight,
} from 'lucide-react'
import { vehicles } from './MapView.tsx'
import { endpointLabels } from './places.ts'
import { tripWarning } from './observations.ts'
import { day, time, transport } from './utils.ts'
import { serviceName } from './ranking.ts'
import { DEMO_NOW } from './demo.ts'
import { firstDeparture } from './boarding.ts'
import { shouldClean, type Cleanup } from './retention.ts'
import { type Library, RetentionConflict } from './store.ts'
import { lookupLabel, lookupTime, sameLookup, type Lookup } from './lookup.ts'
import { type TripState } from './retention.ts'
import type { Journey } from './types.ts'

export function Recent({
  library: lib,
  ambiguous,
  selected,
  onOpen,
  onStart,
  onLookup,
  onSample,
  demo,
  onPin,
  onDelete,
  onMode,
}: {
  library: Library
  ambiguous: ReadonlySet<string>
  selected?: string
  onStart: () => void
  onLookup: (row: Lookup) => void
  onSample: () => void
  demo: boolean
  onOpen: (j: Journey) => void
  onPin: (id: string, pin: boolean, allowExpired?: boolean) => Promise<void>
  onDelete: (ids: string[], pins: string[]) => Promise<void>
  onMode: (mode: Cleanup, ids?: string[]) => Promise<void>
}) {
  const { history, cleanup, followed, lookups } = lib
  const meta: Record<string, TripState> = { ...lib.meta }
  for (const row of lookups) meta[row.id] = { ...row, pinned: false, changes: [] }
  const [editing, setEditing] = useState(false)
  const [marks, setMarks] = useState<{ id: string; pinned: boolean }[]>([])
  const [confirm, setConfirm] = useState<{
    ids: string[]
    daily?: boolean
    unpin?: string
    pins?: string[]
  }>()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const rows: (Journey | Lookup)[] = [...history, ...lookups].sort(
    (a, b) => (meta[b.id].viewOrder ?? 0) - (meta[a.id].viewOrder ?? 0),
  )
  const ordinary = rows.filter((j) => !meta[j.id].pinned)
  const picked = marks.filter((m) => meta[m.id]?.pinned === m.pinned)
  const chosen = new Set(picked.map((m) => m.id))
  const allOrdinary = ordinary.length > 0 && ordinary.every((j) => chosen.has(j.id))
  const victims = rows.filter(
    (j) =>
      confirm?.ids.includes(j.id) || ('detour' in j && !!j.detour && confirm?.ids.includes(j.detour)),
  )
  const toggle = (id: string) =>
    setMarks(
      chosen.has(id) ? picked.filter((x) => x.id !== id) : [...picked, { id, pinned: meta[id].pinned }],
    )
  // Changes to a bookmark, including changes in another tab, invalidate its previous checkbox.
  useEffect(() => {
    if (busy || marks.length === picked.length) return
    setMarks(picked)
    if (confirm?.pins) {
      setConfirm(undefined)
      setProblem(
        tr('Your kept trips changed. Check the list again.', '保留状态已变化，请重新确认要删除的行程。'),
      )
    }
  }, [lib, marks, confirm, busy])
  async function apply(fn: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setProblem('')
    try {
      await fn()
      setConfirm(undefined)
    } catch (err) {
      if (err instanceof RetentionConflict) {
        setProblem(
          tr('The trips due for deletion changed. Check again.', '待清理行程刚刚变化，请重新核对。'),
        )
        setConfirm(undefined)
      } else setProblem(tr('Couldn’t save changes. Try again.', '更改没有保存，请重试。'))
    } finally {
      setBusy(false)
    }
  }
  function changeMode(mode: Cleanup) {
    if (mode === cleanup) return
    const due = rows.filter((j) => shouldClean(meta[j.id], Date.now(), mode)).map((j) => j.id)
    if (!due.length) void apply(() => onMode(mode))
    else setConfirm({ ids: due, daily: true })
  }
  function pin(j: Journey) {
    const next = !meta[j.id].pinned
    if (!next && shouldClean({ ...meta[j.id], pinned: false }, Date.now(), cleanup))
      setConfirm({ ids: [j.id], unpin: j.id })
    else void apply(() => onPin(j.id, next))
  }
  if (confirm)
    return (
      <div className="confirmBox">
        <h3>
          {confirm.daily
            ? tr('Enable auto-delete?', '启用自动清理？')
            : confirm.unpin
              ? tr('Stop keeping this trip and delete it?', '取消保留并清理这趟？')
              : tr('Delete ', '删除 ') +
                victims.length +
                tr(victims.length === 1 ? ' trip?' : ' trips?', ' 条行程？')}
        </h3>
        {(confirm.daily || confirm.unpin) && (
          <p>
            {tr(
              'The following expired trips will be deleted now.',
              '以下行程已超过保留期限，将立即从本机删除。',
            )}
          </p>
        )}
        {victims.map((j) => (
          <div key={j.id} className="victim">
            {'legs' in j ? (
              <>
                {day(transport(j)[0].start)} {time(transport(j)[0].start)} · {serviceName(j)}
              </>
            ) : (
              <>
                {demo
                  ? lookupTime(j.opened, Date.now()) + tr(' search', '查过')
                  : day(j.opened) + ' ' + time(j.opened)}{' '}
                · {lookupLabel(j.mode)}
              </>
            )}{' '}
            · {endpointLabels(j.from, j.to, ambiguous).join(' → ')}{' '}
            {meta[j.id].pinned && <b>{tr('Kept', '已保留')}</b>}
          </div>
        ))}
        <p className="muted">
          {tr('This can’t be undone.', '删除后无法恢复。')}
          {victims.some((j) => j.id === followed) &&
            tr('Alerts for this trip will stop.', '这会同时关闭该趟提醒。')}
          {tr('Your saved walking pace will stay on this device.', '本机平均步速不会受影响。')}
        </p>
        {problem && (
          <p role="alert" className="notice">
            {problem}
          </p>
        )}
        <button
          className="primary wide danger"
          disabled={busy || (!victims.length && !confirm.daily)}
          onClick={() =>
            void apply(async () => {
              if (confirm.daily) await onMode('daily', confirm.ids)
              else if (confirm.unpin) await onPin(confirm.unpin, false, true)
              else
                await onDelete(
                  victims.map((j) => j.id),
                  confirm.pins ?? [],
                )
              setMarks([])
              setEditing(false)
            })
          }
        >
          {confirm.daily ? tr('Enable and delete', '确认启用并清理') : tr('Delete', '确认删除')}
        </button>
        <button
          className="secondary wide"
          disabled={busy}
          onClick={() => {
            setConfirm(undefined)
            setProblem('')
          }}
          autoFocus
        >
          {tr('Cancel', '取消')}
        </button>
      </div>
    )
  return (
    <>
      <div className="recentTop">
        {editing ? (
          <label className="cleanupControl">
            <select
              aria-label={tr('Delete trips', '清理方式')}
              value={cleanup}
              disabled={busy}
              onChange={(e) => changeMode(e.target.value as Cleanup)}
            >
              <option value="daily">{tr('Clear next day', '次日自动清理')}</option>
              <option value="manual">{tr('Clear manually', '只手动删除')}</option>
            </select>
            <ChevronDown size={16} />
          </label>
        ) : (
          <span>
            {tr('Newest first ·', '按查询或选班时间 ·')}{' '}
            {cleanup === 'daily'
              ? tr('Clears next day', '次日清理')
              : tr('Keep until deleted', '手动清理')}
          </span>
        )}
        <button
          className="link"
          disabled={busy}
          onClick={() => {
            setEditing(!editing)
            setMarks([])
            setProblem('')
          }}
        >
          {editing ? tr('Done', '完成') : tr('Manage', '管理')}
        </button>
      </div>
      {editing && (
        <p className="muted historySummary">
          {cleanup === 'daily'
            ? tr(
                'Trips clear the next day in Melbourne, at least two hours after arrival. Tap Keep to save a trip longer.',
                '按墨尔本时间次日清理，至少留到预计到达后 2 小时。点「保留」可长期保存班次。',
              )
            : tr(
                'Selected trips stay on this device until you delete them.',
                '已选班次仅保存在本机，直到你手动删除。',
              )}{' '}
          {tr('Up to five search results are kept.', '查询结果最多保留 5 组。')}
        </p>
      )}
      {problem && (
        <p role="alert" className="notice">
          {problem}
        </p>
      )}
      {editing && (
        <div className="manageBar">
          <button
            className="link"
            disabled={!ordinary.length && !chosen.size}
            onClick={() =>
              setMarks(
                allOrdinary || !ordinary.length
                  ? []
                  : ordinary.map((j) => ({ id: j.id, pinned: false })),
              )
            }
          >
            {allOrdinary || (!ordinary.length && chosen.size)
              ? tr('Clear selection', '取消选择')
              : tr('Select unpinned', '全选未保留')}
          </button>
          <button
            className="dangerLink"
            disabled={!picked.length}
            onClick={() =>
              setConfirm({ ids: [...chosen], pins: picked.filter((m) => m.pinned).map((m) => m.id) })
            }
          >
            <Trash2 size={15} /> {tr('Delete (', '删除所选（')}
            {picked.length}
            {tr(')', '）')}
          </button>
        </div>
      )}
      {lib.unreadable > 0 && (
        <p role="status" className="notice">
          {tr(
            lib.unreadable === 1
              ? '1 saved trip could not be loaded. It remains on this device.'
              : lib.unreadable + ' saved trips could not be loaded. They remain on this device.',
            '有 ' + lib.unreadable + ' 条行程无法载入，原记录仍保留在本机。',
          )}
        </p>
      )}
      {!rows.length && (
        <div className="emptyRecent">
          {!lib.unreadable && (
            <p className="empty">
              {tr(
                'No trips yet. Search for a route to save it here.',
                '还没有最近行程。查到路线后，方案会自动存到这里。',
              )}
            </p>
          )}
          <p className="muted">
            {demo
              ? tr('Only demo trips appear here.', '这里仅显示演示记录。')
              : tr('Demo trips are stored separately.', '演示和日常行程分开保存。')}
          </p>
          <button className="primary wide" onClick={onStart}>
            {demo ? tr('View demo route', '查看演示路线') : tr('Find a route', '开始查路线')}
          </button>
          {!demo && (
            <button className="link emptySample" onClick={onSample}>
              {tr('View demo trip', '查看演示行程')}
            </button>
          )}
        </div>
      )}
      {rows.map((j) => {
        if (!('legs' in j)) {
          const checked = editing && chosen.has(j.id)
          const previous = lookups.some((row) => row.viewOrder > j.viewOrder && sameLookup(row, j))
          const Icon = j.mode === 'car' ? CarFront : j.mode === 'walk' ? Footprints : History
          return (
            <article key={j.id} className={'recentRow lookupRow' + (checked ? ' checked' : '')}>
              <button
                type="button"
                className="recentTrip"
                disabled={busy}
                role={editing ? 'checkbox' : undefined}
                aria-checked={editing ? checked : undefined}
                onClick={() => (editing ? toggle(j.id) : onLookup(j))}
              >
                {editing ? (
                  <span className="tickbox">{checked && <Check size={16} />}</span>
                ) : (
                  <span className="tripVehicle">
                    <Icon size={19} aria-hidden />
                  </span>
                )}
                <span className="tripCopy">
                  <strong className="tripName">
                    {demo
                      ? lookupTime(j.opened, Date.now()) + tr(' search', '查过')
                      : day(j.opened) + ' ' + time(j.opened)}{' '}
                    · {lookupLabel(j.mode)}
                    {previous && tr(' · Earlier', ' · 上一次')}
                  </strong>
                  <span className="tripMeta">{endpointLabels(j.from, j.to, ambiguous).join(' → ')}</span>
                </span>
                {!editing && <ChevronRight size={16} className="recentArrow" aria-hidden />}
              </button>
            </article>
          )
        }
        const m = meta[j.id],
          name = serviceName(j)
        const first = transport(j)[0]
        const Vehicle = first?.mode && first.mode !== 'walk' ? vehicles[first.mode] : null
        const now = demo ? DEMO_NOW : Date.now()
        const { scheduled, original, forecast } = firstDeparture(j, m.changes, now)
        const warning = tripWarning(j, m.changes, now)
        const active = j.id === selected
        const checked = editing && chosen.has(j.id)
        return (
          <article
            key={j.id}
            className={
              'recentRow' + (checked ? ' checked' : '') + (!editing && active ? ' isCurrent' : '')
            }
          >
            <button
              className="recentTrip"
              type="button"
              disabled={busy}
              role={editing ? 'checkbox' : undefined}
              aria-checked={editing ? checked : undefined}
              aria-current={active && !editing ? 'true' : undefined}
              onClick={() => (editing ? toggle(j.id) : onOpen(j))}
            >
              {editing ? (
                <span className="tickbox">{checked && <Check size={16} />}</span>
              ) : Vehicle ? (
                <span className={'tripVehicle ' + first.mode}>
                  <Vehicle size={19} />
                </span>
              ) : null}
              <span className="tripCopy">
                <strong className="tripName">
                  {original} · {name}
                </strong>
                <span className="tripMeta">
                  {endpointLabels(j.from, j.to, ambiguous).join(' → ')}
                  {!editing && m.pinned && <BookmarkCheck aria-label={tr('Kept', '已保留')} size={14} />}
                  {j.id === followed && <BellRing aria-label={tr('Alerts on', '提醒已开')} size={14} />}
                </span>
                {(warning || forecast) && <span className="tripChange">{warning || forecast}</span>}
              </span>
              {!editing &&
                (active ? (
                  <span className="tripCurrent">{tr('Current', '当前')}</span>
                ) : (
                  <ChevronRight size={16} className="recentArrow" />
                ))}
            </button>
            {editing && (
              <button
                type="button"
                className="pinTrip"
                aria-label={
                  (m.pinned ? tr('Stop keeping ', '取消保留 ') : tr('Keep ', '保留 ')) +
                  name +
                  ' ' +
                  time(scheduled)
                }
                aria-pressed={m.pinned}
                title={
                  m.pinned
                    ? tr('Stop keeping', '取消保留')
                    : tr('Keep past auto-delete', '保留，免于自动清理')
                }
                disabled={busy}
                onClick={() => pin(j)}
              >
                {m.pinned ? <BookmarkCheck size={17} /> : <Bookmark size={17} />}
                {m.pinned ? tr('Kept', '已保留') : tr('Keep', '保留')}
              </button>
            )}
          </article>
        )
      })}
    </>
  )
}
