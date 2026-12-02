// Inline SVG icons. Every string here is fixed markup, never player text, so
// assigning it with innerHTML is safe.
const svg = (body: string): string =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${body}</svg>`

const stroke = 'fill="none" stroke="currentColor" stroke-width="2"'

export const icons = {
  /** Data Node: gold diamond with cyan edges. */
  node: svg(
    '<path d="M12 2l8 10-8 10-8-10z" fill="#fbbf24" stroke="#38bdf8" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 2l3.2 10L12 22l-3.2-10z" fill="#fde68a"/>',
  ),
  /** Exit portal: emerald gate, pulsed by CSS. */
  gate: svg(
    '<path d="M4 22V11a8 8 0 0 1 16 0v11" fill="none" stroke="#34d399" stroke-width="2.6" stroke-linecap="round"/><path d="M8.5 22v-9a3.5 3.5 0 0 1 7 0v9z" fill="#34d399" opacity=".45"/>',
  ),
  hazard: svg(
    '<path d="M12 2c.8 4.3 5.5 6.2 5.5 11.2a5.5 5.5 0 0 1-11 0c0-2.2 1-3.6 2.2-4.6.1 2 1 3 2.2 3.2C10.200 8.600 10.600 5.200 12 2z" fill="#f87171"/>',
  ),
  /** Scan target; takes its colour from the tile. */
  crosshair: svg(
    `<circle cx="12" cy="12" r="6.5" ${stroke}/><path d="M12 2v5M12 17v5M2 12h5M17 12h5" ${stroke} stroke-linecap="round"/>`,
  ),
  help: svg(
    `<circle cx="12" cy="12" r="9" ${stroke}/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.500 2.300c-.7.4-1 .9-1 1.700" ${stroke} stroke-linecap="round"/><circle cx="12" cy="17" r="1.200" fill="currentColor"/>`,
  ),
  shop: svg(
    `<path d="M5.500 8h13l1 12.500h-15z" ${stroke} stroke-linejoin="round"/><path d="M9 8a3 3 0 0 1 6 0" ${stroke} stroke-linecap="round"/>`,
  ),
  soundOn: svg(
    `<path d="M4 9.500h3.500L12 5.500v13L7.500 14.500H4z" fill="currentColor"/><path d="M15.500 9a4.500 4.500 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11" ${stroke} stroke-linecap="round"/>`,
  ),
  soundOff: svg(
    `<path d="M4 9.500h3.500L12 5.500v13L7.500 14.500H4z" fill="currentColor"/><path d="M16 9.500l5 5M21 9.500l-5 5" ${stroke} stroke-linecap="round"/>`,
  ),
  /** Cyber-scout explorer; the colour is the equipped avatar's. */
  scout: (color: string): string =>
    svg(
      `<path d="M12 2.500a5.500 5.500 0 0 0-5.500 5.500v2.500h11V8A5.500 5.500 0 0 0 12 2.500z" fill="${color}"/><rect x="7.500" y="8.500" width="9" height="3.500" rx="1.700" fill="#07152b"/><circle cx="10.200" cy="10.300" r="1" fill="#7cf7c4"/><circle cx="13.800" cy="10.300" r="1" fill="#7cf7c4"/><path d="M5.500 21.500V18a4 4 0 0 1 4-4h5a4 4 0 0 1 4 4v3.500z" fill="${color}" opacity=".9"/>`,
    ),
}
