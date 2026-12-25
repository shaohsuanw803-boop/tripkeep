import type { VenueOrigin } from './venueData.ts'
import { tr } from './language.ts'

const minute = 60_000
const lifetime = 15 * minute
export type Conditions = {
  at: number
  degrees: number
  wind: number
  rain: number
  code: number
  sunrise?: number
  sunset?: number
}
const melbourneDate = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'Australia/Melbourne',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
})
export const sameDayHere = (first: number, second: number) =>
  melbourneDate.format(first) === melbourneDate.format(second)
export type Forecast = { value: Conditions; stale: boolean }
type CacheItem = { value: Conditions; savedAt: number }
const current = 'temperature_2m,weather_code,wind_speed_10m,precipitation'
const endpoint = 'https://api.open-meteo.com/v1/forecast'

// Coordinates of a public venue only, rounded to roughly one kilometre.
// No device location, user question, itinerary, name or referring page.
export function weatherCell({ lat, lon }: VenueOrigin) {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -38.7 ||
    lat > -37.2 ||
    lon < 144 ||
    lon > 146.2
  )
    throw new Error('Outside Melbourne')
  return { latitude: lat.toFixed(2), longitude: lon.toFixed(2) }
}
const within = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
export function readConditions(raw: unknown, now: number): Conditions {
  const {
    current: c,
    current_units: u,
    daily: d,
    daily_units: du,
  } = raw as {
    daily?: Record<string, unknown>
    daily_units?: Record<string, unknown>
    current?: Record<string, unknown>
    current_units?: Record<string, unknown>
  }
  if (
    !c ||
    !u ||
    u.time !== 'unixtime' ||
    u.temperature_2m !== '°C' ||
    u.wind_speed_10m !== 'km/h' ||
    u.precipitation !== 'mm' ||
    !within(c.time, (now - 30 * minute) / 1000, (now + minute) / 1000) ||
    !Number.isSafeInteger(c.time) ||
    !within(c.temperature_2m, -35, 58) ||
    !within(c.wind_speed_10m, 0, 350) ||
    !within(c.precipitation, 0, 500) ||
    !within(c.weather_code, 0, 99) ||
    !Number.isInteger(c.weather_code)
  )
    throw new Error('No recent conditions')
  const sun = (key: 'sunrise' | 'sunset') => {
    const list = d?.[key]
    const value = Array.isArray(list) ? list[0] : undefined
    if (
      du?.[key] === 'unixtime' &&
      within(value, now / 1000 - 86400, now / 1000 + 86400) &&
      Number.isSafeInteger(value) &&
      sameDayHere(value * 1000, now)
    )
      return value * 1000
  }
  const sunrise = sun('sunrise'),
    sunset = sun('sunset')
  return {
    ...(sunrise && sunset && sunrise < sunset ? { sunrise, sunset } : {}),
    at: c.time * 1000,
    degrees: c.temperature_2m,
    wind: c.wind_speed_10m,
    rain: c.precipitation,
    code: c.weather_code,
  }
}
export const isOldWeather = (value: Conditions, now = Date.now()) =>
  now - value.at >= 30 * minute || value.at > now + minute
export function weatherCode(code: number) {
  if (code === 0) return tr('Clear', '晴')
  if (code === 1) return tr('Mostly clear', '晴间多云')
  if (code === 2) return tr('Partly cloudy', '局部多云')
  if (code === 3) return tr('Overcast', '阴天')
  if (code === 45 || code === 48) return tr('Fog', '雾')
  if ([51, 53, 55, 56, 57].includes(code)) return tr('Drizzle', '毛毛雨')
  if ([61, 63, 65, 66, 67].includes(code)) return tr('Rain', '雨')
  if ([71, 73, 75, 77, 85, 86].includes(code)) return tr('Snow', '雪')
  if ([80, 81, 82].includes(code)) return tr('Showers', '阵雨')
  if ([95, 96, 99].includes(code)) return tr('Thunderstorms', '雷暴')
  return tr('Weather', '天气')
}

// One in-flight read per grid cell, bounded RAM and no persistent location log.
// A previous forecast may be explicitly labelled and shown for up to one hour.
export function weatherClient(send: typeof fetch = fetch, clock: () => number = Date.now) {
  const cache = new Map<string, CacheItem>()
  const running = new Map<string, Promise<Forecast>>()
  let retryAfter = 0
  return async function conditions(point: VenueOrigin): Promise<Forecast> {
    const area = weatherCell(point)
    const key = area.latitude + ',' + area.longitude
    const now = clock()
    for (const [k, v] of cache) if (now - v.value.at >= 60 * minute || v.savedAt > now) cache.delete(k)
    const last = cache.get(key)
    if (
      last &&
      now - last.savedAt < lifetime &&
      sameDayHere(last.savedAt, now) &&
      !isOldWeather(last.value, now)
    )
      return { value: last.value, stale: false }
    const pending = running.get(key)
    if (pending) return pending
    const fallback = (): Forecast => {
      if (last && clock() - last.value.at < 60 * minute && clock() >= last.value.at)
        return { value: last.value, stale: true }
      throw new Error('Weather temporarily unavailable')
    }
    if (retryAfter > now || running.size >= 4) return fallback()
    const url =
      endpoint +
      '?' +
      new URLSearchParams({
        ...area,
        current,
        daily: 'sunrise,sunset',
        forecast_days: '1',
        wind_speed_unit: 'kmh',
        temperature_unit: 'celsius',
        timeformat: 'unixtime',
        timezone: 'Australia/Melbourne',
      })
    const request = (async (): Promise<Forecast> => {
      try {
        const response = await send(url, {
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
          signal: AbortSignal.timeout(6500),
        })
        if (response.status === 429) {
          // Quotas apply across the weather service, even for different places.
          const raw = response.headers.get('Retry-After') ?? ''
          const seconds = /^\d+$/.test(raw) ? Number(raw) : (Date.parse(raw) - clock()) / 1000
          retryAfter = Math.max(
            retryAfter,
            clock() + Math.min(86400, Math.max(60, seconds || 60)) * 1000,
          )
        }
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
          return fallback()
        const value = readConditions(await response.json(), clock())
        if (last && last.value.at > value.at) return fallback()
        cache.delete(key)
        if (cache.size >= 16) cache.delete(cache.keys().next().value!)
        cache.set(key, { value, savedAt: clock() })
        return { value, stale: false }
      } catch {
        return fallback()
      }
    })()
    running.set(key, request)
    try {
      return await request
    } finally {
      running.delete(key)
    }
  }
}
export const conditionsAt = weatherClient()
