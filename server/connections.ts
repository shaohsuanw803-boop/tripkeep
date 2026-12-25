import { isProvider, isQwenProvider, type Provider } from '../src/cloudContract.ts'
import { providerIssue, retrySeconds } from './providerErrors.ts'
import { cloudConfig, infer } from './intent.ts'
import { createVictoria } from './victoria.ts'
import { victoriaSession, type VictoriaSaveIssue, type VictoriaStore } from './victoriaStore.ts'
import type { Change } from '../src/types.ts'

type Watch = ((body: unknown, signal: AbortSignal) => Promise<Change[]>) &
  Partial<Pick<ReturnType<typeof createVictoria>, 'probe'>>
type ErrorCode =
  | 'denied'
  | 'quota'
  | 'busy'
  | 'missing'
  | 'storage'
  | 'locked'
  | 'unreachable'
  | 'response'
  | 'timeout'
  | 'invalid'
  | 'incomplete'
  | 'wrongProduct'
  | 'provider'
type Issue = {
  source: 'local' | 'provider' | 'network' | 'verify'
  status?: number
  code?: string
  message?: string
  retryAfter?: number
}
function problem(status: number, error: ErrorCode, issue: Issue = { source: 'local' }) {
  return { status, body: { error, ...issue } }
}
function keyIssue(service: Provider, key: string): ErrorCode | undefined {
  if (/\.\.\.|[*"'{}]/u.test(key)) return 'incomplete'
  // Workspace keys can contain dots. A dot alone does not identify a GLM key.
  if (isQwenProvider(service)) {
    if (/^sk-(?:sp|cp)-/iu.test(key)) return 'wrongProduct'
    if (!/^sk-.+/iu.test(key) || /^sk-ws-$/iu.test(key)) return 'incomplete'
    return
  }
  if (/^sk-ws-/iu.test(key)) return 'wrongProduct'
  if (service === 'glm-cn' && !/^[^.]+\.[^.]+$/u.test(key)) return 'incomplete'
}
const maxChecks = 8

// Instance lifetime = one loopback server. A temporary connection has no
// filesystem representation, storage token, read-back API or external fallback.
export function newConnections(
  env: Record<string, string | undefined>,
  initialWatch: Watch | undefined,
  send: typeof fetch,
  store?: VictoriaStore,
) {
  const fixedModel = cloudConfig(env)
  const fixedWatch = initialWatch
  let config = fixedModel
  let watch = initialWatch
  let remembered = false
  let unreadable = false
  let account: ReturnType<typeof victoriaSession> | undefined
  let saveIssue: VictoriaSaveIssue | undefined
  if (store && !fixedWatch) {
    try {
      const saved = store.read()
      if (saved) {
        watch = createVictoria(saved, send)
        account = victoriaSession(store, saved)
        remembered = true
      }
    } catch {
      // A different Windows login or a damaged file must not block session use.
      unreadable = true
    }
  }
  const busy = new Set<string>()
  const checks = new Map<Provider | 'victoria', number[]>()
  // Only the latest recognised status is kept for a short local support check.
  // Do not retain a submitted key on failure, a prompt, upstream text or an account identifier.
  let recent:
    | { service: Provider; source: Issue['source']; status: number; code?: string; until: number }
    | undefined
  const storageState = () => ({
    victoriaSaveSession: remembered || unreadable ? undefined : account?.revision,
    victoriaSaveIssue: saveIssue,
  })
  const state = () => ({
    setupVersion: 2,
    qianwenPlatform: true,
    lastAIError:
      recent && recent.until > Date.now()
        ? { service: recent.service, source: recent.source, status: recent.status, code: recent.code }
        : undefined,
    ai: config?.provider,
    victoria: !!watch,
    fixedAI: !!fixedModel,
    fixedVictoria: !!fixedWatch,
    ...(store && !fixedWatch
      ? {
          canRememberVictoria: true,
          rememberedVictoria: remembered,
          unreadableVictoria: unreadable,
          ...storageState(),
        }
      : {}),
  })
  return {
    get config() {
      return config
    },
    get watch() {
      return watch
    },
    state,
    async change(input: unknown, signal: AbortSignal) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) return problem(400, 'invalid')
      const { service, action, key } = input as Record<string, unknown>
      const vic = service === 'victoria'
      if (
        (!vic && !isProvider(service)) ||
        !['connect', 'check', 'disconnect'].includes(String(action)) ||
        typeof action !== 'string'
      )
        return problem(400, 'invalid')
      const connecting = action === 'connect'
      const remember = Object.hasOwn(input, 'remember')
      const retrySave = remember && action === 'check'
      const saveSession = (input as Record<string, unknown>).saveSession
      if (
        remember &&
        (!vic ||
          (!connecting && !retrySave) ||
          !store ||
          fixedWatch ||
          (input as Record<string, unknown>).remember !== true)
      )
        return problem(400, 'invalid')
      if (
        Object.keys(input).length !== (remember ? 4 : connecting ? 3 : 2) ||
        (!connecting && Object.hasOwn(input, 'key')) ||
        (retrySave && (typeof saveSession !== 'string' || !saveSession))
      )
        return problem(400, 'invalid')
      if (
        connecting &&
        (typeof key !== 'string' || !/^[!-~]{1,1024}$/u.test(key) || (vic && key.length > 512))
      )
        return problem(400, 'invalid')
      const reject = (status: number, error: ErrorCode, issue: Issue = { source: 'local' }) => {
        if (!vic)
          recent = {
            service,
            status,
            source: issue.source,
            code: issue.code,
            until: Date.now() + 5 * 60_000,
          }
        return problem(status, error, issue)
      }
      const scope = vic ? 'vic' : 'ai'
      if (busy.has(scope)) return problem(409, 'busy')
      if (action !== 'check' && (vic ? fixedWatch : fixedModel)) return problem(409, 'locked')
      if (!connecting && (vic ? !watch : config?.provider !== service)) return problem(409, 'missing')
      if (retrySave && (remembered || unreadable || !account || saveSession !== account.revision))
        return problem(409, 'locked')
      if (action === 'disconnect') {
        if (vic) {
          try {
            account?.forget(remembered)
          } catch {
            return problem(500, 'storage')
          }
          account = undefined
          saveIssue = undefined
          remembered = false
          watch = undefined
        } else {
          config = undefined
          recent = undefined
        }
        return { status: 200, body: { disconnected: true } }
      }
      if (connecting && (vic ? watch : config)) return problem(409, 'locked')
      if (connecting && !vic && typeof key === 'string') {
        const format = keyIssue(service, key)
        if (format) return reject(400, format)
      }
      const start = Date.now()
      // A tram verification or a rejected GLM call must not block a different provider.
      const calls = checks.get(service) ?? []
      while (calls.length && calls[0] <= start - 60_000) calls.shift()
      if (calls.length >= maxChecks)
        return reject(429, 'quota', {
          source: 'local',
          retryAfter: Math.ceil((calls[0] + 60_000 - start) / 1000),
        })
      calls.push(start)
      checks.set(service, calls)
      busy.add(scope)
      let upstream = 0
      const deadline = AbortSignal.timeout(12_000)
      const limit = AbortSignal.any([deadline, signal])
      let issue: Issue | undefined
      const checked: typeof fetch = async (url, init) => {
        const r = await send(url, init)
        upstream = r.status
        if (!r.ok) {
          issue = { source: 'provider', status: r.status, retryAfter: retrySeconds(r.headers) }
          if (!vic) issue = await providerIssue(service, r)
        }
        return r
      }
      try {
        if (vic) {
          const candidate = connecting ? createVictoria(String(key), checked) : watch
          if (!candidate?.probe) return problem(409, 'missing')
          const report = await candidate.probe(limit)
          limit.throwIfAborted()
          if (connecting) {
            watch = candidate
            account = store ? victoriaSession(store, String(key)) : undefined
          }
          if (account && (remember || remembered)) {
            // A check without opt-in may confirm an existing save but never writes.
            saveIssue = remember ? account.save() : account.verify()
            remembered = !saveIssue
            if (remembered) unreadable = false
          }
          return {
            status: 200,
            body: {
              ...report,
              ms: Date.now() - start,
              ...(store ? { remembered, ...storageState() } : {}),
            },
          }
        }
        const candidate = connecting
          ? cloudConfig({ TRIPKEEP_AI_KEY: String(key), TRIPKEEP_AI_PROVIDER: service })
          : config
        if (!candidate || candidate.provider !== service) return problem(400, 'invalid')
        const response = await infer(candidate, '从 P0 去 P1', limit, checked, 11_500)
        limit.throwIfAborted()
        if (response?.intent !== 'go' || response.from !== 'P0' || response.to !== 'P1')
          throw new Error('No classification')
        recent = undefined
        if (connecting) config = candidate
        return { status: 200, body: { ms: Date.now() - start, verified: true } }
      } catch {
        if (issue) {
          const reason =
            upstream === 429 ? 'quota' : upstream === 401 || upstream === 403 ? 'denied' : 'provider'
          return reject(upstream >= 400 && upstream <= 599 ? upstream : 502, reason, issue)
        }
        if (deadline.aborted || Date.now() - start >= 11_450)
          return reject(504, 'timeout', { source: 'network' })
        return upstream
          ? reject(502, 'response', { source: 'verify', status: upstream })
          : reject(503, 'unreachable', { source: 'network' })
      } finally {
        busy.delete(scope)
      }
    },
  }
}
