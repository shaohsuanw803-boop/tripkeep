import { tr } from './language.ts'
import { RefreshCw } from 'lucide-react'
import type { Journey, Change } from './types.ts'
import { time, day, isFresh } from './utils.ts'

export type Lookup = 'ready' | 'offline' | 'disabled'

type Props = {
  j: Journey
  now: number
  changes: Change[]
  refresh: () => void
  busy: boolean
  ended: boolean
  canRecheck: boolean
  lookup: Lookup
}

export function TripStatus({ j, now, changes, refresh, busy, ended, canRecheck, lookup }: Props) {
  if (j.source === 'demo') return null
  const stale = changes.some((c) => !isFresh(c, now) || c.status === 'unknown')
  const checked = changes.filter((c) => isFresh(c, now) && c.status !== 'unknown')
  const official =
    checked.length > 0 &&
    checked.every((item) => item.origin === 'victoria') &&
    !stale &&
    !ended &&
    lookup === 'ready'
  const checkedAt = checked.length ? Math.min(...checked.map((c) => c.checkedAt)) : undefined
  return (
    <div className="liveStatus">
      <span role="status">
        {official ? tr('Transport Victoria', '维州交通') : day(j.legs[0].start)} ·{' '}
        {ended
          ? tr('Original plan', '原计划')
          : lookup !== 'ready'
            ? lookup === 'offline'
              ? tr('Saved offline', '离线回看')
              : tr('Saved', '本机记录')
            : stale
              ? tr('Check status', '车况待核实')
              : checkedAt
                ? tr('Checked ', '查于 ') + time(checkedAt)
                : tr('Scheduled', '原定时刻')}
      </span>
      {(!ended || canRecheck) && lookup === 'ready' && (
        <button className="refreshBtn" onClick={refresh} disabled={busy}>
          <RefreshCw size={14} className={busy ? 'spin' : ''} />
          {busy
            ? tr('Refreshing', '刷新中')
            : ended
              ? tr('Check service', '核对这班车')
              : tr('Refresh', '刷新车况')}
        </button>
      )}
    </div>
  )
}
