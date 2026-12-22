import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, externalize, internalize, pack, unpack, type BoardDoc, type Media } from "../src/format";

// PNG 1x1 vermelho (sintético).
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

const doc = (items: BoardDoc["items"], extra: Partial<BoardDoc> = {}): BoardDoc => ({
  format: "outboard-outthink", formatVersion: FORMAT_VERSION, items, ...extra,
});

async function roundTrip(d: BoardDoc) {
  const media: Media = new Map();
  const bytes = pack(await externalize(d, media), media);
  const out = unpack(bytes);
  return { ...out, doc: internalize(out.doc, out.media), bytes };
}

describe("formato .board", () => {
  it("salva e abre de novo igual", async () => {
    const d = doc([
      { type: "text", x: 10, y: 20, markdown: "**oi**", fontSize: 24, color: "#1e1e1e", font: "hand" },
      { type: "text", x: 10, y: 90, markdown: "com quebra", fontSize: 24, color: "#1e1e1e", font: "hand", wrapWidth: 320 },
      { type: "card", x: 0, y: 0, content: { text: "foto", urls: [], images: [{ src: PNG }] } },
    ], { view: { x: 1, y: 2, scale: 1.5 } });
    const { doc: back, newer } = await roundTrip(d);
    expect(newer).toBe(false);
    expect(back).toEqual(d);
  });

  it("guarda imagens iguais uma vez só, fora do JSON", async () => {
    const card = { type: "card", content: { text: "", urls: [], images: [{ src: PNG }, { src: PNG }] } };
    const media: Media = new Map();
    const ext = await externalize(doc([card, card]), media);
    expect(media.size).toBe(1);
    expect(JSON.stringify(ext)).not.toContain("data:");
  });

  it("mantém campos e itens que esta versão não conhece", async () => {
    const d = doc(
      [
        { type: "text", x: 0, y: 0, markdown: "a", fontSize: 20, color: "#000", font: "hand", futuro: { a: 1 } },
        { type: "sticker-3d", modelo: PNG, cor: "azul" },
      ],
      { formatVersion: FORMAT_VERSION + 5, camadas: ["x"] },
    );
    const { doc: back, newer, media } = await roundTrip(d);
    expect(newer).toBe(true);
    expect(back).toEqual(d); // nada some, nem a imagem do item desconhecido
    expect(back.formatVersion).toBe(FORMAT_VERSION + 5); // nunca rebaixa
    expect(media.size).toBe(1);
  });

  it("recusa arquivo que não é quadro", () => {
    expect(() => unpack(new Uint8Array([1, 2, 3]))).toThrow(/não é um quadro/);
  });

  // Arquivos de versões anteriores ficam em tests/fixtures e têm que abrir para sempre.
  it.each(["v1.board"])("abre %s (versão anterior)", (name) => {
    const { doc: d } = unpack(new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url))));
    expect(d.formatVersion).toBe(FORMAT_VERSION);
    expect(d.items.map((i) => i.type)).toEqual(["stroke", "text", "card"]);
  });
});
