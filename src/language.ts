export type Language = 'en' | 'zh'
const key = 'tripkeep.language'
export function readLanguage(storage?: Pick<Storage, 'getItem'>): Language {
  try {
    return storage?.getItem(key) === 'zh' ? 'zh' : 'en'
  } catch {
    return 'en'
  }
}

function current(): Language {
  // Headless use of the original domain helpers keeps their source vocabulary.
  if (typeof document === 'undefined') return 'zh'
  try {
    const param = new URL(location.href).searchParams.get('lang')
    if (param === 'en' || param === 'zh') return param
    return readLanguage(localStorage)
  } catch {
    return 'en'
  }
}
export const language = current()
export const english = language === 'en'
export function tr(en: string, zh: string) {
  return english ? en : zh
}
if (typeof document !== 'undefined') {
  document.documentElement.lang = tr('en-AU', 'zh-CN')
  document.title = tr('Tripkeep · Melbourne travel', 'Tripkeep · 墨尔本出行')
}
export function changeLanguage(next: Language) {
  if (next === language) return
  const url = new URL(location.href)
  try {
    localStorage.setItem(key, next)
    url.searchParams.delete('lang')
  } catch {
    url.searchParams.set('lang', next)
  }
  // A new page also resets all per-session audio and cloud permissions.
  if (url.href === location.href) location.reload()
  else location.replace(url.href)
}
export function changeCount(count: number, overview = false) {
  if (!english) return (overview ? '全程换乘 ' : '换乘 ') + count + ' 次'
  if (count === 0) return 'Direct'
  return count === 1 ? '1 change' : count + ' changes'
}

export function displayName(value: string, lang = language) {
  if (lang === 'zh') return value
  if (value === '我的位置') return 'My location'
  if (value === '上次定位') return 'Previous location'
  return value
}
export function savedLabel(value: string, lang = language) {
  if (lang === 'zh') return value
  if (value === '家') return 'Home'
  if (value === '学校') return 'School'
  if (value === '公司') return 'Work'
  return displayName(value, lang)
}

/** Map the built-in POI labels without translating a rider’s own names. */
export function placeLabel(item: { point: { name: string }; label: string; favoriteId?: string }) {
  if (!english || item.favoriteId) return savedLabel(item.label)
  const name = item.point.name
  if (name === 'The University of Melbourne') return 'University of Melbourne'
  if (name.includes(' · ')) return name.split(' · ')[0]
  return name.replace(/ Station$/u, '')
}
export function matchReason(reason: string) {
  if (!english) return reason
  const labels: Record<string, string> = {
    已收藏: 'Saved',
    收藏地点拼写相近: 'Similar saved name',
    收藏地点读音相近: 'Sounds like a saved place',
    拼写相近: 'Similar spelling',
    读音相近: 'Similar sound',
    本地地名: 'Local place',
    收藏地点: 'Saved place',
  }
  return labels[reason] ?? reason
}
