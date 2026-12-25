import { english, tr, savedLabel } from './language.ts'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, X, ChevronRight, MapPin, TrainFront, Star } from 'lucide-react'
import { VoiceControl } from './VoiceControl.tsx'
import { preparePlaceSearch } from './localPlaces.ts'
import { shortCommand, speechPlaces } from './hybrid.ts'
import { useTripAgent, type AgentHost } from './AgentCard.tsx'
import { catDestination, type CatPick } from './catDestination.ts'
import { samePoint } from './shortcuts.ts'
import { plannerInput } from './plannerInput.ts'

type Offer = Extract<CatPick, { candidate: unknown }>
function PlaceOffer({ offer, onPick }: { offer: Offer; onPick: (pick: CatPick) => void }) {
  const { candidate: c, mode } = offer
  const Icon = c.favoriteId ? Star : c.point.name.endsWith(' Station') ? TrainFront : MapPin
  const title = c.favoriteId ? savedLabel(c.label) : c.point.name
  const prompt =
    c.street || /拼写|读音/.test(c.reason)
      ? tr('Did you mean', '你是说')
      : mode === 'walk'
        ? tr('Walk to', '步行去')
        : mode === 'car'
          ? tr('Drive to', '开车去')
          : tr('Go to', '前往')
  return (
    <div className="islandAnswer quickPlace" aria-live="polite">
      <button type="button" className="placeCandidate catPick" onClick={() => onPick(offer)}>
        <span className="catPickIcon">
          <Icon size={20} aria-hidden />
        </span>
        <span>
          <small>{prompt}</small>
          <b>{title}</b>
          {c.favoriteId && title !== c.point.name && <small>{c.point.name}</small>}
        </span>
        <ChevronRight size={20} aria-hidden />
      </button>
      {c.street && (
        <button
          type="button"
          className="catStreet"
          onClick={() => onPick({ term: c.street!, addNumber: true, mode })}
        >
          <MapPin size={16} aria-hidden />
          {tr('Find an address on ', '查找街道地址 · ')}
          {c.street}
        </button>
      )}
    </div>
  )
}
export function Guide({
  agent,
  onRoute,
  onPick,
}: {
  agent: AgentHost
  onRoute: (text: string) => void
  onPick?: (pick: CatPick) => void
}) {
  const { favorites, current, latest } = agent.env
  const previous = !!(current || latest)
  const action = useTripAgent(agent)
  const [value, setValue] = useState('')
  const [spoken, setSpoken] = useState(false)
  const [offer, setOffer] = useState<Offer>()
  const [retry, setRetry] = useState(false)
  useEffect(() => {
    const saved = offer?.candidate
    if (
      saved?.favoriteId &&
      !favorites.some(
        (f) => f.id === saved.favoriteId && f.label === saved.label && samePoint(f.point, saved.point),
      )
    ) {
      setOffer(undefined)
      setRetry(true)
    }
  }, [favorites, offer])
  const reset = () => {
    action.reset()
    setOffer(undefined)
    setRetry(false)
  }
  function useInput(raw: string, voice = false) {
    const text = shortCommand(raw.trim(), favorites)
    if (!text) return
    setValue(raw.trim())
    setSpoken(voice)
    if (onPick && english && agent.canQuery) {
      const target = catDestination(text, favorites)
      if (target) {
        reset()
        if ('candidate' in target) setOffer(target)
        else onPick(target)
        return
      }
    }
    if (!action.start(text)) {
      if (english && !/\p{Script=Han}/u.test(text)) {
        const entry = plannerInput(text, favorites, 1, false)
        // Keep an unanswered conversation out of the address form. A bare
        // place still belongs to the existing start and mode.
        if (entry.kind === 'help') {
          setRetry(true)
          return
        }
        if (onPick && agent.canQuery && entry.kind === 'address' && !entry.direct && !entry.preference) {
          onPick({ term: entry.term, mode: entry.mode })
          return
        }
      }
      onRoute(text)
    }
  }
  return (
    <div className="guidePanel">
      <form
        className="islandBar"
        onSubmit={(e) => {
          e.preventDefault()
          if (offer && onPick) onPick(offer)
          else useInput(value)
        }}
      >
        <input
          aria-label={tr('Ask about a route', '告诉小途')}
          enterKeyHint="send"
          autoComplete="off"
          maxLength={240}
          placeholder={
            previous
              ? tr('Where to? Or ask about a trip', '去哪儿？也可以问上次行程')
              : tr('Type or say a destination', '想去哪儿？打字或说话')
          }
          value={value}
          onFocus={(event) => {
            if (action.panel || offer || retry) event.currentTarget.select()
          }}
          onChange={(e) => {
            if (onPick && agent.canQuery && !value && e.target.value) preparePlaceSearch()
            setValue(e.target.value)
            reset()
            setSpoken(false)
          }}
        />
        {value.trim() && !spoken && !action.panel && !offer && !retry ? (
          <button type="submit" className="islandSend" aria-label={tr('Send', '发送')}>
            <ArrowUp size={20} />
          </button>
        ) : (
          <VoiceControl
            mixed={agent.mixedSpeech}
            onListening={onPick && agent.canQuery ? preparePlaceSearch : undefined}
            extended
            hints={[...favorites.map((f) => f.label), ...speechPlaces]}
            onStart={() => {
              reset()
              setSpoken(true)
              setValue('')
            }}
            onText={(text) => useInput(text, true)}
          />
        )}
      </form>
      {offer && onPick ? (
        <PlaceOffer offer={offer} onPick={onPick} />
      ) : retry ? (
        <div role="status" className="guideNotice">
          {tr('Which place? Try just the name or suburb.', '想去哪儿？试试只说地名或城区。')}
        </div>
      ) : (
        action.panel
      )}
    </div>
  )
}

// A light-dismiss overlay. Keep the map visible and never open a keyboard on a voice tap.
export function MiniIsland({
  title,
  close,
  children,
  trip,
}: {
  title: string
  close: () => void
  children: ReactNode
  trip: boolean
}) {
  const root = useRef<HTMLElement>(null)
  const back = useRef(document.activeElement)
  const closeRef = useRef(close)
  closeRef.current = close
  useEffect(() => {
    const outside = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) closeRef.current()
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault()
        closeRef.current()
        const target = back.current
        if (target instanceof HTMLElement) target.focus({ preventScroll: true })
      }
    }
    // When a rider expands a calculation, leave the trip heading below it.
    // Follow the actual content height, including translations and text zoom.
    const island = root.current
    const parent = island?.parentElement
    const observer =
      trip && island
        ? new ResizeObserver(([entry]) => {
            parent?.style.setProperty('--ask-height', entry.contentRect.height + 'px')
          })
        : undefined
    if (island) observer?.observe(island)
    const input = island?.querySelector('input')
    if (matchMedia('(pointer:fine)').matches && !input?.value) input?.focus({ preventScroll: true })
    else root.current?.focus({ preventScroll: true })
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('keydown', key)
    return () => {
      observer?.disconnect()
      parent?.style.removeProperty('--ask-height')
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('keydown', key)
    }
  }, [trip])
  return (
    <section
      role="dialog"
      aria-label={title}
      tabIndex={-1}
      ref={root}
      className={'miniIsland ' + (trip ? 'onTrip' : 'onMap')}
    >
      <div className="islandBody">
        <img
          className="islandCat"
          src="/green-cat.svg"
          width="46"
          height="46"
          alt=""
          aria-hidden="true"
        />
        <button type="button" className="islandClose" onClick={close} aria-label={tr('Close', '关闭')}>
          <X size={19} />
        </button>
        {children}
      </div>
    </section>
  )
}
