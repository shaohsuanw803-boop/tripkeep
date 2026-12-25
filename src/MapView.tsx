import { tr } from './language.ts'
import { stopLabel } from './stopNames.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Map as GLMap, StyleSpecification } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import {
  Focus,
  Minus,
  Plus,
  MapPin,
  TrainFront,
  CarFront,
  Footprints,
  Bus,
  TramFront,
  LocateFixed,
  GraduationCap,
  Landmark,
} from 'lucide-react'
import type { Journey, Point } from './types.ts'
import { endpointName, landmarks, locationLabel } from './places.ts'
import { landmarkVenue } from './venueData.ts'
import { demoMode } from './scope.ts'
import { usePlaceViewer } from './PlaceViewer.tsx'
import { PointPicker } from './PointPicker.tsx'
import type { MapSearch } from './Planner.tsx'
import { centre, type SearchOrigin } from './searchOrigin.ts'
import { accessGaps, type RoadRoute } from './road.ts'
import { WebMercatorViewport, fitBounds } from '@math.gl/web-mercator'
import { bbox } from '@turf/bbox'
import { coords, line, color, short } from './utils.ts'

type XY = [number, number]
type View = { center: XY; zoom: number }

// Keep the original coordinates and offset just the numbered buttons. The
// short leaders connect close neighbours to their real map positions.
function matchLabels(anchors: XY[], width: number, height: number) {
  const placed: XY[] = []
  return anchors.map(([x, y], index) => {
    if (x < 0 || x > width || y < 0 || y > height) return
    const usable = ([left, top]: XY) =>
      left >= 21 &&
      left <= width - 21 &&
      top >= 22 &&
      top <= height - 36 &&
      !(top < 78 && (left < 83 || left > width - 130)) &&
      !(top > height - 100 && left < 180) &&
      !(top > height - 200 && left > width - 78 && height > 400) &&
      placed.every(([a, b]) => Math.hypot(a - left, b - top) >= 40)
    const candidates: XY[] = [[x, y]]
    for (const radius of [34, 46, 68, 88]) {
      for (let step = 0; step < 12; step++) {
        const angle = (step * Math.PI) / 6
        candidates.push([x + Math.cos(angle) * radius, y + Math.sin(angle) * radius])
      }
    }
    const slot =
      candidates.find(
        (p, i) =>
          usable(p) &&
          (!i || anchors.every(([a, b], j) => index === j || Math.hypot(a - p[0], b - p[1]) >= 23)),
      ) ?? candidates.find(usable)
    if (!slot) return
    placed.push(slot)
    return { left: slot[0], top: slot[1], x, y }
  })
}
function frame(points: XY[], width: number, height: number, maxZoom = 16): View {
  const [west, south, east, north] = bbox({ type: 'MultiPoint', coordinates: points })
  const { longitude, latitude, zoom } = fitBounds({
    width: Math.max(1, width),
    height: Math.max(1, height),
    bounds: [
      [west, south],
      [east, north],
    ],
    minExtent: 0.00001,
    maxZoom,
  })
  return { center: [longitude, latitude], zoom }
}
function fit(points: XY[], w: number, h: number, small: boolean) {
  const width = Math.max(w - (small ? 120 : 290), 140)
  const height = h < 265 ? Math.max(42, h - 162) : Math.max(h - (small ? 184 : 240), 90)
  return frame(points, width, height)
}
function tune(style: StyleSpecification) {
  const palette: Record<string, string> = {
    background: '#f4f4ef',
    park: '#d2eac4',
    landcover_wood: '#c0e1b4',
    water: '#b6dcde',
    waterway: '#b0d9d9',
    building: '#e4e2de',
    landuse_residential: '#eae9e5',
    highway_major_casing: '#e0dfd6',
    highway_major_inner: '#ffffff',
    highway_minor: '#ffffff',
    highway_motorway_inner: '#fffdfa',
    highway_motorway_casing: '#e1dbce',
  }
  for (const l of style.layers) {
    if (l.type === 'symbol') {
      l.paint = {
        ...l.paint,
        'text-color': l.id.includes('water') ? '#47797d' : '#606d62',
        'text-halo-color': '#fafbf8',
        'text-halo-width': 1.4,
      }
    } else if (l.id in palette && l.paint) {
      Object.assign(l.paint, { [l.type + '-color']: palette[l.id] })
    }
    if (l.id === 'park' && l.type === 'fill') l.paint = { ...l.paint, 'fill-opacity': 0.9 }
  }
  // Keep local parkland visible at street zoom and omit irrelevant motorway shields.
  style.layers = style.layers.filter((l) => !l.id.includes('shield'))
  const water = style.layers.findIndex((l) => l.id === 'water')
  if (water >= 0)
    style.layers.splice(
      water,
      0,
      {
        id: 'local-green',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        filter: ['in', ['get', 'class'], ['literal', ['grass', 'wood', 'meadow', 'grassland', 'scrub']]],
        paint: { 'fill-color': '#cce6bf', 'fill-opacity': 0.9 },
      },
      {
        id: 'local-gardens',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landuse',
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['park', 'garden', 'recreation_ground', 'pitch', 'playground', 'village_green']],
        ],
        paint: { 'fill-color': '#d6edc6' },
      },
    )
  return style
}
export const vehicles = { train: TrainFront, tram: TramFront, bus: Bus }

// The fallback shows the exact route geometry without pretending to have street tiles.
function Sketch({ project, demo }: { project: (p: XY) => XY; demo: boolean }) {
  const pts = (p: XY[]) => p.map((q) => project(q).join(',')).join(' ')
  const roads = Array.from({ length: 32 }, (_, i) => i - 16)
  return (
    <svg className="sketch" width="100%" height="100%" aria-hidden>
      <defs>
        <pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse">
          <circle cx="12" cy="12" r="1.4" fill="#dae1d9" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#dots)" />
      {demo && (
        <g>
          <polygon
            fill="#cce8d2"
            points={pts([
              [144.9701, -37.8005],
              [144.9749, -37.8011],
              [144.974, -37.8082],
              [144.969, -37.8074],
            ])}
          />
          <polygon
            fill="#cce8d2"
            points={pts([
              [144.9518, -37.8092],
              [144.9561, -37.8095],
              [144.9556, -37.8126],
              [144.9515, -37.8122],
            ])}
          />
          <g fill="none" stroke="#fff" strokeWidth={4}>
            {roads.map((n) => (
              <polyline
                key={'x' + n}
                points={pts([
                  [144.945 + n * 0.0021, -37.818 - n * 0.0007],
                  [144.956 + n * 0.0021, -37.797 - n * 0.0007],
                ])}
              />
            ))}
            {roads.map((n) => (
              <polyline
                key={'y' + n}
                points={pts([
                  [144.933 - n * 0.0007, -37.809 - n * 0.0015],
                  [144.997 - n * 0.0007, -37.83 - n * 0.0015],
                ])}
              />
            ))}
          </g>
          <polyline
            fill="none"
            stroke="#b3d9d7"
            strokeWidth={26}
            points={pts([
              [144.929, -37.821],
              [144.95, -37.824],
              [144.962, -37.8218],
              [144.9703, -37.82],
              [144.976, -37.821],
              [144.98, -37.827],
            ])}
          />
          {(
            [
              [144.9501, -37.8042, 'WEST MELBOURNE'],
              [144.971, -37.7987, 'CARLTON'],
              [144.9705, -37.815, 'MELBOURNE'],
              [144.946, -37.8181, 'DOCKLANDS'],
            ] as [number, number, string][]
          ).map(([x, y, t]) => (
            <text
              key={t}
              x={project([x, y])[0]}
              y={project([x, y])[1]}
              textAnchor="middle"
              fill="#68796e"
              fontSize={11}
              letterSpacing={2}
            >
              {t}
            </text>
          ))}
        </g>
      )}
    </svg>
  )
}

export default function MapView({
  journey: j,
  road,
  labels,
  landing,
  previewOnly,
  focus,
  locate,
  search,
  expanded,
  onPick,
  onReference,
  unfocus,
}: {
  landing?: boolean
  previewOnly?: boolean
  search?: MapSearch
  expanded?: boolean
  onReference?: (value: SearchOrigin) => void
  onPick?: (p: Point, index?: number) => void
  unfocus?: () => void
  journey?: Journey
  road?: RoadRoute
  labels?: string[]
  focus?: Point
  locate: (msg: string) => void
}) {
  const { view: card, open: openPlace } = usePlaceViewer()
  const branch = card?.place.point
  const root = useRef<HTMLDivElement>(null),
    map = useRef<GLMap | null>(null)
  const [size, setSize] = useState([900, 730]),
    [view, setView] = useState<View>({ center: [144.96, -37.81], zoom: 14 })
  const [ready, setReady] = useState(false),
    [me, setMe] = useState<Point>()
  const [w, h] = size,
    small = w < 600 || h < 490
  const paths = useMemo(() => j?.legs.map(line) ?? [], [j])
  const options = search?.matches ?? search?.options
  // Keep the distance origin stable while the map is fitting matches.
  // A one-off location expires with the blue dot. No location request here.
  const lastCentre = useRef<SearchOrigin>(centre)
  const [lon, lat] = view.center
  const useViewport = !branch && !options?.length && !j && !road
  useEffect(() => {
    if (useViewport) lastCentre.current = { source: 'map', point: { lon, lat } }
    if (me) {
      onReference?.({ source: 'location', point: me })
      return
    }
    const update = window.setTimeout(() => onReference?.(lastCentre.current), 90)
    return () => clearTimeout(update)
  }, [lon, lat, useViewport, me, onReference])
  const active = search?.points
  const fitted = useMemo<View>(() => {
    if (road) return fit([...road.path, coords(road.from), coords(road.to)], w, h, small)
    if (j) return fit([...paths.flat(), coords(j.from), coords(j.to)], w, h, small)
    if (landing)
      return frame(
        [
          [144.9456, -37.8249],
          [144.9786, -37.7965],
        ],
        w,
        Math.max(240, h - 140),
        13.8,
      )
    if (options?.length === 1) return { center: coords(options[0]), zoom: small ? 14 : 14.5 }
    if (options?.length) return fit(options.map(coords), w, h, small)
    const known = active?.filter((p): p is Point => !!p) ?? []
    if (known.length === 2) return fit(known.map(coords), w, h, small)
    if (known.length === 1 && small && h < 320) return { center: coords(known[0]), zoom: 14 }
    if (
      known.length === 1 &&
      (known[0].lat < -37.833 ||
        known[0].lat > -37.79 ||
        known[0].lon < 144.94 ||
        known[0].lon > 144.985)
    )
      return { center: coords(known[0]), zoom: small ? 11.9 : 13.1 }
    return frame(
      [
        [144.9415, -37.819],
        [144.9825, -37.8],
      ],
      w,
      Math.max(118, h - (small ? 75 : 152)),
      small ? 12.6 : 13.85,
    )
  }, [paths, j, w, h, small, active, options, landing, road])
  // This is a one-off fix. Never keep showing a past fix as a live location.
  const geoToken = useRef(0)
  useEffect(() => {
    setMe(undefined)
    const forget = () => {
      geoToken.current++
      setMe(undefined)
    }
    const onVisibility = () => {
      if (document.hidden) forget()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', forget)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', forget)
      geoToken.current++
    }
  }, [j?.id])
  useEffect(() => {
    if (!me) return
    const expire = window.setTimeout(() => setMe(undefined), 60_000)
    return () => window.clearTimeout(expire)
  }, [me])
  const jump = (v: View) => {
    setView(v)
    map.current?.jumpTo(v)
  }
  const latest = useRef(view)
  latest.current = view
  useEffect(() => {
    const node = root.current!
    const observer = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect
      setSize([width, height])
      map.current?.resize()
    })
    observer.observe(node)
    let alive = true
    const control = new AbortController()
    async function load() {
      try {
        const { Map } = await import('maplibre-gl')
        if (!alive) return
        const m = new Map({
          container: node,
          style: { version: 8, sources: {}, layers: [] },
          ...latest.current,
          attributionControl: false,
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
          maxZoom: 18,
          minZoom: 6,
          renderWorldCopies: false,
          canvasContextAttributes: { preserveDrawingBuffer: false },
        })
        map.current = m
        m.touchZoomRotate.disableRotation()
        m.on('move', () => {
          const { lat, lng } = m.getCenter()
          setView({ center: [lng, lat], zoom: m.getZoom() })
        })
        // Bind once. A reconnect only changes the style, never the event handlers.
        m.on('idle', () => {
          if (alive && m.getSource('openmaptiles') && m.isStyleLoaded())
            setReady(m.queryRenderedFeatures().some((f) => f.source === 'openmaptiles'))
        })
        m.on('sourcedata', (e) => {
          if (alive && e.sourceId === 'openmaptiles' && e.tile?.state === 'loaded') setReady(true)
        })
        let styleRequest = 0
        const loadStyle = async () => {
          const id = ++styleRequest
          try {
            const resp = await fetch('https://tiles.openfreemap.org/styles/positron', {
              signal: control.signal,
            })
            if (!resp.ok) throw new Error()
            const style = tune(await resp.json())
            if (alive && id === styleRequest) m.setStyle(style)
          } catch {
            if (alive && id === styleRequest) setReady(false)
          }
        }
        m.on('error', () => {
          if (!navigator.onLine) setReady(false)
        })
        node.addEventListener('reload-base', loadStyle, { signal: control.signal })
        await loadStyle()
      } catch {
        if (alive) setReady(false)
      }
    }
    const retry = () => node.dispatchEvent(new Event('reload-base'))
    window.addEventListener('online', retry)
    load()
    return () => {
      alive = false
      observer.disconnect()
      control.abort()
      window.removeEventListener('online', retry)
      map.current?.remove()
      map.current = null
    }
  }, [])
  useEffect(() => {
    if (focus && j) {
      geoToken.current++
      jump({ center: coords(focus), zoom: 16 })
    } else jump(fitted)
  }, [focus, fitted])
  // Opening a venue temporarily frames its pin above the phone sheet
  // or beside the desktop panel. Restore the exact camera on dismissal.
  useEffect(() => {
    if (!branch || j || road) return
    const anchor = latest.current
    const sheet = document.querySelector<HTMLDialogElement>('dialog.branchSheet')
    const canvas = root.current
    if (!sheet || !canvas) return
    const arrange = () => {
      const r = canvas.getBoundingClientRect(),
        panel = sheet.getBoundingClientRect()
      if (!r.width || !r.height) return
      const stacked = panel.width >= window.innerWidth - 26
      const hidden = stacked ? 0 : Math.max(0, panel.right - r.left)
      const height = stacked ? Math.min(r.height, panel.top - r.top) : r.height
      const x = (r.width + hidden) / 2
      const y = Math.min(r.height - 18, Math.max(62, height * 0.59))
      const zoom = Math.max(anchor.zoom, 14.8)
      const v = new WebMercatorViewport({
        width: r.width,
        height: r.height,
        longitude: branch.lon,
        latitude: branch.lat,
        zoom,
      })
      const [lng, lat] = v.getMapCenterByLngLatPosition({ lngLat: coords(branch), pos: [x, y] })
      jump({ center: [lng, lat], zoom })
    }
    const observer = new ResizeObserver(arrange)
    observer.observe(sheet)
    observer.observe(canvas)
    arrange()
    return () => {
      observer.disconnect()
      jump(anchor)
    }
  }, [branch, j, road])
  const viewport = useMemo(
    () =>
      new WebMercatorViewport({
        width: Math.max(1, w),
        height: Math.max(1, h),
        longitude: view.center[0],
        latitude: view.center[1],
        zoom: view.zoom,
      }),
    [view, w, h],
  )
  const project = (point: XY): XY => {
    const [x, y] = viewport.project(point)
    return [x, y]
  }
  const position = (p: Point) => {
    const [left, top] = project(coords(p))
    return { left, top }
  }
  const zoom = (d: number) => jump({ ...view, zoom: Math.min(18, Math.max(6, view.zoom + d)) })
  function locateMe() {
    if (!navigator.geolocation)
      return locate(tr('Location is unavailable on this device.', '此设备不支持定位'))
    const ticket = ++geoToken.current
    locate(tr('Finding your location…', '正在确定你的位置…'))
    navigator.geolocation.getCurrentPosition(
      ({ coords: c }) => {
        if (geoToken.current !== ticket) return
        const p = { lat: c.latitude, lon: c.longitude, name: '我的位置' }
        setMe(p)
        jump({ center: coords(p), zoom: 15 })
        locate(
          j || road
            ? tr('Located. Your route is unchanged.', '已定位，原路线未改变')
            : previewOnly
              ? tr('Location found', '已定位')
              : tr('Tap the blue dot to set your ', '已定位，点蓝点可填入') + hint,
        )
      },
      () => {
        if (geoToken.current === ticket)
          locate(tr('Check location permission and try again.', '无法取得位置，请检查定位权限'))
      },
      { timeout: 10000 },
    )
  }
  const rides = j?.legs.filter((l) => l.mode !== 'walk') ?? []
  const start = j ? project(coords(j.from)) : [0, 0],
    end = j ? project(coords(j.to)) : [0, 0]
  const displaced =
    !!focus ||
    Math.abs(fitted.zoom - view.zoom) > 0.01 ||
    Math.hypot(...project(fitted.center).map((p, i) => p - size[i] / 2)) > 4
  const roadPoints = road?.path.map((p) => project(p).join(',')).join(' ')
  // Keep the provider duration visible when the directions sheet is folded.
  // Use a visible section of the line, clear of both endpoint labels and controls.
  const roadLabel = (() => {
    if (!road || !roadPoints) return
    const a = project(coords(road.from)),
      b = project(coords(road.to))
    for (const fraction of [0.5, 0.38, 0.62]) {
      const [left, top] = project(road.path[Math.floor((road.path.length - 1) * fraction)])
      if (top < 82 || top > h - 64 || left < 28 || left > w - 38) continue
      if ([a, b].some(([x, y]) => Math.abs(x - left) < 230 && Math.abs(y - top) < 62)) continue
      return { left, top }
    }
  })()
  const RoadIcon = road?.mode === 'car' ? CarFront : Footprints
  const slots: XY[] = []
  const pins =
    search?.matches &&
    matchLabels(
      search.matches.map((p) => project(coords(p))),
      w,
      h,
    )
  const selected = options?.length ? [] : [j?.from ?? active?.[0], j?.to ?? active?.[1]]
  const pointCount = selected.filter(Boolean).length
  const hint = (search?.focused ?? 1) ? tr('destination', '终点') : tr('start', '起点')
  return (
    <section
      className="map"
      aria-label={
        road
          ? road.mode === 'walk'
            ? tr('Walking route map', '步行路线地图')
            : tr('Driving route map', '驾车路线地图')
          : j
            ? tr('Trip map', '行程地图')
            : tr('Melbourne map', '墨尔本地图')
      }
    >
      <div className="base" ref={root} style={{ opacity: ready ? 1 : 0 }} />
      {!ready && <Sketch project={project} demo={j?.source === 'demo' || !!(landing && previewOnly)} />}
      {ready && map.current && onPick && !previewOnly && !j && !road && !search?.result && (
        <PointPicker
          key={landing ? 'landing' : search?.focused}
          map={map.current}
          center={view.center}
          focused={landing ? undefined : search?.focused}
          onPick={onPick}
        />
      )}
      {branch && !j && !road && (
        <span className="branchPointer" style={position(branch)} aria-hidden>
          <MapPin size={42} strokeWidth={2} fill="#056b45" color="white" />
        </span>
      )}
      {!branch && pins && (
        <svg className="matchLeaders" width="100%" height="100%" aria-hidden>
          {pins.map(
            (label, i) =>
              label &&
              (label.x !== label.left || label.y !== label.top) && (
                <g key={i}>
                  <line x1={label.x} y1={label.y} x2={label.left} y2={label.top} />
                  <circle cx={label.x} cy={label.y} r="3.5" />
                </g>
              ),
          )}
        </svg>
      )}
      {!branch &&
        options?.map((p, i) => {
          const { left, top } = position(p)
          if (pins) {
            const label = pins[i]
            if (!label) return null
            return (
              <button
                className="mapMatch"
                key={i}
                type="button"
                style={{ left: label.left, top: label.top }}
                aria-label={tr('Choose result ', '选择结果 ') + (i + 1) + ' · ' + p.name}
                title={[p.name, p.detail].filter(Boolean).join(' · ')}
                onClick={() => {
                  const kind = search?.venueKinds?.[i]
                  if (kind && onPick)
                    openPlace({
                      place: { kind, point: p },
                      focused: search?.focused,
                      choose: (index) => onPick(p, index),
                    })
                  else onPick?.(p)
                }}
              >
                {i + 1}
              </button>
            )
          }
          // At city scale two adjacent campuses can share a touch target. Keep
          // their anchors and place their labels on opposing sides.
          const neighbour = options.find((other, index) => {
            if (index === i) return false
            const b = position(other)
            return Math.abs(b.left - left) < 48 && Math.abs(b.top - top) < 42
          })
          const west = neighbour ? position(neighbour).left > left : left > w / 2
          const name = p.name.includes(' · ')
            ? p.name.split(' · ').at(-1)
            : p.detail === 'Parkville'
              ? tr('UniMelb · Parkville', '墨大 · Parkville')
              : short(p.name)
          return (
            <button
              className={'poiChoice ' + (west ? 'west' : 'east') + (neighbour ? ' nearby' : '')}
              key={i}
              style={{ left, top }}
              aria-label={tr('Choose ', '选择 ') + p.name}
              onClick={() => onPick?.({ ...p })}
            >
              <span>
                <GraduationCap size={17} />
              </span>
              <b>{name}</b>
            </button>
          )
        })}
      {!j &&
        !road &&
        !options?.length &&
        !branch &&
        pointCount < 2 &&
        landmarks.map((p, n) => {
          if (demoMode && n > 1) return null
          if (selected.some((pt) => pt?.lat === p.lat && pt.lon === p.lon)) return null
          const [left, top] = project(coords(p))
          if (
            top < 42 ||
            (top < 88 && (w < 760 || left < 450 || left > w - 215)) ||
            (top > h - 150 && left > w - 72) ||
            top > h - 43 ||
            left < 25 ||
            left > w - 25 ||
            slots.some(([x, y]) => Math.abs(left - x) < 48 && Math.abs(top - y) < 42)
          )
            return null
          slots.push([left, top])
          const Icon = p.name.endsWith('Station')
            ? TrainFront
            : p.name.includes('University')
              ? GraduationCap
              : Landmark
          const name = short(p.name)
            .replace('University of Melbourne', 'Melbourne Uni')
            .replace('Melbourne Museum', w < 380 ? 'Museum' : 'Melbourne Museum')
            .replace('Monash University · Clayton', 'Monash')
          const label =
            (landing || ((!small || w > 340) && h > 210 && (!small || n !== 3))) &&
            Math.abs(left - w / 2) < w / 2 - 36
          const station = p.name.endsWith('Station')
          const guide = !demoMode ? landmarkVenue(p) : undefined
          if (previewOnly && !demoMode)
            return (
              <div
                key={n}
                aria-hidden
                className={'landmark decorative ' + (station ? 'station' : 'sight')}
                style={{ left, top }}
              >
                <span>
                  <Icon size={small ? 15 : 17} />
                </span>
                {label && <b>{name}</b>}
              </div>
            )
          return (
            <button
              key={n}
              type="button"
              className={'landmark ' + (p.name.endsWith('Station') ? 'station' : 'sight')}
              title={p.name}
              aria-label={
                guide ? tr('About ', '查看详情 ') + p.name : tr('Set ', '地图选择') + hint + ' ' + p.name
              }
              style={{ left, top }}
              disabled={search?.result}
              onClick={() => {
                if (guide && onPick)
                  openPlace({
                    place: guide,
                    focused: search?.focused,
                    choose: (i) => onPick(guide.point, i),
                  })
                else onPick?.({ ...p })
              }}
            >
              <span>
                <Icon size={small ? 14 : 17} />
              </span>
              {label && <b>{name}</b>}
            </button>
          )
        })}
      {road && roadPoints && (
        <svg className="lines roadShape" width="100%" height="100%" aria-hidden>
          {accessGaps(road).map(({ point, vertex, label }) => {
            const [x1, y1] = project(coords(point)),
              [x2, y2] = project(vertex)
            return (
              <g key={label} className="snapGap">
                <line x1={x1} x2={x2} y1={y1} y2={y2} stroke="white" strokeWidth="6" />
                <line
                  x1={x1}
                  x2={x2}
                  y1={y1}
                  y2={y2}
                  stroke="#6b776f"
                  strokeWidth="3"
                  strokeDasharray="3 4"
                />
                <circle cx={x2} cy={y2} r="5" fill="#17251c" stroke="white" strokeWidth="2" />
              </g>
            )
          })}
          <polyline
            points={roadPoints}
            fill="none"
            stroke="white"
            strokeWidth={small ? 10 : 12}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            points={roadPoints}
            fill="none"
            stroke={road.mode === 'walk' ? '#00785C' : '#1a3024'}
            strokeDasharray={road.mode === 'walk' ? '1 9' : undefined}
            strokeWidth={small ? 5 : 7}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
      {road && roadLabel && (
        <span
          className={'routeTag roadTime ' + road.mode + (roadLabel.left < w / 2 ? ' onRight' : '')}
          style={roadLabel}
          aria-hidden
        >
          <RoadIcon size={16} />
          {Math.ceil(road.duration / 60)}
          {tr(' min', ' 分钟')}
        </span>
      )}
      {j && (
        <>
          <svg className="lines" width="100%" height="100%" aria-hidden>
            {[true, false].map((outline) =>
              paths.map((path, i) => {
                const mode = j.legs[i].mode,
                  walk = mode === 'walk',
                  d = path.map((p) => project(p).join(',')).join(' ')
                return (
                  <polyline
                    key={String(outline) + i}
                    points={d}
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    stroke={outline ? 'white' : color[mode]}
                    strokeDasharray={walk ? '0.5 9' : undefined}
                    strokeWidth={(walk ? 5 : small ? 5 : 7) + (outline ? 4 : 0)}
                  />
                )
              }),
            )}
            {rides.map((l, i) =>
              [l.from, ...l.stops, l.to].map((p, k) => {
                const [x, y] = project(coords(p)),
                  edge = k === 0 || k === l.stops.length + 1
                return (
                  <circle
                    key={i + '-' + k}
                    cx={x}
                    cy={y}
                    r={edge ? 6 : 3.3}
                    stroke={color[l.mode]}
                    strokeWidth={edge ? 3.5 : 2}
                    fill="white"
                  />
                )
              }),
            )}
          </svg>
          {rides.map((l, i) => {
            if (l.mode === 'walk') return null
            const Icon = vehicles[l.mode],
              path = line(l)
            const [left, top] = project(
              path.length > 2
                ? path[Math.floor(path.length * 0.52)]
                : [(l.from.lon + l.to.lon) / 2, (l.from.lat + l.to.lat) / 2],
            )
            if (
              small ||
              i > 3 ||
              top < 65 ||
              top > h - 76 ||
              left < 100 ||
              left > w - 130 ||
              Math.hypot(left - start[0], top - start[1]) < 72 ||
              Math.hypot(left - end[0], top - end[1]) < 65
            )
              return null
            return (
              <span
                key={i}
                className={'routeTag ' + (i % 2 ? 'onRight' : '')}
                style={{ left, top, background: color[l.mode] }}
              >
                <Icon size={15} />
                {l.route}
              </span>
            )
          })}
          {!small &&
            rides.slice(0, 3).map(
              (l, i) =>
                i < rides.length - 1 && (
                  <div className="transferLabel" style={position(l.to)} key={i}>
                    {stopLabel(l.to.name, l.mode)}
                  </div>
                ),
            )}
        </>
      )}
      {me &&
        (j || road || search?.result || previewOnly ? (
          <div className="myDot" style={position(me)} />
        ) : (
          <button
            className="myDot selectable"
            aria-label={tr('Use my location for ', '用当前位置填入') + hint}
            style={position(me)}
            onClick={() => onPick?.({ ...me })}
          />
        ))}
      {selected.map((p, i) => {
        if (!p) return null
        const pos = position(p)
        const atTools = pos.top > h - (small ? 150 : 248)
        const limit = atTools ? (small ? 62 : 81) : 12
        const leftRoom = pos.left - 34,
          rightRoom = w - pos.left - 22 - limit
        const orient = leftRoom > rightRoom
        const centered = !j && pointCount === 1 && pos.left > 70 && pos.left < w - 77 && pos.top > 85
        const maxWidth = Math.min(small ? 180 : 280, Math.max(60, leftRoom, rightRoom))
        return (
          <div key={i} className={i ? 'endTag' : 'startTag'} style={pos}>
            {i ? <MapPin size={40} fill="#ef543e" color="#fff" /> : <i />}
            <span
              hidden={!j && !road && pointCount === 1 && h < 228}
              style={{
                ...(centered
                  ? {
                      top: i ? -48 : -34,
                      left: 0,
                      transform: 'translate(-50%,-50%)',
                      maxWidth: Math.min(165, 2 * Math.min(pos.left, w - pos.left) - 14),
                    }
                  : { ...(orient ? { right: 22 } : { left: 22 }), maxWidth }),
              }}
            >
              {(labels?.[i] ?? endpointName(p.name)).replace(
                'University of Melbourne',
                w <= 360 ? 'Melbourne Uni' : 'University of Melbourne',
              )}
            </span>
          </div>
        )
      })}
      {j && focus && (
        <div className="focusPoint" style={position(focus)}>
          <i />
          <b>{locationLabel(focus.name)}</b>
        </div>
      )}
      <div className="mapTools">
        {displaced && (
          <button
            title={
              j || road
                ? tr('Show full route', '查看整条路线')
                : tr('Centre on selected place', '回到所选地点')
            }
            aria-label={
              j || road
                ? tr('Show full route', '查看整条路线')
                : tr('Centre on selected place', '回到所选地点')
            }
            onClick={() => {
              geoToken.current++
              unfocus?.()
              jump(fitted)
            }}
          >
            <Focus />
          </button>
        )}
        {(j || road || expanded || (landing && !previewOnly)) && (
          <button
            title={tr('Locate me without changing the route', '只定位，不更改原路线')}
            aria-label={tr('My location', '我的位置')}
            onClick={locateMe}
          >
            <LocateFixed />
          </button>
        )}
        <div>
          <button aria-label={tr('Zoom in', '放大')} onClick={() => zoom(1)}>
            <Plus />
          </button>
          <button aria-label={tr('Zoom out', '缩小')} onClick={() => zoom(-1)}>
            <Minus />
          </button>
        </div>
      </div>
      <div className="credits">
        {!ready ? (
          j || road ? (
            tr('Route sketch · ', '路线示意图 · ')
          ) : (
            tr('Place sketch · ', '地点示意图 · ')
          )
        ) : (
          <>
            <a href="https://openfreemap.org/" target="_blank" rel="noreferrer">
              OpenFreeMap
            </a>{' '}
            ·{' '}
            <a href="https://openmaptiles.org/" target="_blank" rel="noreferrer">
              OpenMapTiles
            </a>{' '}
            ·{' '}
          </>
        )}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          © OpenStreetMap
        </a>{' '}
        ·{' '}
        <a href="https://transitous.org/sources/" target="_blank" rel="noreferrer">
          Transitous
        </a>
      </div>
    </section>
  )
}
