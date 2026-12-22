import { describe, expect, it } from "vitest";
import { cardWidth, clusters, tidy, under, type Box } from "../src/tidy";

/** Quadro bagunçado, sempre o mesmo para a mesma semente. */
function mess(seed: number, count = 45): Box[] {
  let s = seed;
  const rnd = (n: number) => (s = (s * 48271) % 2147483647) % n;
  return Array.from({ length: count }, (_, i) => ({
    x: rnd(5000) - 2500, y: rnd(3000) - 1500, w: i % 6 ? 40 + rnd(240) : 300 + rnd(900), h: 20 + rnd(500) + 0.37,
  }));
}
const place = (boxes: Box[]) => tidy(boxes).map((p, i) => ({ ...boxes[i], ...p }));
const apart = (list: Box[]) =>
  list.every((a, i) => list.slice(i + 1).every((b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y));

describe("organizar sozinho", () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])("bagunça %i: nada se sobrepõe, e repetir não muda nada", (seed) => {
    const once = place(mess(seed));
    expect(apart(once)).toBe(true);
    expect(place(once)).toEqual(once);
  });

  it("segue a ordem de leitura", () => {
    const b = (x: number, y: number) => ({ x, y, w: 280, h: 100 });
    expect(tidy([b(500, 10), b(0, 10), b(0, 900)])).toEqual([{ x: 300, y: 0 }, { x: 0, y: 0 }, { x: 600, y: 0 }]);
    expect(tidy([])).toEqual([]);
  });

  it("cartões ficam em colunas inteiras, perto do tamanho que tinham", () => {
    expect([90, 280, 400, 520, 900].map(cardWidth)).toEqual([280, 280, 280, 580, 880]);
  });

  it("traço em cima (ou logo abaixo) de um item é dele; traços vizinhos formam um desenho", () => {
    const item = { x: 0, y: 0, w: 100, h: 40 };
    expect(under({ x: 0, y: 44, w: 90, h: 4 }, [item])).toBe(0);
    expect(under({ x: 0, y: 80, w: 90, h: 4 }, [item])).toBe(-1);
    const s = (x: number) => ({ x, y: 0, w: 10, h: 10 });
    expect(clusters([s(0), s(40), s(20), s(200)]).map((g) => g.sort())).toEqual([[0, 1, 2], [3]]);
  });
});
