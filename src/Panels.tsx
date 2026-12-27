import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { MiniIsland } from './Guide.tsx'
import { tr } from './language.ts'
import { demoMode } from './scope.ts'

export type Panel =
  | 'guide'
  | 'question'
  | 'repeat'
  | 'menu'
  | 'favorites'
  | 'history'
  | 'settings'
  | 'pace'
  | 'search'
  | 'results'
  | 'clear'
  | 'switch'

const titles: Record<Panel, string> = {
  guide: tr('Ask Tripkeep', '小途助手'),
  question: tr('Ask about this trip', '问这趟'),
  history: tr('Recent trips', '最近行程'),
  settings: tr('Settings & privacy', '设置与隐私'),
  pace: tr('Walking pace', '本次步速授权'),
  repeat: tr('Plan again', '重新查路'),
  menu: 'Tripkeep',
  favorites: tr('Saved places', '常用地点'),
  search: tr('Edit route', '编辑路线'),
  results: tr('Choose a route', '选择路线'),
  clear: demoMode ? tr('Clear demo trips?', '清空演示行程？') : tr('Clear all trips?', '清空全部行程？'),
  switch: tr('Switch trip alerts?', '切换行程提醒？'),
}

export function Sheet({
  page,
  close,
  children,
}: {
  page: Panel
  close: () => void
  children: ReactNode
}) {
  const el = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = el.current
    if (!d) return
    d.showModal()
    // Keep both ends of the recommendation inside the visible part of the map.
    const parent = d.parentElement
    const observer = new ResizeObserver(([entry]) => {
      parent?.style.setProperty('--sheet-height', entry.contentRect.height + 'px')
    })
    observer.observe(d)
    return () => {
      observer.disconnect()
      parent?.style.removeProperty('--sheet-height')
      d.close()
    }
  }, [])
  if (page === 'guide' || page === 'question')
    return (
      <MiniIsland title={titles[page]} close={close} trip={page === 'question'}>
        {children}
      </MiniIsland>
    )
  return (
    <dialog
      aria-labelledby="dialogTitle"
      ref={el}
      className={'sheet-' + page}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="sheetInner">
        <div className="dialogTitle">
          <h2 id="dialogTitle">
            {page === 'menu' && <img src="./green-cat.svg" alt="" width="30" height="30" />}
            {titles[page]}
            {page === 'menu' && <small>Melbourne</small>}
          </h2>
          <button aria-label={tr('Close', '关闭')} className="iconBtn" onClick={close}>
            <X size={20} />
          </button>
        </div>
        <div className="sheetBody">{children}</div>
      </div>
    </dialog>
  )
}

export function useNotice() {
  const [toast, setToast] = useState('')
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  function dismiss() {
    clearTimeout(timer.current)
    setToast('')
  }
  function message(text: string) {
    clearTimeout(timer.current)
    setToast(text)
    timer.current = window.setTimeout(dismiss, 4200)
  }
  return { toast, message, dismiss }
}
