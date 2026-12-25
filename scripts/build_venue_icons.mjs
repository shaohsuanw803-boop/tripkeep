// npm run icons:places rebuilds the small MapLibre icon strip from Lucide.
import { writeFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { symbols, colors } from '../src/venueSymbols.ts'
const keys = Object.keys(symbols)
const tiles = keys.map((key, i) => {
  const g = renderToStaticMarkup(
    createElement(symbols[key], { color: '#ffffff', size: 26, strokeWidth: 2.25, x: 11, y: 11 }),
  )
  return `<g transform="translate(${i * 48} 0)"><circle cx="24" cy="24" r="22" fill="${colors[key][0]}" stroke="#fff" stroke-width="3"/>${g}</g>`
})
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${48 * keys.length}" height="48">${tiles.join('')}</svg>\n`
writeFileSync(new URL('../src/data/venue-icons.svg', import.meta.url), svg)
