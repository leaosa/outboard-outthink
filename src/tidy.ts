/**
 * "Organizar sozinho": encaixa tudo em colunas, como os pins do Pinterest. Só contas, sem tela.
 *
 * O que ocupa mais de uma coluna vem primeiro, e o resto preenche sempre a coluna mais curta. A ordem é a de
 * leitura (de cima para baixo, da esquerda para a direita), então soltar um item em outro lugar muda a posição
 * dele na fila, e organizar de novo sem mudar nada não mexe em nada.
 */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const GAP = 20;
/** Uma coluna do quadro: a largura de um cartão mais o espaço. */
export const UNIT = 280 + GAP;

/** Quantas colunas cabem na largura; cartões são ajustados para a mais próxima (ver `cardWidth`). */
const span = (w: number) => Math.max(1, Math.ceil((w + GAP) / UNIT - 0.01));

/** Largura de um cartão em colunas inteiras, perto do tamanho que ele já tem. */
export const cardWidth = (w: number) => Math.max(1, Math.round((w + GAP) / UNIT)) * UNIT - GAP;

/** Novo canto superior esquerdo de cada caixa, na mesma ordem da entrada. */
export function tidy(input: Box[]): { x: number; y: number }[] {
  // Números inteiros: restos de conta não podem trocar a ordem de dois itens na mesma linha.
  const boxes = input.map((b, i) => ({ i, x: Math.round(b.x), y: Math.round(b.y), h: Math.ceil(b.h - 0.01), u: span(b.w) }));
  boxes.sort((a, b) => a.y - b.y || a.x - b.x || a.i - b.i);
  const out: { x: number; y: number }[] = Array(input.length);

  // Quantas colunas: um quadro mais largo que alto.
  const area = boxes.reduce((s, b) => s + b.u * UNIT * (b.h + GAP), 0);
  const widest = Math.max(1, ...boxes.map((b) => b.u));
  const cols = Math.max(4, widest, Math.round(Math.sqrt(area * 1.6) / UNIT));
  const bottoms = Array(cols).fill(0) as number[];

  // Os largos nunca ficam antes, na leitura, de um que já foi colocado.
  let last = { x: -1, y: 0 };
  for (const b of boxes.filter((o) => o.u > 1)) {
    let best = { c: 0, y: Infinity };
    for (let c = 0; c + b.u <= cols; c++) {
      const low = Math.max(last.y, ...bottoms.slice(c, c + b.u));
      const y = low === last.y && c * UNIT <= last.x ? low + 1 : low;
      if (y < best.y) best = { c, y };
    }
    out[b.i] = last = { x: best.c * UNIT, y: best.y };
    bottoms.fill(best.y + b.h + GAP, best.c, best.c + b.u);
  }
  for (const b of boxes.filter((o) => o.u === 1)) {
    const c = bottoms.indexOf(Math.min(...bottoms));
    out[b.i] = { x: c * UNIT, y: bottoms[c] };
    bottoms[c] += b.h + GAP;
  }
  return out;
}

/** Em que item (índice) um traço foi feito, ou -1. A folga pega o sublinhado logo abaixo de um texto. */
export function under(stroke: Box, items: Box[]) {
  const x = stroke.x + stroke.w / 2, y = stroke.y + stroke.h / 2, m = GAP / 2 - 1;
  return items.findIndex((b) => x >= b.x - m && x <= b.x + b.w + m && y >= b.y - m && y <= b.y + b.h + m);
}

export function union(list: Box[]): Box {
  const x = Math.min(...list.map((b) => b.x)), y = Math.min(...list.map((b) => b.y));
  return { x, y, w: Math.max(...list.map((b) => b.x + b.w)) - x, h: Math.max(...list.map((b) => b.y + b.h)) - y };
}

/** Junta traços próximos num desenho só (letras de uma palavra, partes de uma figura). Devolve índices. */
export function clusters(boxes: Box[]): number[][] {
  const near = GAP - 4; // menos que o espaço entre itens: desenhos já organizados não grudam
  let groups = boxes.map((box, i) => ({ box, ids: [i] }));
  for (let merged = true; merged; ) {
    merged = false;
    const next: typeof groups = [];
    for (const g of groups) {
      const hit = next.find(({ box: a }) =>
        a.x - near < g.box.x + g.box.w && g.box.x - near < a.x + a.w && a.y - near < g.box.y + g.box.h && g.box.y - near < a.y + a.h);
      if (!hit) { next.push(g); continue; }
      hit.box = union([hit.box, g.box]);
      hit.ids.push(...g.ids);
      merged = true;
    }
    groups = next;
  }
  return groups.map((g) => g.ids);
}
