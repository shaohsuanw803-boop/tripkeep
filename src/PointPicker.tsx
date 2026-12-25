import { useEffect, useRef, useState } from 'react'
import { MapPin, X } from 'lucide-react'
import type { Map as GLMap, MapMouseEvent } from 'maplibre-gl'
import { inRegion } from './api.ts'
import { pickVenue, showVenues, type Selection } from './mapVenues.ts'
import { venueIcon, venueLabel } from './venueSymbols.ts'
import { categories } from './venueData.ts'
import { tr } from './language.ts'
import type { Point } from './types.ts'

// Keep the crosshair fixed while MapLibre handles panning, taps and zoom.
// A pin is a coordinate, not a guessed street number or a nearby station.
export function PointPicker({
  map,
  center,
  focused,
  onPick,
}: {
  map: GLMap
  center: [number, number]
  focused?: number
  onPick: (point: Point, index?: number) => void
}) {
  const [active, setActive] = useState(false)
  const [selected, setSelected] = useState<Selection>()
  const Icon = selected && venueIcon(selected.kind)
  const place = selected?.point
  useEffect(() => showVenues(map), [map])
  const trigger = useRef<HTMLButtonElement>(null)
  const [lon, lat] = center
  const valid = inRegion({ lon, lat })
  const hint = focused === 0 ? tr('Use as start', '设为起点') : tr('Use as destination', '设为终点')
  const coordinates = lat.toFixed(5) + ', ' + lon.toFixed(5)
  function cancel() {
    setActive(false)
    setSelected(undefined)
    trigger.current?.focus({ preventScroll: true })
  }
  useEffect(() => {
    const pick = (event: MapMouseEvent) => {
      if (event.originalEvent.defaultPrevented || event.originalEvent.detail > 1) return
      const hit = pickVenue(map, event.point)
      map.jumpTo({ center: hit ? [hit.point.lon, hit.point.lat] : event.lngLat })
      setSelected(hit)
      setActive(true)
    }
    const release = () => setSelected(undefined)
    map.on('dragstart', release)
    map.on('click', pick)
    return () => {
      map.off('dragstart', release)
      map.off('click', pick)
    }
  }, [map])
  useEffect(() => {
    if (place && Math.abs(place.lat - lat) + Math.abs(place.lon - lon) > 0.00001) setSelected(undefined)
  }, [place, lat, lon])
  useEffect(() => {
    if (!active) return
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        cancel()
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [active])
  function confirm(index: number) {
    const { lng: lon, lat } = map.getCenter()
    if (!inRegion({ lon, lat })) return
    onPick(
      place ?? {
        name: tr('Map pin', '地图选点'),
        detail: lat.toFixed(5) + ', ' + lon.toFixed(5),
        lat,
        lon,
      },
      index,
    )
    setActive(false)
    setSelected(undefined)
  }
  return (
    <>
      <button
        className="pinTrigger"
        aria-label={tr('Choose on map', '地图选点')}
        title={tr('Choose on map', '地图选点')}
        hidden={active}
        type="button"
        onClick={() => {
          setActive(true)
          map.getCanvas().focus({ preventScroll: true })
        }}
        ref={trigger}
      >
        <MapPin size={18} />
        <span>{tr('Choose on map', '地图选点')}</span>
      </button>
      {active && (
        <>
          <span className="centrePin" aria-hidden="true">
            <MapPin size={42} fill="currentColor" stroke="#fff" strokeWidth={1.65} />
          </span>
          <div
            className={'pinActions' + (selected ? ' venueSelected' : '')}
            role="group"
            aria-label={tr('Choose a point on the map', '在地图上选点')}
          >
            {selected && Icon && place ? (
              <div className="venueDetails" role="status">
                <span className={'instantIcon ' + categories[selected.kind][2]}>
                  <Icon size={18} aria-hidden />
                </span>
                <div>
                  <strong>{place.name}</strong>
                  <small>{[venueLabel(selected.kind), place.detail].filter(Boolean).join(' · ')}</small>
                </div>
              </div>
            ) : (
              <div className="pinHint" role="status">
                {valid
                  ? tr('Move the map or tap a spot', '拖动地图或轻点位置')
                  : tr('Choose a point in Greater Melbourne', '请选择墨尔本及周边地点')}
              </div>
            )}
            <div className="pinButtons">
              <button
                className="cancelPin"
                type="button"
                onClick={cancel}
                aria-label={tr('Cancel map selection', '取消地图选点')}
              >
                <X size={18} />
              </button>
              {focused === undefined ? (
                <>
                  <button disabled={!valid} type="button" onClick={() => confirm(0)}>
                    {tr('Set start', '设为起点')}
                  </button>
                  <button disabled={!valid} type="button" onClick={() => confirm(1)}>
                    {tr('Set destination', '设为终点')}
                  </button>
                </>
              ) : (
                <button
                  title={coordinates}
                  disabled={!valid}
                  type="button"
                  onClick={() => confirm(focused)}
                >
                  {hint}
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </>
  )
}
