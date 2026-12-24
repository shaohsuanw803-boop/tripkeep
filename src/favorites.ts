import { tr } from './language.ts'
import { recallMode, blocksTripAction } from './utterance.ts'
import type { Point } from './types.ts'

export type Favorite = { id: string; label: string; point: Point }

const aliases = new Map([
  ['home', '家'],
  ['school', '学校'],
  ['work', '公司'],
])
const locationReferences = new Set([
  '我的位置',
  '上次定位',
  '当前位置',
  '上次位置',
  '当前定位',
  '我的当前位置',
  '我现在的位置',
  '现在的位置',
  'mylocation',
  'currentlocation',
  'lastlocation',
  'here',
  '这里',
])

function normalized(raw: string) {
  return typeof raw === 'string'
    ? raw
        .normalize('NFKC')
        .replace(/\p{Cf}/gu, '')
        .replace(/[\s\p{Cc}]+/gu, ' ')
        .trim()
    : ''
}

// Match an entire alias. “Home Office” never resolves to “家”.
export function aliasKey(raw: string): string {
  const key = normalized(raw)
    .toLowerCase()
    .replaceAll(' ', '')
    .replace(/[。,.!?]+$/u, '')
  return aliases.get(key) ?? key
}

// Old, correctly stored names must survive additions to the command vocabulary.
function storedLabel(raw: string): string {
  const label = normalized(raw)
    .replace(/[。,.!?]+$/u, '')
    .trim()
  if (!/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(label))
    throw new Error(
      tr('Give this place a label, such as Home or School.', '请填写收藏名称，比如家、学校或图书馆。'),
    )
  const key = aliasKey(label)
  if (
    locationReferences.has(key) ||
    /^(?:继续|找回|恢复|查看|打开)?(?:上次|上一次|上趟|上一趟|最近)的?(?:路线|行程)$/u.test(key) ||
    /^(?:回家|回学校|回公司|起点|终点|出发地|目的地)$/u.test(key) ||
    /^(?:我想要|我要|我想|想要|带我|请带我|帮我|请帮我|请|想)?(?:导航|去|前往|到|回)/u.test(key) ||
    /(?:不要|不想|别去|不去|不回|先去|再去|再回|明早|明天|今晚|然后|后天|顺路|途经)/u.test(key) ||
    /^从.+(?:出发|到|去|回|前往)/u.test(key) ||
    /(?:\s+to\s+|^from\s+|→|->|^don't\s+|^not\s+)/iu.test(label) ||
    /^(?:go to|take me to|navigate to|go home|resume last route)\b/i.test(label)
  )
    throw new Error(
      tr(
        'This label sounds like a travel command. Choose another.',
        '这个名称容易和出行指令混淆，请换一个收藏名称。',
      ),
    )
  return label
}

export function validateLabel(raw: string): string {
  const label = storedLabel(raw)
  if (recallMode(label) || blocksTripAction(label))
    throw new Error(
      tr(
        'This label sounds like a travel command. Choose another.',
        '这个名称容易和出行指令混淆，请换一个收藏名称。',
      ),
    )
  return label
}

// Keep only the fields used for routing and disambiguation. Never keep GPS samples.
export function favoritePoint(point: Point): Point {
  const name = normalized(point?.name)
  if (!name || locationReferences.has(aliasKey(name)))
    throw new Error(
      tr(
        'Choose an address or a stop. Live locations can’t be saved.',
        '请选择具体的地址或车站，不能收藏定位记录。',
      ),
    )
  const { lat, lon, id, detail } = point
  // Same service area as the planner. A favorite should be usable for a query.
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -38.7 ||
    lat > -37.2 ||
    lon < 144 ||
    lon > 146.2
  )
    throw new Error(tr('Choose a place in or near Melbourne.', '请选择墨尔本及周边的有效地点。'))
  return {
    name: point.name.trim(),
    lat,
    lon,
    ...(typeof id === 'string' ? { id } : {}),
    ...(typeof detail === 'string' ? { detail } : {}),
  }
}

// Fail closed on writes. A damaged favorites list must not prevent trip recovery.
export function decodeFavorites(raw?: string, writing = false): Favorite[] {
  if (raw === undefined) return []
  try {
    const entries: Favorite[] = JSON.parse(raw)
    if (!Array.isArray(entries)) throw new Error()
    const ids = new Set<string>()
    const keys = new Set<string>()
    return entries.map(({ id, label, point }) => {
      const key = aliasKey(label)
      if (typeof id !== 'string' || !id || ids.has(id) || keys.has(key)) throw new Error()
      ids.add(id)
      keys.add(key)
      return { id, label: storedLabel(label), point: favoritePoint(point) }
    })
  } catch {
    if (writing)
      throw new Error(
        tr(
          'Couldn’t read your saved places. Your previous data is unchanged.',
          '无法读取原有收藏，为避免覆盖，未保存本次修改。',
        ),
      )
    return []
  }
}
