import { aliasKey, type Favorite } from './favorites.ts'

// Clean only a travel lead-in. Exact saved names, qualifiers, numbers,
// multi-stop requests, questions about an existing trip and negations survive.
export function englishTravel(raw: string, favorites: Favorite[]) {
  if (raw.length > 256 || /[\r\n]/u.test(raw)) return raw
  const original = raw.trim()
  if (!/^[a-z]/i.test(original) || favorites.some((f) => aliasKey(f.label) === aliasKey(original)))
    return original
  const text = original.replace(/\s+/gu, ' ')
  const lead = text
    .replace(
      /^(?:hey (?:tripkeep|cat|kitty)[, ]+)?(?:please |plz )?(?:(?:i |we )?(?:wanna|want to|need to|would like to)|i['’]?d like to|can you|could you|would you|can i|could i|let['’]?s|please|plz)\s+(?:please )?(?=(?:go|get|head|travel|walk|drive|take me|navigate|bring me)\s+(?:to |from |home\b))/iu,
      '',
    )
    .replace(/^(?:i(?:['’]m| am) |we(?:['’]re| are) )(?:going|heading) to /iu, 'go to ')
    .replace(/^(?:bring me|get me|head|get|travel) to /iu, 'go to ')
    .replace(/^(?:please )?(?:take|bring|get) me home(?=[\s?!.]*$)/iu, 'go home')
  if (!/^(?:go|walk|drive|take me|navigate) (?:to |from |home\b)/iu.test(lead)) return original
  const clean = lead
    .replace(/[?!。！？，,\s.]+$/gu, '')
    .replace(/,? (?:please|plz|thanks|thank you)$/iu, '')
  return clean.replace(/ to (my (?:home|work|school))$/iu, (all, name: string) =>
    favorites.some((f) => aliasKey(f.label) === aliasKey(name)) ? all : ' to ' + name.slice(3),
  )
}
