import type { Favorite } from './favorites.ts'

const streets = new Set(
  'st street rd road ave avenue lane ln dr drive boulevard blvd way ct court parade pde highway hwy crescent cres terrace tce place pl grove gr circuit cct close cl esplanade square sq'.split(
    ' ',
  ),
)
const roles = new Set(['home', 'school', 'work'])
const words = (s: string): string[] =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\p{Cf}/gu, '')
    .match(/\p{L}+|\p{N}+/gu) ?? []

// A whole alias may be split across spaces, punctuation or dictation fragments.
// No user-supplied text is treated as a regex. Lee must not match Leeds.
function includesAlias(tokens: string[], name: string) {
  if (!name) return false
  return tokens.some((_, i) => {
    let part = ''
    for (let j = i; j < tokens.length; j++) {
      part += tokens[j]
      if (part === name) return true
      if (!name.startsWith(part)) break
    }
    return false
  })
}

function privateRole(term: string) {
  // Remove only recognizable uses of the English role names in public names.
  const remaining = term
    .replace(/\b(home|work|school)\s+([a-z]+)\b/gu, (whole, _, next) =>
      streets.has(next) ? ' ' : whole,
    )
    .replace(/\b(?:primary|high|secondary|grammar|public|community|international)\s+school\b/gu, ' ')
    .replace(/\bschool of\b|\bhome (?:office|and community care)\b/gu, ' ')
  const tokens = words(remaining)
  return [...roles].some((role) => includesAlias(tokens, role))
}

// Only a unit/house number may contain a slash. A suburb/postcode can follow
// one address, but not a second house number, street or named destination.
function multiplePlaces(term: string) {
  const core = term
    .replace(
      /^(?:(?:unit|suite|flat|apt|apartment|shop|lot|level)\s+)?\d+[a-z]?\s*\/\s*(?=\d+[a-z]?(?:-\d+)?\s+)/u,
      '',
    )
    .replace(/^(?:unit|suite|flat|apt|apartment|shop|lot|level)\s+\d+[a-z]?\s*,?\s+(?=\d)/u, '')
    .replace(/(?:\s|,)(?:vic\s+)?\d{4}(?:,?\s+australia)?$/u, '')
  if (/[\/|;→?？\r\n]|\s[-–—]\s/u.test(core)) return true
  if (/\band\b|&/u.test(core) && !/\b(?:care|arts|museum|gallery|centre)$/u.test(core)) return true
  if ((core.match(/\b\d+[a-z]?(?:-\d+[a-z]?)?\b/gu)?.length ?? 0) > 1) return true
  let streetCount = 0
  return core.split(',').some((part, index) => {
    const tokens: string[] = part.match(/[\p{L}\p{N}]+/gu) ?? []
    // A leading St in St Kilda Road is a name, not a second street.
    for (let i = 1; i < tokens.length; i++) {
      if (!streets.has(tokens[i]) || /^\d/u.test(tokens[i - 1])) continue
      if (tokens[i] === 'st' && streets.has(tokens[i - 1])) continue
      if (++streetCount > 1) return true
    }
    const last = tokens.at(-1)
    return (
      index > 0 &&
      (/^\s*\d/u.test(part) ||
        (!!last &&
          (streets.has(last) || /^(?:station|campus|museum|library|airport|university)$/u.test(last))))
    )
  })
}

// Called on a single proposed term only after command and question parsing.
export function publicAddress(term: string, favorites: Favorite[], pendingLabel = ''): boolean {
  const clean = term
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\p{Cf}/gu, '')
    .trim()
  const tokens = words(clean)
  if (!tokens.length || multiplePlaces(clean) || privateRole(clean)) return false
  if (/^(?:find|show|give|look up|directions?|search|tell)\s/u.test(clean)) return false
  const mentions = (label: string) => {
    const name = words(label).join('')
    return !roles.has(name) && includesAlias(tokens, name)
  }
  return !mentions(pendingLabel) && !favorites.some((f) => mentions(f.label))
}
