import { CatAvatar } from './CatAvatar.tsx'
import { tr, language } from './language.ts'
import {
  ArrowLeft,
  Bookmark,
  X,
  Star,
  ChevronRight,
  History,
  LogOut,
  Menu,
  PlayCircle,
  Search,
  Settings,
  WifiOff,
} from 'lucide-react'
import { lookupLabel, lookupTime, type Lookup } from './lookup.ts'
import { firstDeparture } from './boarding.ts'
import { endpointLabels } from './places.ts'
import { serviceName } from './ranking.ts'
import { tripWarning } from './observations.ts'
import type { Result } from './types.ts'

type Nav = {
  demo: boolean
  history: () => void
  menu: () => void
}

function MenuButton({ open }: { open: () => void }) {
  return (
    <button
      className="menuButton"
      aria-label={tr('Main menu', '主菜单')}
      aria-haspopup="dialog"
      onClick={open}
    >
      <Menu size={22} />
    </button>
  )
}

export function MapControls({
  landing,
  demo,
  online,
  hasTrips,
  onBack,
  onSearch,
  onGuide,
  road,
  sandbox,
  editing,
  liveAvailable,
  demoTime = '08:21',
  history,
  menu,
}: Nav & {
  landing: boolean
  online: boolean
  hasTrips: boolean
  onBack: () => void
  onSearch: () => void
  onGuide: () => void
  road?: boolean
  sandbox: boolean
  editing?: boolean
  liveAvailable?: boolean
  demoTime?: string
}) {
  const status =
    demo && liveAvailable ? (
      <a className="modeTag demoEntry openLive" href={'?view=plan&lang=' + language}>
        <span>{tr('Demo', '演示')}</span> {tr('Plan a real trip', '实际查路')} <ChevronRight size={15} />
      </a>
    ) : demo ? (
      <span className="modeTag demoEntry">
        <i />
        {tr('Demo ·', '演示 ·')} {demoTime}
      </span>
    ) : !online ? (
      <span className="modeTag offline">
        <WifiOff size={15} />
        {tr('Offline', '离线')}
      </span>
    ) : null
  if (landing)
    return (
      <nav className="discoveryBar" aria-label={tr('Map controls', '地图操作')}>
        <div className="searchPill">
          <button className="startSearch" onClick={onSearch}>
            {sandbox ? <PlayCircle size={22} /> : <Search size={22} />}
            {sandbox ? tr('Try a Melbourne trip', '体验墨尔本公交路线') : tr('Where to?', '搜索目的地')}
          </button>
          <button
            className={'guideButton' + (sandbox ? ' demoVoice' : '')}
            onClick={onGuide}
            aria-label={tr('Ask Tripkeep', '小途助手')}
            title={tr('Ask by voice or text', '问小途 · 语音或文字')}
            aria-haspopup="dialog"
          >
            <span className="guideWord" aria-hidden="true">
              {tr('Ask', '问小途')}
            </span>
            <CatAvatar size={36} />
            <span aria-hidden className="catWave">
              <i />
              <i />
              <i />
            </span>
          </button>
          <MenuButton open={menu} />
        </div>
        {status}
      </nav>
    )
  return (
    <nav className="mapActions" aria-label={tr('Map controls', '地图操作')}>
      <button
        className="backMap"
        aria-label={road ? tr('Close route preview', '退出道路预览') : tr('Back to map', '返回地图')}
        title={road ? tr('Close route preview', '退出道路预览') : tr('Back to map', '返回地图')}
        onClick={onBack}
      >
        <ArrowLeft size={21} />
      </button>
      {status}
      {!road && (
        <div className="mapActionGroup">
          {editing && !demo && liveAvailable && (
            <button
              className="mapCat"
              aria-label={tr('Ask Tripkeep', '小途助手')}
              aria-haspopup="dialog"
              onClick={onGuide}
            >
              <CatAvatar size={32} />
            </button>
          )}
          {hasTrips && (
            <button className="navHistory" onClick={history} aria-label={tr('Recent trips', '最近行程')}>
              <History size={18} />
              <span>{tr('Recent trips', '最近行程')}</span>
            </button>
          )}
          <MenuButton open={menu} />
        </div>
      )}
    </nav>
  )
}

// A resume action reads the saved service identity. It never geocodes a destination.
export function ResumeTrip({
  item,
  ambiguous,
  now,
  open,
  history,
}: {
  item: Result
  ambiguous: ReadonlySet<string>
  now: number
  open: () => void
  history: () => void
}) {
  const { journey: j, changes } = item
  const [, to] = endpointLabels(j.from, j.to, ambiguous)
  const { original, forecast } = firstDeparture(j, changes, now)
  const note = tripWarning(j, changes, now) ?? forecast
  return (
    <section className="resumeCard" aria-label={tr('Last trip', '上次路线')}>
      <button
        className="resumeTrip"
        aria-label={
          tr('Resume original service · ', '继续上次路线 · 返回原班次 ') +
          original +
          ' · ' +
          to +
          ' · ' +
          serviceName(j)
        }
        onClick={open}
      >
        <span className="resumeCopy">
          <span className="resumeTitle">
            <span>{tr('Resume trip', '返回原班次')}</span>
            <ChevronRight size={14} />
          </span>
          <strong title={to}>{to}</strong>
          <span className="resumeInfo">
            {original} · {serviceName(j)}
          </span>
          {note && <span className="resumeNote">{note}</span>}
        </span>
      </button>
      <button className="recentShortcut" onClick={history} aria-label={tr('Recent trips', '最近行程')}>
        <History size={20} />
        {tr('Recent', '最近行程')}
      </button>
    </section>
  )
}

// A dismissed search stays hidden. This action names no address and never
// suggests that background monitoring is active while the map is open.
export function ResumeFollowed({ open }: { open: () => void }) {
  return (
    <div className="quickResume resumeFollowed">
      <button type="button" className="continueLookup" onClick={open}>
        <Bookmark size={16} aria-hidden />
        <span>{tr('Resume followed trip', '继续已关注行程')}</span>
        <ChevronRight size={16} aria-hidden />
      </button>
    </div>
  )
}

export function ResumeLookup({
  row,
  now,
  open,
  hide,
}: {
  row: Lookup
  now: number
  open: () => void
  hide: () => void
}) {
  return (
    <section aria-label={tr('Last search', '上次查询')} className="quickResume resumeLookup">
      <button type="button" className="continueLookup" onClick={open}>
        <History size={17} aria-hidden />
        <span>
          {tr('Last search · ', '查看上次')}
          {lookupLabel(row.mode)}
        </span>
        <small>{lookupTime(row.opened, now)}</small>
      </button>
      <button
        className="hideLookup"
        type="button"
        aria-label={tr('Dismiss last search', '收起上次查询提示')}
        title={tr('Dismiss. You can still find it in Recent trips.', '收起，仍可在最近行程查看')}
        onClick={hide}
      >
        <X size={16} aria-hidden />
      </button>
    </section>
  )
}
export function AppMenu({
  demo,
  history,
  settings,
  changeMode,
  favorites,
}: Omit<Nav, 'menu'> & {
  settings: () => void
  changeMode: () => void
  favorites: () => void
}) {
  return (
    <nav className="mainMenu" aria-label={tr('Menu', '功能')}>
      <button onClick={history}>
        <History />
        {tr('Recent trips', '最近行程')}
        <ChevronRight />
      </button>
      <button onClick={favorites}>
        <Star />
        {tr('Saved places', '常用地点')}
        <ChevronRight />
      </button>
      <button onClick={settings}>
        <Settings />
        {tr('Settings & privacy', '设置与隐私')}
        <ChevronRight />
      </button>
      <button onClick={changeMode}>
        {demo ? <LogOut /> : <PlayCircle />}
        {demo ? tr('Exit demo', '退出演示') : tr('Try the demo', '体验演示')}
        <ChevronRight />
      </button>
    </nav>
  )
}
