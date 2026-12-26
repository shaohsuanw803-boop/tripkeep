import type { IncomingMessage, ServerResponse } from 'node:http'
import { VictoriaUnavailable, type VictoriaWatch } from './victoria.ts'
import {
  featuresPath,
  updatesPath,
  pollAfterHeader,
  cloudPath,
  safePhrase,
} from '../src/cloudContract.ts'
import { attachSpeech, type SpeechOptions } from './streaming.ts'
import { infer } from './intent.ts'
import { connectionPage, connectionMessage } from './connectLanguage.ts'
import { newConnections } from './connections.ts'
import type { VictoriaStore } from './victoriaStore.ts'
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'

const prefix = '/api/tripkeep/'
function loopback(request: IncomingMessage) {
  const host = request.headers.host
  const origin = request.headers.origin
  if (!host || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/u.test(host)) return false
  if (!['::1', '127.0.0.1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? ''))
    return false
  if (
    request.headers['sec-fetch-site'] &&
    !['same-origin', 'none'].includes(request.headers['sec-fetch-site'])
  )
    return false
  return (
    (request.method === 'GET' && !origin) || origin === 'http://' + host || origin === 'https://' + host
  )
}
async function readSmallJSON(req: IncomingMessage) {
  if (!/^application\/json(?:;\s*charset=utf-8)?$/iu.test(req.headers['content-type'] ?? '')) return
  if (Number(req.headers['content-length']) > 12_288) return
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > 12_288) return
    parts.push(part)
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'))
  } catch {
    return
  }
}
// Only the local Vite host for this project holds keys. A static site is entirely local.
// This is deliberately not a public API or a generic model proxy.
export function gateway(
  env: Record<string, string | undefined>,
  watch?: VictoriaWatch,
  send: typeof fetch = fetch,
  speech?: SpeechOptions,
  store?: VictoriaStore,
) {
  const services = newConnections(env, watch, send, store)
  const stopSpeech = speech && attachSpeech(speech, loopback, () => services.config)
  const attempts: number[] = []
  let busy = false
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = req.url ?? ''
    if (!path.startsWith(prefix)) return next()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const respond = (code: number, data: unknown = {}) => {
      if (res.destroyed || res.writableEnded) return
      res.statusCode = code
      res.end(JSON.stringify(data))
    }
    if (!loopback(req)) return respond(403)
    const setup = prefix + 'connect'
    if ((path === setup || path === setup + '?lang=zh') && req.method === 'GET') {
      // The key form is a standalone, uncached document. No map, analytics,
      // third-party scripts, navigation submissions or credential reflection.
      const nonce = randomBytes(18).toString('base64')
      let page: string
      try {
        page = readFileSync(new URL('./connect.html', import.meta.url), 'utf8').replaceAll(
          '__NONCE__',
          nonce,
        )
      } catch {
        return respond(503)
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'nonce-" +
          nonce +
          "'; script-src 'nonce-" +
          nonce +
          "'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
      )
      res.setHeader('X-Frame-Options', 'DENY')
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
      res.setHeader('Referrer-Policy', 'strict-origin')
      res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()')
      res.end(connectionPage(page, path.endsWith('?lang=zh')))
      return
    }
    if (path === setup + '/state' && req.method === 'GET') {
      // The launcher must not pair a new English UI with a legacy proxy.
      res.setHeader('X-Tripkeep-Bridge', '3')
      return respond(200, services.state())
    }
    if (path === featuresPath && req.method === 'GET')
      return respond(200, {
        ai: services.config?.provider,
        victoria: !!services.watch,
        speech: speech && services.config?.provider === 'qianwen-cn' ? 'qianwen-cn' : undefined,
      })
    if (req.method !== 'POST' || (path !== cloudPath && path !== updatesPath && path !== setup))
      return respond(404)
    if (path === setup && req.headers['x-tripkeep-setup'] !== '1') return respond(403)
    const controller = new AbortController()
    res.once('close', () => {
      if (!res.writableEnded) controller.abort()
    })
    try {
      const body = await readSmallJSON(req)
      if (!body || typeof body !== 'object' || Array.isArray(body)) return respond(400)
      if (path === setup) {
        const previous = services.config
        const result = await services.change(body, controller.signal)
        if (previous !== services.config) stopSpeech?.()
        if ('retryAfter' in result.body && result.body.retryAfter)
          res.setHeader('Retry-After', String(result.body.retryAfter))
        if (req.headers['x-tripkeep-language'] === 'en' && 'message' in result.body)
          return respond(result.status, {
            ...result.body,
            message: connectionMessage(result.body.message),
          })
        return respond(result.status, result.body)
      }
      if (path === updatesPath) {
        if (!services.watch) return respond(503)
        const observations = await services.watch(body, controller.signal, (seconds) => {
          if (!res.destroyed) res.setHeader(pollAfterHeader, String(seconds))
        })
        return respond(200, observations)
      }
      const config = services.config
      if (!config) return respond(503)
      if (
        Object.keys(body).length !== 2 ||
        body.provider !== config.provider ||
        !safePhrase(body.phrase)
      )
        return respond(400)
      const now = Date.now()
      while (attempts.length && attempts[0] <= now - 60_000) attempts.shift()
      if (busy || attempts.length >= 12 || now - (attempts.at(-1) ?? 0) < 700) return respond(429)
      attempts.push(now)
      busy = true
      try {
        let timedOut = false
        const answer = await infer(config, body.phrase, controller.signal, send, undefined, () => {
          timedOut = true
        })
        return answer
          ? respond(200, answer)
          : timedOut
            ? respond(504, { error: 'timeout' })
            : respond(503)
      } finally {
        busy = false
      }
    } catch (error) {
      if (
        path === updatesPath &&
        !res.destroyed &&
        error instanceof VictoriaUnavailable &&
        error.retryAfter
      )
        res.setHeader('Retry-After', String(error.retryAfter))
      return respond(503)
    }
  }
}
