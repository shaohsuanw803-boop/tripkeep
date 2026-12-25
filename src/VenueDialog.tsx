import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  Accessibility,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  Clock3,
  CloudSun,
  CloudRain,
  Copy,
  Flag,
  Globe2,
  MessageCircle,
  Navigation,
  Phone,
  RefreshCw,
  Search,
  Star,
  Ticket,
  Utensils,
  Wind,
  X,
  type LucideIcon,
} from 'lucide-react'
import { tr, english, savedLabel } from './language.ts'
import { CatAvatar } from './CatAvatar.tsx'
import { VoiceControl } from './VoiceControl.tsx'
import type { BranchView } from './PlaceViewer.tsx'
import type { Favorite } from './favorites.ts'
import type { Point } from './types.ts'
import { type VenueDetails, website } from './venueFacts.ts'
import { branchDetails } from './localPlaces.ts'
import { photos, type PlacePhoto } from './placePhotos.ts'
import {
  placeProfile,
  placeTopic,
  placeReply,
  ticketLabel,
  type Profile,
  type Topic,
} from './placeAgent.ts'
import { conditionsAt, weatherCode, isOldWeather, sameDayHere, type Forecast } from './placeWeather.ts'
import { venueLabel, venueIcon, colors } from './venueSymbols.ts'
import { categories } from './venueData.ts'
import './venueDialog.css'

const ext = {
  target: '_blank',
  rel: 'noopener noreferrer nofollow',
  referrerPolicy: 'no-referrer' as const,
}

function Cover({ image }: { image: PlacePhoto }) {
  const [wide, expand] = useState(false),
    [missing, hide] = useState(false)
  if (missing) return null
  return (
    <figure className={'branchPhoto' + (wide ? ' uncropped' : '')}>
      <button
        type="button"
        onClick={() => expand(!wide)}
        aria-expanded={wide}
        aria-label={wide ? tr('Collapse photo', '收起照片') : tr('View full photo', '查看照片全图')}
      >
        <img
          src={image.src}
          alt={tr(...image.alt)}
          onError={() => hide(true)}
          style={{ objectPosition: image.alt[0].includes('State Library') ? '50% 28%' : undefined }}
        />
      </button>
      <figcaption>
        <a {...ext} href={image.source}>
          {image.author}
        </a>{' '}
        ·{' '}
        <a {...ext} href={image.licenseURL}>
          {image.license}
        </a>
      </figcaption>
    </figure>
  )
}
function Action({
  href,
  icon: Icon,
  children,
}: {
  href: string
  icon: LucideIcon
  children: ReactNode
}) {
  const link = website(href)
  return link ? (
    <a className="branchAction" {...ext} href={link}>
      <Icon size={17} aria-hidden />
      {children}
    </a>
  ) : null
}
function Weather({ profile: p, daylight }: { profile: Profile; daylight: boolean }) {
  const [report, setReport] = useState<Forecast>(),
    [error, failed] = useState(false),
    [request, reload] = useState(0)
  const [now, tick] = useState(() => Date.now())
  useEffect(() => {
    let done = false
    const clock = window.setInterval(() => tick(Date.now()), 15000)
    failed(false)
    setReport(undefined)
    conditionsAt(p.place.point)
      .then((data) => {
        if (!done) {
          tick(Date.now())
          setReport(data)
        }
      })
      .catch(() => {
        if (!done) failed(true)
      })
    return () => {
      done = true
      clearInterval(clock)
    }
  }, [p.place.point, request])
  const r = report?.value
  const expired = r && now - r.at >= 3600000
  const previous = report?.stale || (r && isOldWeather(r, now))
  const retry = (
    <button type="button" className="branchTextAction" onClick={() => reload((x) => x + 1)}>
      <RefreshCw size={14} aria-hidden />
      {tr('Retry', '重试')}
    </button>
  )
  if (error || expired)
    return (
      <div>
        {tr('Recent weather is unavailable.', '暂无近期天气。')} {retry}
      </div>
    )
  if (!r) return <div>{tr('Checking local weather…', '正在查询当地天气…')}</div>
  const clockText = (stamp: number) =>
    new Date(stamp).toLocaleTimeString('en-AU', {
      timeZone: 'Australia/Melbourne',
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
    })
  return (
    <div className="branchWeather">
      {!daylight && (
        <>
          <div>
            {r.rain > 0 ? <CloudRain size={21} /> : <CloudSun size={21} />}{' '}
            <strong>{r.degrees.toFixed(1)}°C</strong>
            <span>{weatherCode(r.code)}</span>
          </div>
          <div>
            <Wind size={17} aria-hidden />
            {tr('Wind ', '风速 ')}
            {r.wind} km/h · {tr('Rain ', '降水 ')}
            {r.rain} mm
          </div>
        </>
      )}
      {(daylight || p.out) &&
        (r.sunrise && r.sunset && sameDayHere(r.sunset, now) ? (
          <div>
            <CloudSun size={17} aria-hidden />
            {tr('Sunrise', '日出')} {clockText(r.sunrise)} · {tr('Sunset', '日落')} {clockText(r.sunset)}
          </div>
        ) : daylight ? (
          <div>{tr('No sunrise or sunset times for today.', '暂无今日日出和日落时间。')}</div>
        ) : null)}
      <small>
        {previous ? tr('Earlier forecast', '较早预报') : tr('Local forecast', '当地预报')} ·{' '}
        {clockText(r.at)} ·{' '}
        <a {...ext} href="https://open-meteo.com/">
          Open-Meteo
        </a>{' '}
        {previous && retry}
      </small>
    </div>
  )
}

function PlaceCat({ profile: p, mixed }: { profile: Profile; mixed: boolean }) {
  const [topic, setTopic] = useState<Topic>()
  const [query, setQuery] = useState('')
  const [typing, edit] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const reply = topic && topic !== 'weather' && topic !== 'sun' ? placeReply(topic, p) : undefined
  const first: Topic = p.food ? 'food' : p.out || p.wiki || p.g?.store ? 'visit' : 'hours'
  const prompt = p.food
    ? p.g?.dishes
      ? tr('What to order', '推荐菜')
      : p.idea
        ? tr('Menu ideas', '吃什么')
        : tr('Find menu', '查菜单')
    : first === 'visit'
      ? p.g?.store
        ? tr('Store tips', '逛店提示')
        : tr('What to see', '有什么看点')
      : tr('Hours', '营业时间')
  useLayoutEffect(() => {
    if (typing) input.current?.focus({ preventScroll: true })
    const card = box.current
    if (!card || !(topic || typing)) return
    const body = card.closest<HTMLElement>('.branchBody')
    const intro = body?.querySelector<HTMLElement>('.branchIntro')
    if (!body || !intro) return
    // Keep the identity of the selected branch visible when a short reply fits.
    // A collapsed photo or a smaller viewport can leave the list scrolled too far.
    const fitReply = () => {
      const area = body.getBoundingClientRect()
      const top = intro.getBoundingClientRect().top
      const answer = card.getBoundingClientRect()
      const gap = parseFloat(getComputedStyle(body).scrollPaddingBottom) || 6
      if (answer.bottom - top + gap <= area.height + 1) {
        const delta = top < area.top ? top - area.top : Math.max(0, answer.bottom + gap - area.bottom)
        if (Math.abs(delta) > 0.5) body.scrollTop += delta
      } else {
        card.scrollIntoView({ block: 'nearest' })
      }
    }
    fitReply()
    // A weather reply arrives after the user taps. Leave a reader who has
    // already scrolled the question out of view alone.
    const observer = new ResizeObserver(() => {
      const view = body.getBoundingClientRect()
      const rect = card.getBoundingClientRect()
      if (rect.bottom > view.top && rect.top < view.bottom) fitReply()
    })
    observer.observe(card)
    return () => observer.disconnect()
  }, [typing, topic])
  const ask = (text: string) => {
    if (!text.trim()) return
    setTopic(placeTopic(text, p.place))
    setQuery('')
    edit(false)
  }
  const toggle = (t: Topic) => {
    setTopic(t === topic ? undefined : t)
    edit(false)
    setQuery('')
  }
  return (
    <div className="placeCat" ref={box}>
      <div className="branchCatHeading">
        <CatAvatar size={34} />
        <span>
          {topic === 'sun'
            ? tr('Daylight today', '今日日照')
            : topic === 'weather'
              ? tr('Weather here', '当地天气')
              : topic === 'food' && p.g?.dishes
                ? tr('From the menu', '菜单推荐')
                : topic === 'visit'
                  ? p.g?.store
                    ? tr('Find the store', '找到门店')
                    : tr('Worth a look', '推荐看点')
                  : tr('Ask about this place', '问问这里')}
        </span>
        {(topic || typing) && (
          <button
            type="button"
            aria-label={tr('Close answer', '关闭回答')}
            onClick={() => {
              setTopic(undefined)
              edit(false)
              setQuery('')
            }}
          >
            <X size={16} />
          </button>
        )}
      </div>
      {topic && (
        <div className="placeAnswer" role="status" aria-live="polite">
          {topic === 'weather' || topic === 'sun' ? (
            <Weather profile={p} daylight={topic === 'sun'} />
          ) : (
            reply && (
              <>
                <p>{reply.note}</p>
                {reply.examples && (
                  <ul>
                    {reply.examples.map((pair) => (
                      <li key={pair[0]}>{tr(...pair)}</li>
                    ))}
                  </ul>
                )}
                {reply.url && reply.label && (
                  <div className="branchEvidence">
                    <a href={website(reply.url)} {...ext}>
                      {reply.label} <ArrowUpRight size={14} aria-hidden />
                    </a>
                    {reply.citation && (
                      <small>
                        {tr('Checked ', '核对日期 ')}
                        {reply.citation}
                      </small>
                    )}
                  </div>
                )}
              </>
            )
          )}
        </div>
      )}
      {!typing ? (
        <div className="branchPrompts">
          <button type="button" onClick={() => toggle(first)} aria-pressed={topic === first}>
            {prompt}
          </button>
          <button
            type="button"
            title={tr('Check Open-Meteo for this area', '用 Open-Meteo 查询附近的天气')}
            onClick={() => toggle('weather')}
            aria-pressed={topic === 'weather'}
          >
            <CloudSun size={15} />
            {tr('Weather', '天气')}
          </button>
          <button type="button" onClick={() => edit(true)}>
            <MessageCircle size={14} aria-hidden />
            {tr('Ask', '提问')}
          </button>
        </div>
      ) : (
        <form
          className="branchAsk"
          onSubmit={(e) => {
            e.preventDefault()
            ask(query)
          }}
        >
          <input
            placeholder={
              p.food
                ? tr('Menu, hours, bookings…', '菜品、营业时间、订座…')
                : p.out
                  ? tr('Visits, tickets, weather…', '看点、门票、天气…')
                  : tr('Address, hours, phone…', '地址、营业时间、电话…')
            }
            ref={input}
            aria-label={tr('Ask about this place', '问问这里')}
            enterKeyHint="send"
            maxLength={220}
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query.trim() ? (
            <button className="sendQuestion" type="submit" aria-label={tr('Send', '发送')}>
              <ArrowUp size={19} />
            </button>
          ) : (
            <VoiceControl
              mixed={mixed}
              extended
              onText={ask}
              hints={[p.place.point.name, 'weather', 'tickets', 'menu', 'opening hours']}
            />
          )}
        </form>
      )}
    </div>
  )
}
export type LibraryActions = {
  favorites: Favorite[]
  save: (label: string, point: Point) => Promise<void>
}
function BranchActions({ p }: { p: Profile }) {
  const { menu, site, tickets, g, booking, phone, check } = p
  return (
    <nav className="branchActions" aria-label={tr('Place links', '地点链接')}>
      {tickets && (
        <Action href={tickets} icon={Ticket}>
          {ticketLabel(g)}
        </Action>
      )}
      {menu && (
        <Action href={menu} icon={Utensils}>
          {tr('Menu', '菜单')}
        </Action>
      )}
      {booking && booking !== tickets && booking !== menu && (
        <Action href={booking} icon={BookOpen}>
          {p.food ? tr('Book a table', '订座') : tr('Book', '预订')}
        </Action>
      )}
      {site !== tickets && site !== menu && site !== booking && site && (
        <Action href={site} icon={Globe2}>
          {tr('Website', '网站')}
        </Action>
      )}
      {!site && (
        <Action href={check} icon={Search}>
          {p.finder ? tr('Store finder', '门店查询') : tr('Search web', '网页搜索')}
        </Action>
      )}
      {phone && (
        <a className="branchAction" href={phone.href} title={phone.text}>
          <Phone size={16} />
          {tr('Call', '电话')}
        </a>
      )}
    </nav>
  )
}
function PlaceAddress({ p }: { p: Profile }) {
  const [copied, copyState] = useState<'success' | 'fail'>()
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => copyState(undefined), 3000)
    return () => clearTimeout(timer)
  }, [copied])
  const description = p.street ? tr('Copy address', '复制地址') : tr('Copy map pin', '复制地图坐标')
  return (
    <button
      className="copyBranch"
      type="button"
      aria-label={description}
      title={description}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(
            [p.place.point.name, p.address, !p.street && p.pin].filter(Boolean).join(' · '),
          )
          copyState('success')
        } catch {
          copyState('fail')
        }
      }}
    >
      <span>
        {p.address}
        {!p.street && (
          <small>
            {tr('Map pin', '地图坐标')} · {p.pin}
          </small>
        )}
        {copied && (
          <small role="status">
            {copied === 'success'
              ? tr('Copied', '已复制')
              : tr('Select the text to copy it.', '请选择文字复制。')}
          </small>
        )}
      </span>
      {copied === 'success' ? <Check size={16} /> : <Copy size={16} />}
    </button>
  )
}
function AboutRows({ p }: { p: Profile }) {
  const { phone, data, site, hours, g, onMap, source, wiki } = p
  const features = [
    data?.wheelchair === 'yes'
      ? tr('Wheelchair accessible', '轮椅可通行')
      : data?.wheelchair === 'limited'
        ? tr('Limited wheelchair access', '轮椅通行受限')
        : data?.wheelchair === 'no'
          ? tr('No wheelchair access listed', '标为轮椅无法通行')
          : null,
    data?.outdoor === 'yes' ? tr('Outdoor seating', '户外座位') : null,
    data?.takeaway === 'yes' ? tr('Takeaway', '可外带') : null,
    data?.internet === 'wlan' ? tr('Wi-Fi', '无线网络') : null,
  ].filter(Boolean)
  return (
    <div className="branchRows">
      {hours.length > 0 ? (
        <details className="branchHours">
          <summary className="branchRow">
            <Clock3 size={17} />
            <span>
              {tr('Listed weekly hours', '地图常规营业时间')}
              <small>{hours.length === 1 ? hours[0] : tr('View weekly schedule', '查看每周时间')}</small>
            </span>
            <ChevronRight size={16} />
          </summary>
          <div>
            {hours.length > 1 && hours.map((h, i) => <p key={i}>{h}</p>)}
            <small>
              {tr(
                'Hours from OpenStreetMap. Confirm holiday times with the venue.',
                '时间来自 OpenStreetMap。节假日开放时间请向场地方核实。',
              )}
            </small>
          </div>
        </details>
      ) : (
        site &&
        !['beach', 'lookout'].includes(p.place.kind) && (
          <a className="branchRow" href={site} {...ext}>
            <Clock3 size={17} />
            <span>{tr('Check hours with the venue', '向场地方查询开放时间')}</span>
            <ArrowUpRight size={16} />
          </a>
        )
      )}
      {phone && (
        <a className="branchRow" href={phone.href}>
          <Phone size={17} />
          <span>{phone.text}</span>
          <ChevronRight size={16} />
        </a>
      )}
      {features.length > 0 && (
        <div className="branchRow">
          <Accessibility size={18} />
          <span>{features.join(' · ')}</span>
        </div>
      )}
      {g && g.source !== p.menu && g.source !== site && g.source !== p.tickets && (
        <a className="branchRow" href={g.source} {...ext}>
          <BookOpen size={17} />
          <span>
            {g.dishes
              ? tr('Menu source', '菜单来源')
              : g.store
                ? tr('Store details', '门店信息')
                : tr('Visitor guide', '参观指南')}
            <small>
              {new URL(g.source).hostname.replace(/^www\./, '')} · {g.checked}
            </small>
          </span>
          <ArrowUpRight size={16} />
        </a>
      )}
      {!g && wiki && (
        <a className="branchRow" href={wiki} {...ext}>
          <BookOpen size={17} />
          <span>
            {tr('Read about this place', '了解这里')}
            <small>Wikipedia</small>
          </span>
          <ArrowUpRight size={16} />
        </a>
      )}
      <a className="branchRow" href={onMap} {...ext}>
        <Search size={17} />
        <span>
          {tr('Find on Google Maps', '在 Google 地图查找')}
          <small>{tr('Look for photos and reviews', '查找照片与评价')}</small>
        </span>
        <ArrowUpRight size={16} />
      </a>
      {source && (
        <a className="branchCredit" href={source} {...ext}>
          © OpenStreetMap contributors <ArrowUpRight size={13} />
        </a>
      )}
    </div>
  )
}

export function VenueDialog({
  view,
  close,
  mixed,
  library,
}: {
  view: BranchView
  close: () => void
  mixed: boolean
  library: LibraryActions
}) {
  const { point, kind } = view.place
  const dialog = useRef<HTMLDialogElement>(null),
    body = useRef<HTMLDivElement>(null)
  const [data, loaded] = useState<VenueDetails | null>()
  const [retry, again] = useState(0)
  const [label, rename] = useState(point.name)
  const [saving, setSaving] = useState(false),
    [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const saved = library.favorites.find(
    (f) => f.point.lat === point.lat && f.point.lon === point.lon && f.point.name === point.name,
  )
  useLayoutEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  useEffect(() => {
    loaded(undefined)
    return branchDetails(view.place, (r) => loaded(r ?? null))
  }, [view.place, retry])
  const photo = data && photos[data.osm]
  const p = placeProfile(view.place, data ?? undefined)
  const Icon = venueIcon(kind)
  const category = venueLabel(kind),
    color = colors[categories[kind][2]][1]
  const sub = [
    category,
    ...p.cuisine.filter((c) => c.toLowerCase() !== category.toLowerCase()).slice(0, 2),
  ].join(' · ')
  const pick = (index: number) => {
    close()
    view.choose(index)
  }
  const toggleSave = () => {
    setEditing((v) => !v)
    setError('')
    requestAnimationFrame(() =>
      body.current?.querySelector('.saveBranch')?.scrollIntoView({ block: 'nearest' }),
    )
  }
  return (
    <dialog
      className="branchSheet"
      aria-labelledby="branchName"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        if (editing) setEditing(false)
        else close()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close()
      }}
    >
      <div className="branchShell">
        <div className="branchTools">
          <button
            type="button"
            disabled={saving}
            aria-expanded={editing}
            className={saved ? 'savedBranch' : ''}
            onClick={toggleSave}
            aria-label={saved ? tr('Saved place', '已收藏') : tr('Save place', '收藏地点')}
            title={saved ? savedLabel(saved.label) : tr('Save place', '收藏地点')}
          >
            <Star size={18} fill={saved ? 'currentColor' : 'none'} />
          </button>
          <button type="button" aria-label={tr('Close place details', '关闭地点详情')} onClick={close}>
            <X size={20} />
          </button>
        </div>
        <div
          className="branchBody"
          ref={body}
          onScroll={(e) =>
            e.currentTarget.parentElement?.classList.toggle(
              'branchScrolled',
              e.currentTarget.scrollTop > 12,
            )
          }
        >
          {photo && <Cover image={photo} />}
          <div className="branchIntro">
            <div className="branchType" style={{ color }}>
              <Icon size={16} aria-hidden />
              {sub}
            </div>
            <h2 id="branchName">{point.name}</h2>
            <PlaceAddress p={p} />
          </div>
          {editing && (
            <div className="saveBranch">
              {saved ? (
                <p>
                  {tr('Saved as ', '已收藏为 ')}
                  <strong>{savedLabel(saved.label)}</strong>
                </p>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault()
                    if (!label.trim() || saving) return
                    setSaving(true)
                    setError('')
                    try {
                      await library.save(label, point)
                      setEditing(false)
                    } catch (reason) {
                      setError(
                        reason instanceof Error
                          ? reason.message
                          : tr('Couldn’t save this place.', '没有保存成功。'),
                      )
                    } finally {
                      setSaving(false)
                    }
                  }}
                >
                  <input
                    aria-label={tr('Saved place name', '收藏名称')}
                    autoComplete="off"
                    maxLength={110}
                    value={label}
                    onChange={(e) => rename(e.target.value)}
                  />
                  <button type="submit" disabled={saving || !label.trim()}>
                    {tr('Save', '保存')}
                  </button>
                </form>
              )}
              {error && <small role="alert">{error}</small>}
            </div>
          )}
          <BranchActions p={p} />
          <PlaceCat profile={p} mixed={mixed} />
          {data === null && (
            <p className="directoryRetry">
              {tr('Local details unavailable.', '本地详情未载入。')}{' '}
              <button type="button" onClick={() => again((i) => i + 1)}>
                {tr('Retry', '重试')}
              </button>
            </p>
          )}
          <AboutRows p={p} />
        </div>
        <footer className="branchFooter">
          <button className={view.focused === 0 ? 'strong' : ''} type="button" onClick={() => pick(0)}>
            <Flag size={15} />
            {tr('Set start', '设为起点')}
          </button>
          <button className={view.focused !== 0 ? 'strong' : ''} type="button" onClick={() => pick(1)}>
            <Navigation size={16} fill="currentColor" />
            {tr('Set destination', '设为终点')}
          </button>
        </footer>
      </div>
    </dialog>
  )
}
