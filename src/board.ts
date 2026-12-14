import Konva from "konva";
import type { DropContent } from "./drop";

const CARD_WIDTH = 280;
const PADDING = 12;
const MIN_SCALE = 0.1;
const MAX_SCALE = 8;

/** Quadro infinito com zoom e pan. Cada arrasto vira um cartão móvel. */
export class Board {
  readonly stage: Konva.Stage;
  private layer: Konva.Layer;
  private transformer: Konva.Transformer;
  private selected: Konva.Group | null = null;

  constructor(container: HTMLDivElement) {
    this.stage = new Konva.Stage({
      container,
      width: window.innerWidth,
      height: window.innerHeight,
      draggable: true, // arrastar o fundo move o quadro
    });
    this.layer = new Konva.Layer();
    this.stage.add(this.layer);
    this.transformer = new Konva.Transformer({
      rotateEnabled: true,
      keepRatio: true,
      enabledAnchors: ["top-left", "top-right", "bottom-left", "bottom-right"],
      borderStroke: "#6965db",
      anchorStroke: "#6965db",
    });
    this.layer.add(this.transformer);

    // Clicar no fundo tira a seleção.
    this.stage.on("pointerdown", (e) => {
      if (e.target === this.stage) this.select(null);
    });

    window.addEventListener("resize", () => {
      this.stage.size({ width: window.innerWidth, height: window.innerHeight });
    });

    this.stage.on("wheel", (e) => {
      e.evt.preventDefault();
      const pointer = this.stage.getPointerPosition();
      if (!pointer) return;
      const old = this.stage.scaleX();
      const factor = Math.exp(-e.evt.deltaY * 0.0015);
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, old * factor));
      const anchor = {
        x: (pointer.x - this.stage.x()) / old,
        y: (pointer.y - this.stage.y()) / old,
      };
      this.stage.scale({ x: scale, y: scale });
      this.stage.position({ x: pointer.x - anchor.x * scale, y: pointer.y - anchor.y * scale });
    });
  }

  /** Converte coordenadas da tela para coordenadas do quadro. */
  toBoard(clientX: number, clientY: number) {
    const rect = this.stage.container().getBoundingClientRect();
    const t = this.stage.getAbsoluteTransform().copy().invert();
    return t.point({ x: clientX - rect.left, y: clientY - rect.top });
  }

  /** Cria um cartão único com imagens, texto e links juntos. */
  async addCard(at: { x: number; y: number }, content: DropContent) {
    const group = new Konva.Group({ x: at.x, y: at.y, draggable: true });
    const inner = CARD_WIDTH - PADDING * 2;
    let y = PADDING;

    for (const img of content.images) {
      const el = await loadImage(img.src);
      if (!el) continue;
      const h = (el.naturalHeight / el.naturalWidth) * inner;
      group.add(new Konva.Image({ image: el, x: PADDING, y, width: inner, height: h, cornerRadius: 6 }));
      y += h + 8;
    }

    if (content.text) {
      const t = new Konva.Text({
        x: PADDING, y, width: inner, text: content.text,
        fontSize: 15, lineHeight: 1.35, fill: "#1e1e1e",
      });
      group.add(t);
      y += t.height() + 8;
    }

    for (const url of content.urls) {
      const t = new Konva.Text({
        x: PADDING, y, width: inner, text: url,
        fontSize: 13, fill: "#6965db", textDecoration: "underline",
      });
      group.add(t);
      y += t.height() + 6;
    }

    if (y === PADDING) return; // nada utilizável neste arrasto

    const bg = new Konva.Rect({
      width: CARD_WIDTH, height: y + PADDING - 8, fill: "#fff", cornerRadius: 10,
      shadowColor: "black", shadowOpacity: 0.12, shadowBlur: 8, shadowOffsetY: 2,
    });
    group.add(bg);
    bg.moveToBottom();

    group.setAttr("content", content);
    group.on("pointerdown", () => this.select(group));
    group.on("dragstart", () => {
      group.moveToTop();
      this.transformer.moveToTop();
    });
    this.layer.add(group);
    this.select(group);
  }

  select(group: Konva.Group | null) {
    this.selected = group;
    this.transformer.nodes(group ? [group] : []);
    this.transformer.moveToTop();
  }

  /** Conteúdo do cartão selecionado, com as imagens já em PNG para copiar. */
  selectedForClipboard(): { text: string; html: string; png: Promise<Blob | null> } | null {
    const g = this.selected;
    if (!g) return null;
    const content = g.getAttr("content") as DropContent;
    const imgs = g.find("Image") as Konva.Image[];
    const dataUrls = imgs.map((i) => i.toDataURL({ pixelRatio: 1 / (i.getAbsoluteScale().x || 1) }));

    const text = [content.text, ...content.urls].filter(Boolean).join("\n\n");
    const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const html = [
      ...dataUrls.map((u) => `<img src="${u}">`),
      content.text ? `<p>${esc(content.text).replace(/\n/g, "<br>")}</p>` : "",
      ...content.urls.map((u) => `<p><a href="${esc(u)}">${esc(u)}</a></p>`),
    ].join("");
    const png = imgs.length
      ? new Promise<Blob | null>((resolve) => {
          const c = imgs[0].toCanvas({ pixelRatio: 1 / (imgs[0].getAbsoluteScale().x || 1) });
          c.toBlob((b) => resolve(b), "image/png");
        })
      : Promise.resolve(null);
    return { text, html, png };
  }

  deleteSelected() {
    if (!this.selected) return;
    this.selected.destroy();
    this.select(null);
  }
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
