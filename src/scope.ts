import type { Journey } from './types.ts'

// A demo is a different local workspace. Opening it must never change what the passenger last saw.
export const demoMode =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('demo') === '1'
export const waitDemo = demoMode && new URLSearchParams(window.location.search).get('view') === 'wait'
export const databaseName = waitDemo
  ? 'tripkeep-wait-v22'
  : demoMode
    ? 'tripkeep-showcase'
    : 'tripkeep-local'
export const scoped = (key: string) =>
  waitDemo ? key + '-wait-v22' : demoMode ? key + '-showcase' : key
export const belongsHere = (j: Journey) =>
  typeof window === 'undefined' || j.source === (demoMode ? 'demo' : 'live')
export function switchMode(demo: boolean, view?: 'history' | 'sample') {
  const target = new URL(window.location.pathname, window.location.origin)
  if (demo) target.searchParams.set('demo', '1')
  if (view) target.searchParams.set('view', view)
  window.location.replace(target.href)
}
