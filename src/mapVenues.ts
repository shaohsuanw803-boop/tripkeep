import type {
  Map as GLMap,
  Point as ScreenPoint,
  GeoJSONSource,
  MapMouseEvent,
  SymbolLayerSpecification,
} from 'maplibre-gl'
import { venuesInArea } from './localPlaces.ts'
import {
  categories,
  describeVenue,
  hasKind,
  type Venue,
  type VenueKind,
  type SymbolName,
} from './venueData.ts'
import { symbols, colors } from './venueSymbols.ts'
import { placeOrder } from './venueOrder.ts'
import sprite from './data/venue-icons.svg?url'

const layer = 'tripkeep-places'
const source = 'local-places'
export type Selection = { point: ReturnType<typeof describeVenue>; kind: VenueKind }
const names = Object.keys(symbols) as SymbolName[]

function features(rows: Venue[]) {
  return {
    type: 'FeatureCollection' as const,
    features: rows.map((row) => {
      const [name, lat, lon, kind, , , score] = row
      const key = categories[kind][2]
      return {
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [lon, lat] },
        properties: {
          ...describeVenue(row),
          kind,
          label: name.length > 43 ? name.slice(0, 41).trimEnd() + '…' : name,
          icon: 'tk-' + key,
          color: colors[key][1],
          priority: placeOrder(kind, score),
        },
      }
    }),
  }
}

// The Lucide artwork is a bundled, same-origin SVG, rendered once per style.
async function icons(map: GLMap, alive: () => boolean) {
  const image = new Image()
  image.src = sprite
  await image.decode()
  if (!alive()) return
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 48
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Icon canvas unavailable')
  for (const [i, id] of names.entries()) {
    if (map.hasImage('tk-' + id)) continue
    ctx.clearRect(0, 0, 48, 48)
    ctx.drawImage(image, i * 48, 0, 48, 48, 0, 0, 48, 48)
    map.addImage('tk-' + id, ctx.getImageData(0, 0, 48, 48), { pixelRatio: 2 })
  }
}

export function pickVenue(map: GLMap, at: ScreenPoint): Selection | undefined {
  if (!map.getLayer(layer)) return
  // Use the points MapLibre actually drew. A hidden overlapping business
  // must never capture a tap on the building above it.
  const hits = map.queryRenderedFeatures(at, { layers: [layer] })
  for (const { properties: p } of hits) {
    if (!p || !hasKind(p.kind) || !Number.isFinite(p.lon) || !Number.isFinite(p.lat) || !p.name) continue
    const point = {
      name: String(p.name),
      lat: Number(p.lat),
      lon: Number(p.lon),
      ...(p.detail ? { detail: String(p.detail) } : {}),
    }
    return { point, kind: p.kind }
  }
}

export function showVenues(map: GLMap) {
  let stopped = false,
    revision = 0
  let cancel: (() => void) | undefined
  const update = () => {
    cancel?.()
    if (stopped || !map.getLayer(layer)) return
    const bounds = map.getBounds()
    const zoom = map.getZoom()
    const west = bounds.getWest(),
      east = bounds.getEast(),
      south = bounds.getSouth(),
      north = bounds.getNorth()
    const dx = (east - west) * 0.15,
      dy = (north - south) * 0.15
    cancel = venuesInArea(
      { zoom, west: west - dx, east: east + dx, south: south - dy, north: north + dy },
      (rows) => {
        if (!stopped) (map.getSource(source) as GeoJSONSource | undefined)?.setData(features(rows))
      },
    )
  }
  const install = async () => {
    if (stopped || !map.getSource('openmaptiles')) return
    const current = ++revision
    const active = () => !stopped && current === revision && !!map.getSource('openmaptiles')
    if (!map.getSource(source))
      map.addSource(source, { type: 'geojson', data: features([]), maxzoom: 18, buffer: 64 })
    if (!map.getLayer(layer)) {
      // Keep POIs below existing street labels in collision priority.
      const style = map.getStyle()
      const firstLabel = style.layers.find((l) => l.type === 'symbol')?.id
      let withIcons = true
      try {
        await icons(map, active)
      } catch {
        withIcons = false
      }
      if (!active() || map.getLayer(layer)) return
      const appearance: NonNullable<SymbolLayerSpecification['layout']> = withIcons
        ? {
            'icon-image': ['get', 'icon'],
            'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.73, 15, 0.9, 17, 1],
            'icon-padding': 14,
          }
        : {}
      map.addLayer(
        {
          id: layer,
          type: 'symbol',
          source,
          minzoom: 10.5,
          layout: {
            'symbol-sort-key': ['get', 'priority'],
            ...appearance,
            'text-field': ['get', 'label'],
            'text-font': ['Noto Sans Regular'],
            'text-size': ['interpolate', ['linear'], ['zoom'], 11, 12, 14, 12.5, 17, 13.5],
            'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
            'text-radial-offset': withIcons ? 1.05 : 0.25,
            'text-max-width': 10,
            'text-line-height': 1.16,
            'text-padding': ['interpolate', ['linear'], ['zoom'], 12, 17, 14, 12, 16, 5],
          },
          paint: {
            'text-color': ['get', 'color'],
            'text-halo-color': 'rgba(255,255,255,0.98)',
            'text-halo-width': 1.8,
          },
        },
        firstLabel,
      )
    }
    update()
  }
  const load = () => {
    void install().catch(() => {
      /* A broken style never breaks coordinate pinning. */
    })
  }
  const pointer = (e: MapMouseEvent) => {
    if (!map.isMoving()) map.getCanvas().style.cursor = pickVenue(map, e.point) ? 'pointer' : ''
  }
  map.on('style.load', load)
  map.on('moveend', update)
  map.on('mousemove', pointer)
  load()
  return () => {
    stopped = true
    cancel?.()
    map.off('style.load', load)
    map.off('moveend', update)
    map.off('mousemove', pointer)
    if (map.getContainer()?.isConnected && map.getStyle()) {
      if (map.getLayer(layer)) map.removeLayer(layer)
      if (map.getSource(source)) map.removeSource(source)
      map.getCanvas().style.cursor = ''
    }
  }
}
