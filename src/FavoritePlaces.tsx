import { tr, savedLabel, displayName } from './language.ts'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  BriefcaseBusiness,
  Check,
  ChevronRight,
  GraduationCap,
  House,
  MapPin,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import type { Point } from './types.ts'
import { aliasKey, type Favorite } from './favorites.ts'
import { landmarks, distinguishPlaces } from './places.ts'
import { favoriteLookup } from './plannerInput.ts'
import { geocode } from './api.ts'
import { samePoint, suggestions } from './shortcuts.ts'

type Props = {
  favorites: Favorite[]
  online: boolean
  demo: boolean
  initialLabel: string
  recent: (Point | undefined)[]
  save: (label: string, p: Point, old?: Favorite) => Promise<void>
  remove: (old: Favorite) => Promise<void>
}

export function PlaceIcon({ label }: { label: string }) {
  const Icon =
    aliasKey(label) === '家'
      ? House
      : aliasKey(label) === '学校'
        ? GraduationCap
        : aliasKey(label) === '公司'
          ? BriefcaseBusiness
          : Star
  return <Icon size={19} aria-hidden />
}
export function placeName(p: Point) {
  return [p.name, p.detail].filter(Boolean).join(' · ')
}

export default function FavoritePlaces({
  favorites,
  online,
  demo,
  initialLabel,
  recent,
  save,
  remove,
}: Props) {
  const [editing, setEditing] = useState(!favorites.length || !!initialLabel)
  const [previous, setPrevious] = useState<Favorite>()
  const [label, setLabel] = useState(initialLabel)
  const [point, setPoint] = useState<Point>()
  const [text, setText] = useState('')
  const [hits, setHits] = useState<Point[]>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const req = useRef<AbortController | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const lookup = favoriteLookup(online && !demo && !point ? text : '', favorites, label)
  const localMatches = lookup.kind === 'choose' ? lookup.choices.map((item) => item.point) : undefined
  const canFind = lookup.kind === 'address' || lookup.kind === 'point'
  const pinned = demo ? landmarks.slice(0, 2) : [...recent, ...landmarks]
  const options = pinned
    .filter(
      (p, i, a): p is Point =>
        !!p &&
        !['上次定位', '我的位置'].includes(p.name) &&
        a.findIndex((other) => samePoint(p, other)) === i,
    )
    .slice(0, 4)
  useEffect(() => () => req.current?.abort(), [])
  useEffect(() => {
    panel.current?.parentElement?.scrollTo(0, 0)
  }, [editing, confirm, point])
  function reset() {
    req.current?.abort()
    setHits(undefined)
    setError('')
    setBusy(false)
  }
  function edit(old?: Favorite) {
    reset()
    setConfirm(false)
    setPrevious(old)
    setText('')
    setPoint(old?.point)
    setLabel(savedLabel(old?.label ?? ''))
    setEditing(true)
  }
  function pick(p: Point) {
    reset()
    setPoint(p)
    setText('')
  }
  async function find() {
    if (!online || demo || busy || !canFind) return
    reset()
    if (lookup.kind === 'point') return pick(lookup.point)
    const controller = new AbortController()
    req.current = controller
    setBusy(true)
    try {
      const found = distinguishPlaces(await geocode(lookup.term, controller.signal))
      if (controller.signal.aborted) return
      setHits(found)
      if (!found.length)
        setError(
          tr(
            'No match. Add a suburb or try a nearby station.',
            '没有找到这个地址。请加上城区，或选择附近的车站。',
          ),
        )
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message)
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  async function submit() {
    if (busy || (!confirm && !point)) return
    setError('')
    setBusy(true)
    try {
      if (confirm && previous) await remove(previous)
      else if (point) await save(label, point, previous)
      setEditing(false)
      setConfirm(false)
    } catch (e) {
      setError(
        e instanceof Error ? e.message : tr('Couldn’t save. Please try again.', '保存失败，请重试。'),
      )
    } finally {
      setBusy(false)
    }
  }
  const alert = error && (
    <p className="notice" role="alert">
      {error}
    </p>
  )
  if (!editing)
    return (
      <div ref={panel} className="placeList">
        {suggestions(favorites).map((f) => (
          <button key={f.id} className="listItem placeRow" onClick={() => edit(f)}>
            <PlaceIcon label={f.label} />
            <span>
              {savedLabel(f.label)}
              <small>{placeName(f.point)}</small>
            </span>
            <ChevronRight size={18} />
          </button>
        ))}
        <button className="placeAdd" onClick={() => edit()}>
          <Plus size={18} />
          {tr('Add a place', '添加地点')}
        </button>
        <p className="muted">
          {demo
            ? tr('Demo places are saved separately on this device.', '演示收藏仅限本机演示模式。')
            : tr(
                'Saved places stay on your device when you clear trips.',
                '收藏只保存在本机，清理行程不会删除收藏。',
              )}
        </p>
      </div>
    )
  if (confirm && previous)
    return (
      <div ref={panel} className="confirmBox">
        <h3>
          {tr('Remove “', '删除「')}
          {savedLabel(previous.label)}
          {tr('”?', '」？')}
        </h3>
        <p>{placeName(previous.point)}</p>
        <p className="muted">
          {tr('Existing trips keep the original address.', '之前打开过的路线仍保留原地址。')}
        </p>
        {alert}
        <button className="primary wide danger" disabled={busy} onClick={submit}>
          {tr('Remove place', '确认删除地点')}
        </button>
        <button
          className="secondary wide"
          disabled={busy}
          onClick={() => {
            setConfirm(false)
            setError('')
          }}
        >
          {tr('Cancel', '取消')}
        </button>
      </div>
    )
  return (
    <div ref={panel} className="editPlace">
      {favorites.length > 0 && !initialLabel && (
        <button
          className="link backLink"
          disabled={busy}
          onClick={() => {
            reset()
            setEditing(false)
          }}
        >
          <ArrowLeft size={16} />
          {tr('All places', '全部地点')}
        </button>
      )}
      <label className="placeLabel">
        {tr('Label', '名称')}
        <input
          name="label"
          aria-label={tr('Place label', '收藏名称')}
          autoComplete="off"
          placeholder={tr('Home, School or a custom name', '家、学校或自定义名称')}
          value={label}
          onChange={(e) => {
            if (!point && text) reset()
            setLabel(e.target.value)
            setError('')
          }}
        />
      </label>
      {!previous && !label && (
        <div className="placeNames">
          {['家', '学校', '公司']
            .filter((name) => !favorites.some((f) => aliasKey(f.label) === name))
            .map((name) => (
              <button key={name} onClick={() => setLabel(savedLabel(name))}>
                <PlaceIcon label={name} />
                {savedLabel(name)}
              </button>
            ))}
        </div>
      )}
      <h4>{demo ? tr('Choose a demo place', '选择演示地点') : tr('Place', '地点')}</h4>
      {point ? (
        <>
          <div className="pickedPlace">
            <MapPin size={18} />
            <span>{placeName(point)}</span>
            <button
              aria-label={tr('Change place', '更换地点')}
              onClick={() => {
                reset()
                setPoint(undefined)
                requestAnimationFrame(() => field.current?.focus())
              }}
            >
              {tr('Change', '更换')}
            </button>
          </div>
          {alert}
          <button className="primary wide" disabled={!label.trim() || busy} onClick={submit}>
            <Check size={17} />
            {previous ? tr('Save changes', '保存更改') : tr('Save place', '保存地点')}
          </button>
        </>
      ) : (
        <>
          {online && !demo && (
            <div className="placeLookup" role="search" aria-label={tr('Find a place', '查找收藏地点')}>
              <input
                ref={field}
                autoComplete="off"
                name="address"
                placeholder={tr('Enter an address or station', '输入英文地址或车站')}
                aria-label={tr('Saved address', '收藏地址')}
                value={text}
                onChange={(e) => {
                  reset()
                  setText(e.target.value)
                }}
                enterKeyHint="done"
              />
              {text && (
                <button
                  type="button"
                  aria-label={tr('Clear address', '清除地址')}
                  onClick={() => {
                    reset()
                    setText('')
                    field.current?.focus()
                  }}
                >
                  <X size={16} />
                </button>
              )}
              <button
                type="button"
                onClick={() => void find()}
                disabled={!canFind || busy}
                aria-label={tr('Find address', '查找地址')}
                aria-describedby={
                  canFind && !busy && !hits?.length ? 'favoriteLookupPreview' : undefined
                }
              >
                <Search size={18} />
              </button>
            </div>
          )}
          {!busy && !hits?.length && lookup.kind !== 'empty' && (
            <p
              className="placePrivacy"
              id="favoriteLookupPreview"
              role="status"
              style={{ overflowWrap: 'anywhere' }}
            >
              {lookup.kind === 'address' ? (
                <>
                  {tr('Search Transitous for “', '向 Transitous 查询「')}
                  <b>{lookup.term}</b>
                  {tr('”', '」')}
                </>
              ) : lookup.kind === 'point' ? (
                tr(
                  'Tap Find address to use these coordinates offline.',
                  '点击查找地址选用这组坐标，无需联网。',
                )
              ) : lookup.kind === 'choose' ? (
                tr('Choose a match from this device.', '请从本机匹配的地点中选择。')
              ) : (
                tr(
                  'Enter one public place or street address without saved labels or questions.',
                  '请只输入一个公开地名或英文地址，去掉收藏名称、问句和其他地点。',
                )
              )}
            </p>
          )}
          {alert}
          {busy && (
            <p role="status" className="muted">
              {tr('Looking up address…', '正在查找…')}
            </p>
          )}
          {(localMatches ?? hits ?? (lookup.kind === 'empty' ? options : [])).map((p, i) => (
            <button key={i} className="listItem placeRow" onClick={() => pick(p)}>
              <MapPin size={17} />
              <span>
                {displayName(p.name)}
                {p.detail && <small>{p.detail}</small>}
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
          {lookup.kind === 'empty' && (
            <p className="placePrivacy">
              {demo
                ? tr('Only the two demo stops are available.', '仅提供演示路线的两个地点。')
                : online
                  ? tr(
                      'Your label stays on this device. Address lookup sends only the address to Transitous.',
                      '名称留在本机。查找地址时只向 Transitous 发送地址。',
                    )
                  : tr('You can choose from places on this device.', '当前可从本机已有地点选择。')}
            </p>
          )}
        </>
      )}
      {previous && (
        <button
          className="dangerLink"
          disabled={busy}
          onClick={() => {
            setError('')
            setConfirm(true)
          }}
        >
          <Trash2 size={16} />
          {tr('Remove place', '删除地点')}
        </button>
      )}
    </div>
  )
}
