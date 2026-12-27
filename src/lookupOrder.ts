// A tab can disappear at any time. Keep two counters per group rather than
// one record per browser tab. A successful write supersedes older starts.
// Clearing history invalidates the entire group, including outstanding IDs.
import * as v from 'valibot'
const counter = v.pipe(v.number(), v.safeInteger(), v.minValue(0))
const pending = v.object({ group: v.pipe(v.string(), v.uuid()), started: counter, written: counter })

export function reserveSearch(current: unknown) {
  const previous = v.safeParse(pending, current)
  const order = previous.success
    ? previous.output
    : { group: crypto.randomUUID(), started: 0, written: 0 }
  const next = { ...order, started: order.started + 1 }
  return { id: 'preview-' + next.group + '-' + next.started, next }
}

export function acceptSearch(current: unknown, id: string) {
  const parsed = v.safeParse(pending, current)
  if (!parsed.success) return
  const order = parsed.output
  const ticket = Number(id.slice(id.lastIndexOf('-') + 1))
  if (
    !Number.isSafeInteger(ticket) ||
    ticket <= order.written ||
    ticket > order.started ||
    id !== 'preview-' + order.group + '-' + ticket
  )
    return
  return { ...order, written: ticket }
}
