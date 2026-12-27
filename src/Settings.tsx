import { version } from '../package.json'
import { tr, changeLanguage, language } from './language.ts'
import {
  History,
  SlidersHorizontal,
  Footprints,
  Trash2,
  ArrowRight,
  ArrowUpRight,
  Radio,
} from 'lucide-react'
import { models, type Provider } from './cloudContract.ts'
import { localHost, type Features } from './live.ts'
import { Preferences } from './RouteChoice.tsx'
import { type Preference } from './ranking.ts'
import { demoMode } from './scope.ts'
import { contact } from './Planner.tsx'
import { demoChanges } from './demo.ts'
export type Scenario = Parameters<typeof demoChanges>[1]
const scenarios: Record<Scenario, string> = {
  normal: tr('On time', '准点'),
  delay: tr('6 min late', '晚点 6 分'),
  cancel: tr('Cancelled', '取消'),
  skipped: tr('Stop skipped', '跳站'),
}

export function Settings({
  saved,
  save,
  onHistory,
  onPace,
  onDeletePace,
  onClear,
  scenario,
  simulate,
  hasTrip,
  hasHistory,
  recentEnabled,
  setRecent,
  features,
  ai,
  setAi,
  mixedSpeech,
  setMixedSpeech,
  speech,
  replay,
}: {
  features: Features
  replay?: () => void
  ai?: Provider
  setAi: (v: Provider | undefined) => void
  mixedSpeech: boolean
  setMixedSpeech: (v: boolean) => void
  speech: { available: boolean; read: boolean; toggle: () => void }
  saved: Preference
  save: (p: Preference) => void
  onHistory: () => void
  onPace: () => void
  onDeletePace: () => void
  onClear: () => void
  scenario: Scenario
  simulate: (v: Scenario) => void
  hasTrip: boolean
  hasHistory: boolean
  recentEnabled: boolean
  setRecent: (value: boolean) => void
}) {
  return (
    <>
      {demoMode && (
        <section className="scenarioBox">
          <h4>
            <Radio size={17} />
            {tr('Demo mode', '演示模式')}
          </h4>
          <p>
            {tr(
              'Try a sample trip with a fixed clock. Your trips, preferences and alerts stay unchanged.',
              '使用独立的模拟行程和固定时钟，不影响实际行程、偏好或提醒。',
            )}
          </p>
          {hasTrip && !replay && (
            <>
              <div className="simulate" role="group" aria-label={tr('Demo service status', '模拟车况')}>
                {Object.entries(scenarios).map(([s, name]) => (
                  <button key={s} aria-pressed={scenario === s} onClick={() => simulate(s as Scenario)}>
                    {name}
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
      )}
      <label className="languageRow">
        <span>{tr('Language', '语言')}</span>
        <select
          aria-label={tr('Language', '语言')}
          value={language}
          onChange={(event) => changeLanguage(event.currentTarget.value === 'zh' ? 'zh' : 'en')}
        >
          <option value="en" lang="en">
            English
          </option>
          <option value="zh" lang="zh-CN">
            简体中文
          </option>
        </select>
      </label>
      <h4 className="settingsPref">
        <SlidersHorizontal size={16} />
        {demoMode ? tr('Demo route preference', '演示路线偏好') : tr('Route preference', '默认路线偏好')}
      </h4>
      <Preferences saved={saved} save={save} />
      <h4>{tr('Tripkeep assistant', '小途助手')}</h4>
      {localHost() && (
        <a
          className="playWait servicesLink"
          href={language === 'en' ? '/api/tripkeep/connect' : '/api/tripkeep/connect?lang=zh'}
          target="_blank"
          rel="noreferrer"
        >
          {tr('Connect live services', '连接车况与 AI 服务')} <ArrowUpRight size={16} />
        </a>
      )}
      <section className="cloudNote">
        {!demoMode && (
          <>
            {features.speech === 'qianwen-cn' && (
              <>
                <button
                  type="button"
                  className="recentToggle"
                  role="switch"
                  aria-checked={mixedSpeech}
                  aria-describedby="mixedDetails"
                  onClick={() => setMixedSpeech(!mixedSpeech)}
                >
                  {tr('Bilingual voice input', '中英混合听写')}
                  <span aria-hidden />
                </button>
                <p className="muted" id="mixedDetails">
                  {tr(
                    'Use the cat’s voice button to send up to 12 seconds of audio to Qwen in Beijing. Charges may apply. Tripkeep saves no audio. Turns off on reload.',
                    '仅本次打开有效。点小途的语音键后，这句话的原声会传到千问北京，最长 12 秒，按量计费。Tripkeep 不保存录音。',
                  )}
                </p>
              </>
            )}
            <button
              type="button"
              className="recentToggle"
              role="switch"
              aria-checked={!!ai}
              aria-describedby="cloudDetails"
              disabled={!features.ai}
              onClick={() => setAi(ai ? undefined : features.ai)}
            >
              {tr('Use AI for unclear requests', '听不懂时用云端')}
              <span aria-hidden />
            </button>
            <p className="muted" id="cloudDetails">
              {features.ai
                ? tr(
                    'When local matching fails, send text to ',
                    '本次打开有效。本机无法理解时才将文字发给',
                  ) +
                  models[features.ai] +
                  tr(
                    '. Known places are masked. Avoid private details. No audio or GPS. Resets on reload.',
                    '。已识别地点会替换成代号，其余文字会发送，请勿说隐私信息。此开关不发送录音、定位或行程记录。',
                  )
                : tr(
                    'Connect Qwen or GLM to enable this. Requests understood on your device stay there.',
                    '连接智谱或千问后可开启。本机能处理的问题不会发送。',
                  )}
            </p>
          </>
        )}
        <button
          type="button"
          className="recentToggle"
          role="switch"
          aria-checked={speech.read && speech.available}
          disabled={!speech.available}
          aria-describedby="speechDetails"
          onClick={speech.toggle}
        >
          {tr('Read out service changes', '朗读车况变化')}
          <span aria-hidden />
        </button>
        <p className="muted" id="speechDetails">
          {speech.available
            ? tr(
                'Read out alerts for this trip using a voice on this device. This session only.',
                '本次打开时，用设备的中文语音朗读已开启的行程提醒。',
              )
            : tr(
                'No English voice is available. You’ll still see alerts on screen.',
                '未找到本机中文语音，仍会显示文字提醒。',
              )}
        </p>
        {replay ? (
          <button className="playWait" type="button" onClick={replay}>
            {tr('Replay the alert', '重播等车提醒')} <Radio size={16} />
          </button>
        ) : (
          <a className="playWait" href="?demo=1&view=wait">
            {tr('Try an alternative service', '体验等车提醒与改乘')} <ArrowUpRight size={15} />
          </a>
        )}
      </section>
      <h4>{demoMode ? tr('Demo data', '演示数据') : tr('On this device', '本机数据')}</h4>
      <button
        className="recentToggle"
        type="button"
        role="switch"
        aria-checked={recentEnabled}
        aria-describedby="recentDetails"
        onClick={() => setRecent(!recentEnabled)}
      >
        {tr('Prefer recently used places', '优先显示最近选过的收藏')}
        <span aria-hidden />
      </button>
      <p id="recentDetails" className="muted">
        {tr(
          'Break ties using your last 20 saved-place selections. IDs and dates stay on this device for 30 days. Turn this off to clear them.',
          '只在匹配程度相同时调整顺序。本机最多记录 20 个收藏编号和选择时间，保留 30 天。关闭即清除。',
        )}
      </p>
      <button className="listItem" onClick={onHistory}>
        <History size={18} />
        {tr('Recent trips and auto-delete', '管理最近行程与清理方式')}
        <ArrowRight size={16} />
      </button>
      {hasTrip && (
        <button className="listItem" onClick={onPace}>
          <Footprints size={18} />
          {tr('Walking pace for this trip', '本趟步速与授权')}
          <ArrowRight size={16} />
        </button>
      )}
      {!demoMode && (
        <button className="listItem" onClick={onDeletePace}>
          <Trash2 size={18} />
          {tr('Delete saved walking pace', '删除本机平均步速')}
        </button>
      )}
      {hasHistory && (
        <button className="listItem" onClick={onClear}>
          <Trash2 size={18} />
          {demoMode ? tr('Clear demo trips', '清空演示行程') : tr('Clear all trips', '清空全部行程')}
        </button>
      )}
      {!demoMode && (
        <>
          <p className="muted">
            {features.victoria
              ? tr(
                  'While the app is open, Tripkeep checks live service updates every minute for the trip you follow. ',
                  '打开行程提醒后，在前台每分钟核对一次维州车况。',
                )
              : tr(
                  'Live updates aren’t connected. You can refresh manually. ',
                  '未连接维州车况，可手动刷新。',
                )}
            {tr(
              'You can follow one trip at a time. No background tracking or lock-screen alerts.',
              '一次只提醒一趟，不后台定位或发送锁屏通知。',
            )}
          </p>
        </>
      )}
      <details className="sources">
        <summary>{tr('Map data and privacy', '地图来源与隐私')}</summary>
        <p className="muted">
          {tr('Local suggestions use adapted data from ', '本地地点建议使用以下来源的整理数据 ')}
          <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">
            GeoNames
          </a>
          {tr(' and the ', ' 和 ')}
          <a
            href="https://opendata.transport.vic.gov.au/dataset/public-transport-lines-and-stops"
            target="_blank"
            rel="noreferrer"
          >
            Department of Transport and Planning, Victoria
          </a>
          {' ('}
          <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
            CC BY 4.0
          </a>
          {tr(
            '). Suggestion distances are straight lines. Suburb pins mark approximate centres.',
            '）。建议显示的是直线距离，地区标记为大致中心。',
          )}
        </p>
        <p className="muted">
          {tr('Shops and attractions from ', '商家与景点数据来源 ')}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            © OpenStreetMap contributors
          </a>
          {' · '}
          <a
            href="https://download.geofabrik.de/australia-oceania/australia/victoria.html"
            target="_blank"
            rel="noreferrer"
          >
            Geofabrik
          </a>
          {' · '}
          <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">
            ODbL 1.0
          </a>
          {tr(
            '. Suggestions are local. Selecting both places sends their coordinates to Transitous for directions.',
            '。本地生成地点建议。选好起终点后会向 Transitous 发送两地坐标来查询路线。',
          )}
        </p>
        <p className="muted">
          {tr(
            'The first place you open downloads a public directory. This browser can keep two versions and up to 12 viewed photos for 30 days. Tap a photo credit to check its source and licence.',
            '首次打开地点时会下载公开目录。浏览器可缓存两个版本和最多 12 张已查看的照片，保留 30 天。点击照片署名可查看来源与许可。',
          )}
        </p>
        <p className="muted">
          {tr(
            'Asking for weather or daylight sends only the place’s approximate coordinates (rounded to 0.01°) to ',
            '查询天气或日照时，仅将地点坐标（四舍五入至 0.01°）发送至 ',
          )}
          <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
            Open-Meteo
          </a>
          {' ('}
          <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
            CC BY 4.0
          </a>
          {tr(
            '). Results stay in this tab for 15 minutes. If a refresh fails, an earlier reading under an hour old can appear with its time. External links open the provider’s site.',
            '）。结果在当前标签页内复用 15 分钟。如刷新失败，会标明时间并显示一小时内的旧数据。外部链接将打开相应服务的网站。',
          )}
        </p>
        <p className="muted">
          {tr('Routes use', '在线查路使用')}{' '}
          <a href="https://transitous.org/sources/" target="_blank" rel="noreferrer">
            Transitous · Transport Victoria
          </a>
          {tr('. Your selected places are sent with the request. ', '。查询会发送指定地点，')}
          <a href="https://transitous.org/privacy/" target="_blank" rel="noreferrer">
            {tr('Request logs', '请求日志')}
          </a>
          {tr(
            ' are kept for up to two days. OpenFreeMap loads tiles for the area on screen.',
            '最长保留两天。OpenFreeMap 底图会请求当前视图的地图数据。',
          )}
        </p>
        <p className="muted">
          {tr(
            'This device keeps up to five recent searches and selected transit trips. Recent places come from those records. Only your average walking pace is saved. Using it requires permission each trip.',
            '本机保留最近 5 组未选查询和已选公交行程。最近一组备选跟随已选班次。最近地点来自这些记录。步速只留平均值，每次使用需重新授权。',
          )}
        </p>
        <p className="muted">
          {tr(
            'Voice starts only when you tap. By default, speech is processed on this device. The optional bilingual mode sends audio from the cat to Qwen in Beijing. Tripkeep doesn’t save recordings or conversations. If the browser has no offline pack, the first tap loads English (41 MB) or Mandarin (44 MB). Walking and driving previews keep your selected transit trip intact.',
            '默认在本机识别。中英混合听写仅用于小途，开启后本句原声会传至千问北京。点语音输入后才会使用麦克风，语音和问答内容不存入行程。浏览器没有本机语音时，首次使用时将加载英语（约 41 MB）或普通话（约 44 MB）模型。查询地址或路线前可先核对地点。驾车和步行预览不会覆盖原班次。',
          )}
        </p>
        <p className="muted">
          {tr('Alerts use', '开启提醒后，可用时读取')}{' '}
          <a
            href="https://opendata.transport.vic.gov.au/dataset/gtfs-realtime"
            target="_blank"
            rel="noreferrer"
          >
            Transport Victoria · GTFS Realtime
          </a>
          {tr(' (Victoria’s Department of Transport and Planning, ', '（维州交通与规划厅，')}
          <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
            CC BY 4.0
          </a>
          {tr(
            '). Tripkeep matches updates to your selected service. Checking alternatives sends the stop ID to Transitous. Choosing one also sends the service ID to verify stops.',
            '）。应用按原行程筛选并转换时刻。查询同站车辆时，Transitous 会收到上车站编号。点改乘后，再发送所选班次编号，核对沿途停站。',
          )}
        </p>
        {contact && (
          <a className="link" href={contact} target="_blank" rel="noreferrer">
            {tr('Contact', '项目联系页')}
            <ArrowUpRight size={15} />
          </a>
        )}
      </details>
      <p className="appVersion">Tripkeep · {version}</p>
    </>
  )
}
