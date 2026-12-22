/** Ícones simples em SVG (traço de 1.8px, cor do texto), desenhados para o app. */
const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  "chevron-down": svg('<path d="M6 9l6 6 6-6"/>'),
  zoom: svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4M8.5 11h5M11 8.5v5"/>'),
  "zoom-out": svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4M8.5 11h5"/>'),
  grid: svg('<path d="M4 4h16v16H4zM4 10h16M4 15h16M10 4v16M15 4v16" stroke-width="1.4"/>'),
  dots: svg('<circle cx="6" cy="6" r="1.3"/><circle cx="12" cy="6" r="1.3"/><circle cx="18" cy="6" r="1.3"/><circle cx="6" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18" cy="12" r="1.3"/><circle cx="6" cy="18" r="1.3"/><circle cx="12" cy="18" r="1.3"/><circle cx="18" cy="18" r="1.3"/>'),
  "grid-off": svg('<path d="M4 4h16v16H4z" stroke-dasharray="2 3"/>'),
  new: svg('<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4M12 11v6M9 14h6"/>'),
  open: svg('<path d="M3 7V5h6l2 2h8v3"/><path d="M3 7v12h15l3-9H7l-4 9"/>'),
  save: svg('<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>'),
  "save-as": svg('<path d="M5 3h11l3 3v5"/><path d="M8 3v5h7V3M11 21H5V3"/><path d="M14 21l1-3 5-5 2 2-5 5z"/>'),
  select: svg('<path d="M5 3l14 7-6.5 2L10 19z"/>'),
  text: svg('<path d="M5 7V5h14v2M12 5v14M9 19h6"/>'),
  draw: svg('<path d="M4 20l4-1L19 8l-3-3L5 16z"/><path d="M14 7l3 3"/>'),
  caneta: svg('<path d="M12 3l5 7-5 11-5-11z"/><path d="M12 10v4"/>'),
  marcador: svg('<path d="M14 5l5 5-7 7H7v-5z"/><path d="M7 17l-3 3"/>'),
  "marca-texto": svg('<path d="M9 14l8-8 3 3-8 8"/><path d="M9 14l-1 4 4-1"/><path d="M3 21h9" stroke-width="3" opacity=".45"/>'),
  wrap: svg('<path d="M4 6h16M4 12h13a3 3 0 010 6h-4"/><path d="M15 15.5L12.5 18l2.5 2.5M4 18h4"/>'),
  hand: svg('<path d="M4 17c2-6 4-9 5-9s-1 7 1 7 3-6 5-6-1 5 1 5 2-2 4-3"/>'),
  normal: svg('<path d="M5 19l5-14 5 14M7 14h6"/><path d="M17 19v-6m0 2a2 2 0 102 2"/>'),
  code: svg('<path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/>'),
  size: svg('<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8" opacity=".5"/>'),
  color: svg('<path d="M12 3a9 9 0 100 18c1.5 0 2-1 2-2s-1-2 0-3 2 0 3 0a4 4 0 004-4c0-5-4-9-9-9z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>'),
  undo: svg('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>'),
  redo: svg('<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 000 12h3"/>'),
  tidy: svg('<rect x="3.5" y="3.5" width="7" height="10" rx="1.5"/><rect x="3.5" y="16.5" width="7" height="4" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="5" rx="1.5"/><rect x="13.5" y="11.5" width="7" height="9" rx="1.5"/>'),
  snap: svg('<path d="M6 3h4v8a2 2 0 004 0V3h4v8a6 6 0 01-12 0z"/><path d="M6 7h4M14 7h4"/>'),
  link: svg('<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>'),
  titlebar: svg('<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18"/><circle cx="6.5" cy="6.5" r=".6"/><circle cx="9" cy="6.5" r=".6"/>'),
  inspector: svg('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.3-4.3"/>'),
  keyboard: svg('<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14h8"/>'),
  update: svg('<path d="M20 12a8 8 0 11-2.3-5.7"/><path d="M20 4v5h-5"/>'),
  copy: svg('<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2"/>'),
  front: svg('<rect x="8" y="8" width="12" height="12" rx="2" fill="currentColor" opacity=".25"/><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 012-2h10"/>'),
  back: svg('<rect x="4" y="4" width="12" height="12" rx="2" fill="currentColor" opacity=".25"/><path d="M8 20h10a2 2 0 002-2V8"/><rect x="4" y="4" width="12" height="12" rx="2"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3"/>'),
  collapse: svg('<path d="M15 6l-6 6 6 6"/>'),
  expand: svg('<path d="M9 6l6 6-6 6"/>'),
} as const;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName): HTMLSpanElement {
  const el = document.createElement("span");
  el.className = "icon";
  el.innerHTML = ICONS[name]; // SVG fixo do próprio app, nunca conteúdo externo
  return el;
}
