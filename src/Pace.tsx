import { tr } from './language.ts'
import { scoped, demoMode } from './scope.ts'
import { useRef, useEffect, useState } from 'react'
import { Footprints } from 'lucide-react'
import { startPace } from './risk.ts'
import * as store from './store.ts'

export function usePace(message: (text: string) => void, failure: () => void, close: () => void) {
  const [pace, setPace] = useState<number>(),
    [measuring, setMeasuring] = useState(false),
    [allowed, setAllowed] = useState(false)
  const [mockSlow, setMockSlow] = useState(false)
  const seq = useRef(0),
    stop = useRef<(() => void) | undefined>(undefined)
  useEffect(
    () => () => {
      seq.current++
      stop.current?.()
    },
    [],
  )
  function resetPace() {
    seq.current++
    stop.current?.()
    stop.current = undefined
    setAllowed(false)
    setPace(undefined)
    setMeasuring(false)
    setMockSlow(false)
  }

  useEffect(() => {
    if (!('BroadcastChannel' in window)) return
    const channel = new BroadcastChannel(scoped('tripkeep-pace-reset'))
    channel.onmessage = () => {
      resetPace()
    }
    return () => channel.close()
  }, [])
  async function grant() {
    if (demoMode) return
    resetPace()
    close()
    const token = seq.current
    setAllowed(true)
    setMeasuring(true)
    const savedState = await store.beginMeasurement().catch(() => null)
    if (!savedState) {
      resetPace()
      failure()
      message(tr('Storage unavailable. Measurement stopped.', '本机存储不可用，已停止测速'))
      return
    }
    const { average: saved, revision } = savedState
    if (seq.current !== token) return
    setPace(saved)
    message(
      saved
        ? tr('Using saved pace while recalibrating.', '已使用本机平均步速，正在校准')
        : tr('Walk normally outdoors. Keep the app open.', '请在户外正常步行，保持页面打开'),
    )
    stop.current = startPace(
      async (speed) => {
        if (seq.current !== token) return
        setMeasuring(false)
        const average = saved === undefined ? speed : (saved + speed) / 2
        const ok = await store.setAverage(average, revision).catch(() => {
          failure()
          return false
        })
        if (seq.current !== token) return
        if (!ok) {
          resetPace()
          message(tr('Pace wasn’t saved. Please give permission again.', '步速未保存，请重新授权'))
          return
        }
        setPace(average)
        message(tr('Pace updated · ', '步速校准完成 · ') + average.toFixed(2) + ' m/s')
      },
      (msg) => {
        if (seq.current === token) {
          setMeasuring(false)
          message(msg)
        }
      },
    )
  }
  function decline() {
    resetPace()
    close()
    message(
      tr(
        'Using standard pace. Your route and alerts are unchanged.',
        '按默认步速估算，路线和提醒不受影响',
      ),
    )
  }

  function simulate() {
    const next = !mockSlow
    resetPace()
    setMockSlow(next)
    close()
    message(
      next
        ? tr('Demo pace · 1 m/s, no location used', '模拟每秒 1 米，未使用定位')
        : tr('Demo pace reset', '模拟步速已重置'),
    )
  }
  return { pace: mockSlow ? 1 : pace, allowed, measuring, resetPace, grant, decline, simulate, mockSlow }
}

export function PaceConsent({
  session,
  demo,
  ended,
}: {
  session: ReturnType<typeof usePace>
  demo: boolean
  ended: boolean
}) {
  const { allowed, measuring, grant, decline, simulate, mockSlow } = session
  if (demo)
    return (
      <>
        <div className="paceIcon">
          <Footprints size={32} />
        </div>
        <h3>{tr('Try a different pace', '体验不同步速')}</h3>
        <p className="muted">
          {tr(
            'The default is 1.25 m/s. Try a slower pace to see how it affects walking and transfer times. No location or personal pace is saved.',
            '默认按每秒 1.25 米估算。切换到较慢的模拟步速，查看到站和换乘时间的变化。不会读取定位或保存个人步速。',
          )}
        </p>
        <button className="primary wide" onClick={simulate}>
          {mockSlow
            ? tr('Use standard pace', '恢复默认步速')
            : tr('Try 1 m/s', '用模拟步速体验 · 1 米/秒')}
        </button>
        <button className="secondary wide" onClick={decline}>
          {tr('Not this time', '这次不用')}
        </button>
      </>
    )
  return (
    <>
      <div className="paceIcon">
        <Footprints size={32} />
      </div>
      <h3>
        {allowed
          ? tr('Personal pace is on for this trip', '这趟已授权使用个人步速')
          : tr('Use your walking pace to check connections?', '用你的步速判断能否赶上车？')}
      </h3>
      <p className="muted">
        {tr(
          'With permission, Tripkeep reads your saved pace and calibrates using location while open. Only the average is saved on this device. Each trip needs permission.',
          '同意后读取本机平均值，并在前台通过定位校准。本机只保留一个平均步速，不保存测速轨迹。每趟重新授权。',
        )}
      </p>
      <p className="muted">
        {tr(
          'Without permission, estimates use 1.25 m/s. Alerts and saving still work.',
          '本趟未授权时不会读取个人步速。默认按每秒 1.25 米估算。拒绝不影响提醒或路线保存。',
        )}
      </p>
      <button className="primary wide" disabled={measuring || ended} onClick={grant}>
        {measuring
          ? tr('Measuring with the app open…', '前台测量中…')
          : allowed
            ? tr('Recalibrate', '重新校准')
            : tr('Allow for this trip', '这趟允许')}
      </button>
      <button className="secondary wide" onClick={decline}>
        {allowed
          ? tr('Stop and revoke permission', '停止并撤回本趟授权')
          : tr('Not this time', '这次不用')}
      </button>
    </>
  )
}
export async function deletePace() {
  await store.forgetAverage()
  if ('BroadcastChannel' in window) {
    const c = new BroadcastChannel(scoped('tripkeep-pace-reset'))
    c.postMessage('deleted')
    c.close()
  }
}
