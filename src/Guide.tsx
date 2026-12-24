import { tr } from './language.ts'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, X } from 'lucide-react'
import { VoiceControl } from './VoiceControl.tsx'
import { shortCommand, speechPlaces } from './hybrid.ts'
import { useTripAgent, type AgentHost } from './AgentCard.tsx'

export function Guide({ agent, onRoute }: { agent: AgentHost; onRoute: (text: string) => void }) {
  const { favorites, current, latest } = agent.env
  const previous = !!(current || latest)
  const action = useTripAgent(agent)
  const [value, setValue] = useState('')
  const [spoken, setSpoken] = useState(false)
  function useInput(raw: string, voice = false) {
    const text = shortCommand(raw.trim(), favorites)
    if (!text) return
    setValue(text)
    setSpoken(voice)
    if (!action.start(text)) onRoute(text)
  }
  return (
    <div className="guidePanel">
      <form
        className="islandBar"
        onSubmit={(e) => {
          e.preventDefault()
          useInput(value)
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
            if (action.panel) event.currentTarget.select()
          }}
          onChange={(e) => {
            setValue(e.target.value)
            action.reset()
            setSpoken(false)
          }}
        />
        {value.trim() && !spoken && !action.panel ? (
          <button type="submit" className="islandSend" aria-label={tr('Send', '发送')}>
            <ArrowUp size={20} />
          </button>
        ) : (
          <VoiceControl
            mixed={agent.mixedSpeech}
            extended
            hints={[...favorites.map((f) => f.label), ...speechPlaces]}
            onStart={() => {
              action.reset()
              setSpoken(true)
              setValue('')
            }}
            onText={(text) => useInput(text, true)}
          />
        )}
      </form>
      {action.panel}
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
