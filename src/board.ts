import Konva from "konva";
import { getStroke } from "perfect-freehand";
import type { DropContent } from "./drop";

const CARD_WIDTH = 280;
const PADDING = 12;
const MIN_SCALE = 0.1;
const MAX_SCALE = 8;
const GRID = 20;
const SNAP_DISTANCE = 6; // em pixels de tela

export type Tool = "select" | "text" | "draw";
export type BrushType = "caneta" | "marcador" | "marca-texto";

export interface Settings {
  tool: Tool;
  brush: BrushType;
  size: number;
  color: string;
  snap: boolean;
  linkPreview: boolean;
}

/** Como cada pincel desenha (perfect-freehand + aparência no Konva). */
const BRUSHES: Record<BrushType, { thinning: number; scale: number; opacity: number; flat: boolean }> = {
  caneta: { thinning: 0.6, scale: 1, opacity: 1, flat: false }, // traço que afina com a velocidade
  marcador: { thinning: 0, scale: 1, opacity: 1, flat: false }, // espessura constante
  "marca-texto": { thinning: 0, scale: 3, opacity: 0.35, flat: true }, // largo e translúcido
};

/** Quadro infinito com zoom e pan. Cartões, textos e traços são itens móveis. */
export class Board {
  readonly stage: Konva.Stage;
  readonly settings: Settings = { tool: "select", brush: "caneta", size: 6, color: "#1e1e1e", snap: false, linkPreview: true };
  onChange: () => void = () => {};

  private layer: Konva.Layer;
  private guides: Konva.Layer;
  private transformer: Konva.Transformer;
  private selected: Konva.Node | null = null;
  private drawing: { node: Konva.Path; points: number[][] } | null = null;
  private spaceDown = false;
  private undoStack: Step[] = [];
  private redoStack: Step[] = [];

  constructor(container: HTMLDivElement) {
    this.stage = new Konva.Stage({ container, width: window.innerWidth, height: window.innerHeight, draggable: true });
    this.layer = new Konva.Layer();
    this.guides = new Konva.Layer({ listening: false });
    this.stage.add(this.layer, this.guides);
    this.transformer = new Konva.Transformer({
      rotateEnabled: true,
      keepRatio: true,
      enabledAnchors: ["top-left", "top-right", "bottom-left", "bottom-right"],
      borderStroke: "#6965db",
      anchorStroke: "#6965db",
    });
    this.layer.add(this.transformer);
    let before: Pose | null = null;
    this.transformer.on("transformstart", () => {
      const n = this.transformer.nodes()[0];
      if (n) before = pose(n);
    });
    this.transformer.on("transformend", () => {
      const n = this.transformer.nodes()[0];
      if (n && before) this.recordPose(n, before);
      before = null;
    });

    window.addEventListener("resize", () => {
      this.stage.size({ width: window.innerWidth, height: window.innerHeight });
    });

    // Barra de espaço segurada: arrastar move o quadro com qualquer ferramenta.
    window.addEventListener("keydown", (e) => {
      if (e.code === "Space" && !isTyping(e.target)) {
        this.spaceDown = true;
        this.updateDraggable();
      }
    });
    window.addEventListener("keyup", (e) => {
      if (e.code === "Space") {
        this.spaceDown = false;
        this.updateDraggable();
      }
    });

    this.stage.on("wheel", (e) => {
      e.evt.preventDefault();
      const pointer = this.stage.getPointerPosition();
      if (!pointer) return;
      const old = this.stage.scaleX();
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, old * Math.exp(-e.evt.deltaY * 0.0015)));
      const anchor = { x: (pointer.x - this.stage.x()) / old, y: (pointer.y - this.stage.y()) / old };
      this.stage.scale({ x: scale, y: scale });
      this.stage.position({ x: pointer.x - anchor.x * scale, y: pointer.y - anchor.y * scale });
    });

    this.stage.on("pointerdown", (e) => {
      if (e.evt.button !== 0 || this.spaceDown) return;
      const { tool } = this.settings;
      if (tool === "draw") return this.startStroke();
      if (tool === "text" && !(e.target instanceof Konva.Text)) {
        e.evt.preventDefault(); // não deixa o canvas roubar o foco do campo de texto
        const p = this.stage.getRelativePointerPosition();
        if (p) this.editText(null, p);
        return;
      }
      // Alças de redimensionar/girar pertencem ao transformer: não mexem na seleção.
      if (e.target.findAncestor("Transformer") || e.target instanceof Konva.Transformer) return;
      this.select(tool === "select" ? itemOf(e.target) : null);
    });
    this.stage.on("pointermove", () => this.extendStroke());
    this.stage.on("pointerup pointerleave", () => this.endStroke());

    this.stage.on("dblclick dbltap", (e) => {
      const item = itemOf(e.target);
      if (item instanceof Konva.Text) this.editText(item);
    });

    this.updateDraggable();
  }

  // ---------- ferramentas ----------

  setTool(tool: Tool) {
    this.settings.tool = tool;
    if (tool !== "select") this.select(null);
    this.updateDraggable();
    this.stage.container().style.cursor = tool === "draw" ? "crosshair" : tool === "text" ? "text" : "default";
    this.onChange();
  }

  update(patch: Partial<Settings>) {
    Object.assign(this.settings, patch);
    this.onChange();
  }

  private updateDraggable() {
    const select = this.settings.tool === "select";
    this.stage.draggable(select || this.spaceDown);
    this.items().forEach((n) => n.draggable(select && !this.spaceDown));
  }

  private items() {
    return this.layer.getChildren((n) => n.hasName("item"));
  }

  /** Registra um nó como item do quadro: selecionável, móvel e com snapping. */
  private addItem(item: Konva.Group | Konva.Shape) {
    const node = item as Konva.Node;
    node.addName("item");
    node.draggable(this.settings.tool === "select");
    let before: Pose | null = null;
    let z = 0;
    node.on("dragstart", () => {
      before = pose(node);
      z = node.zIndex();
      node.moveToTop();
      this.transformer.moveToTop();
    });
    node.on("dragmove", () => this.snap(node));
    node.on("dragend", () => {
      this.guides.destroyChildren();
      if (!before) return;
      const from = before, after = pose(node), zAfter = node.zIndex();
      this.record({
        undo: () => { node.setAttrs(from); node.zIndex(z); },
        redo: () => { node.setAttrs(after); node.zIndex(zAfter); },
      });
      before = null;
    });
    this.layer.add(item);
    this.record({
      undo: () => { node.remove(); if (this.selected === node) this.select(null); },
      redo: () => this.layer.add(item),
    });
  }

  // ---------- desfazer / refazer ----------

  private record(step: Step) {
    this.undoStack.push(step);
    if (this.undoStack.length > 300) this.undoStack.shift();
    this.redoStack = [];
  }

  private recordPose(node: Konva.Node, from: Pose) {
    const after = pose(node);
    this.record({ undo: () => node.setAttrs(from), redo: () => node.setAttrs(after) });
  }

  undo() {
    const step = this.undoStack.pop();
    if (!step) return;
    step.undo();
    this.redoStack.push(step);
    this.afterHistory();
  }

  redo() {
    const step = this.redoStack.pop();
    if (!step) return;
    step.redo();
    this.undoStack.push(step);
    this.afterHistory();
  }

  private afterHistory() {
    if (this.selected && !this.selected.getLayer()) this.select(null);
    this.transformer.forceUpdate();
    this.transformer.moveToTop();
    this.layer.batchDraw();
  }

  // ---------- desenho livre ----------

  private startStroke() {
    const p = this.stage.getRelativePointerPosition();
    if (!p) return;
    const b = BRUSHES[this.settings.brush];
    const node = new Konva.Path({
      fill: this.settings.color,
      opacity: b.opacity,
      globalCompositeOperation: this.settings.brush === "marca-texto" ? "multiply" : "source-over",
      listening: false,
    });
    node.setAttr("brush", { ...this.settings });
    this.layer.add(node);
    this.drawing = { node, points: [[p.x, p.y, 0.5]] };
  }

  private extendStroke() {
    if (!this.drawing) return;
    const p = this.stage.getRelativePointerPosition();
    if (!p) return;
    this.drawing.points.push([p.x, p.y, 0.5]);
    this.drawing.node.data(this.strokePath(this.drawing.points, this.drawing.node.getAttr("brush") as Settings));
  }

  private endStroke() {
    if (!this.drawing) return;
    const { node, points } = this.drawing;
    this.drawing = null;
    node.data(this.strokePath(points, node.getAttr("brush") as Settings, true));
    node.listening(true);
    node.remove();
    this.addItem(node);
  }

  private strokePath(points: number[][], s: Settings, last = false) {
    const b = BRUSHES[s.brush];
    const outline = getStroke(points, {
      size: s.size * b.scale,
      thinning: b.thinning,
      smoothing: 0.5,
      streamline: 0.5,
      simulatePressure: b.thinning > 0,
      start: { cap: !b.flat },
      end: { cap: !b.flat },
      last,
    });
    if (outline.length < 2) return "";
    const [first, ...rest] = outline;
    return `M${first[0]},${first[1]} ` + rest.map(([x, y]) => `L${x},${y}`).join(" ") + " Z";
  }

  // ---------- texto ----------

  /** Abre um campo de texto no quadro. Sem nó, cria um texto novo em `at`. */
  editText(node: Konva.Text | null, at?: { x: number; y: number }) {
    const scale = this.stage.scaleX();
    const text =
      node ??
      new Konva.Text({
        x: at!.x, y: at!.y, text: "", fontSize: Math.max(14, this.settings.size * 3),
        fill: this.settings.color, lineHeight: 1.3, fontFamily: "system-ui, sans-serif",
      });
    if (!node) this.layer.add(text); // precisa estar no quadro para calcular a posição
    const pos = text.getAbsolutePosition();
    const rect = this.stage.container().getBoundingClientRect();
    const area = document.createElement("textarea");
    area.className = "text-editor";
    area.value = text.text();
    Object.assign(area.style, {
      left: `${rect.left + pos.x}px`,
      top: `${rect.top + pos.y}px`,
      fontSize: `${text.fontSize() * scale}px`,
      lineHeight: String(text.lineHeight()),
      color: String(text.fill()),
      transform: `rotate(${text.getAbsoluteRotation()}deg)`,
    });
    text.hide();
    document.body.append(area);
    const fit = () => {
      area.style.height = "auto";
      area.style.height = `${area.scrollHeight}px`;
      area.style.width = "auto";
      area.style.width = `${Math.max(40, area.scrollWidth + 4)}px`;
    };
    fit();
    area.addEventListener("input", fit);
    area.focus();

    let done = false;
    const commit = () => {
      if (done) return;
      done = true;
      const value = area.value.replace(/\s+$/, "");
      area.remove();
      const previous = text.text();
      if (!value) {
        text.text(previous);
        text.show();
        if (node) this.removeWithUndo(node);
        else text.destroy();
        this.select(null);
        return;
      }
      text.text(value);
      text.show();
      if (!node) {
        text.remove();
        this.addItem(text);
      } else if (previous !== value) {
        this.record({ undo: () => text.text(previous), redo: () => text.text(value) });
      }
      this.layer.batchDraw();
    };
    area.addEventListener("blur", commit);
    area.addEventListener("keydown", (e) => {
      if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        area.blur();
      }
    });
  }

  // ---------- snapping ----------

  /** Encaixa o item nas bordas e centros de outros itens; sem alvo perto, na grade. */
  private snap(node: Konva.Node) {
    this.guides.destroyChildren();
    if (!this.settings.snap) return;
    const scale = this.stage.scaleX();
    const tolerance = SNAP_DISTANCE / scale;
    const box = node.getClientRect({ relativeTo: this.layer });
    const edges = (b: typeof box) => ({
      x: [b.x, b.x + b.width / 2, b.x + b.width],
      y: [b.y, b.y + b.height / 2, b.y + b.height],
    });
    const mine = edges(box);

    let bestX: { d: number; at: number } | null = null;
    let bestY: { d: number; at: number } | null = null;
    for (const other of this.items()) {
      if (other === node) continue;
      const theirs = edges(other.getClientRect({ relativeTo: this.layer }));
      for (const a of mine.x)
        for (const b of theirs.x) {
          const d = b - a;
          if (Math.abs(d) <= tolerance && (!bestX || Math.abs(d) < Math.abs(bestX.d))) bestX = { d, at: b };
        }
      for (const a of mine.y)
        for (const b of theirs.y) {
          const d = b - a;
          if (Math.abs(d) <= tolerance && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d, at: b };
        }
    }

    const dx = bestX ? bestX.d : Math.round(box.x / GRID) * GRID - box.x;
    const dy = bestY ? bestY.d : Math.round(box.y / GRID) * GRID - box.y;
    node.position({ x: node.x() + dx, y: node.y() + dy });

    const view = this.visibleArea();
    const guide = (points: number[]) =>
      this.guides.add(new Konva.Line({ points, stroke: "#e03e8c", strokeWidth: 1 / scale, dash: [4 / scale, 4 / scale] }));
    if (bestX) guide([bestX.at, view.y, bestX.at, view.y + view.height]);
    if (bestY) guide([view.x, bestY.at, view.x + view.width, bestY.at]);
  }

  private visibleArea() {
    const s = this.stage.scaleX();
    return { x: -this.stage.x() / s, y: -this.stage.y() / s, width: this.stage.width() / s, height: this.stage.height() / s };
  }

  // ---------- cartões (arrastar e colar) ----------

  /** Converte coordenadas da tela para coordenadas do quadro. */
  toBoard(clientX: number, clientY: number) {
    const rect = this.stage.container().getBoundingClientRect();
    const t = this.stage.getAbsoluteTransform().copy().invert();
    return t.point({ x: clientX - rect.left, y: clientY - rect.top });
  }

  /** Cria um cartão único com imagens, texto e links juntos. */
  async addCard(at: { x: number; y: number }, content: DropContent): Promise<Konva.Group | null> {
    const group = new Konva.Group({ x: at.x, y: at.y });
    if (!(await this.fillCard(group, content))) return null; // nada utilizável
    this.addItem(group);
    if (this.settings.tool === "select") this.select(group);
    return group;
  }

  /** Troca o conteúdo de um cartão que já está no quadro (ex.: chegou a prévia). */
  async updateCard(group: Konva.Group, content: DropContent) {
    if (!group.getLayer()) return; // apagado enquanto a prévia carregava
    await this.fillCard(group, content);
    this.transformer.forceUpdate();
  }

  private async fillCard(group: Konva.Group, content: DropContent) {
    const inner = CARD_WIDTH - PADDING * 2;
    const parts: Konva.Shape[] = [];
    let y = PADDING;
    const add = (shape: Konva.Shape, gap: number) => {
      parts.push(shape);
      y += shape.height() + gap;
    };
    const image = (el: HTMLImageElement, maxH = Infinity) => {
      const h = Math.min(maxH, (el.naturalHeight / el.naturalWidth) * inner);
      // Recorta pelo centro quando a imagem é mais alta que o limite.
      const cropH = (h / inner) * el.naturalWidth;
      return new Konva.Image({
        image: el, x: PADDING, y, width: inner, height: h, cornerRadius: 8,
        crop: { x: 0, y: (el.naturalHeight - cropH) / 2, width: el.naturalWidth, height: cropH },
      });
    };

    for (const img of content.images) {
      const el = await loadImage(img.src);
      if (el) add(image(el), 8);
    }

    if (content.text) {
      add(new Konva.Text({ x: PADDING, y, width: inner, text: content.text, fontSize: 15, lineHeight: 1.35, fill: "#1e1e1e" }), 8);
    }

    const previewed = new Set((content.previews ?? []).map((p) => p.url));
    for (const p of content.previews ?? []) {
      const el = p.image ? await loadImage(p.image) : null;
      if (el) add(image(el, 160), 6);
      add(new Konva.Text({ x: PADDING, y, width: inner, text: p.title, fontSize: 14, fontStyle: "bold", lineHeight: 1.3, fill: "#1e1e1e", height: undefined, wrap: "word", ellipsis: true }), 4);
      if (p.description) {
        add(new Konva.Text({ x: PADDING, y, width: inner, height: 13 * 1.35 * 3, text: p.description, fontSize: 13, lineHeight: 1.35, fill: "#6b6b6b", ellipsis: true }), 4);
      }
      add(new Konva.Text({ x: PADDING, y, width: inner, text: p.site, fontSize: 12, fill: "#6965db", url: p.url } as Konva.TextConfig), 10);
    }

    for (const url of content.urls) {
      if (previewed.has(url)) continue;
      add(new Konva.Text({ x: PADDING, y, width: inner, text: url, fontSize: 13, fill: "#6965db", textDecoration: "underline" }), 6);
    }

    if (parts.length === 0) return false;

    const bg = new Konva.Rect({
      width: CARD_WIDTH, height: y + PADDING - 8, fill: "#fff", cornerRadius: 12,
      shadowColor: "black", shadowOpacity: 0.12, shadowBlur: 8, shadowOffsetY: 2,
    });
    group.destroyChildren();
    group.add(bg, ...parts);
    group.setAttr("content", content);
    return true;
  }

  // ---------- seleção, copiar, apagar, ordem ----------

  select(node: Konva.Node | null) {
    this.selected = node;
    this.transformer.nodes(node ? [node] : []);
    this.transformer.moveToTop();
  }

  hasSelection() {
    return this.selected !== null;
  }

  /** Seleciona o item sob um ponto da tela (usado pelo menu de contexto). */
  selectAt(clientX: number, clientY: number) {
    const rect = this.stage.container().getBoundingClientRect();
    const hit = this.stage.getIntersection({ x: clientX - rect.left, y: clientY - rect.top });
    this.select(hit ? itemOf(hit) : null);
    return this.selected;
  }

  /** Conteúdo do item selecionado para a área de transferência. */
  selectedForClipboard(): { text: string; html: string; png: Promise<Blob | null> } | null {
    const node = this.selected;
    if (!node) return null;
    const content: DropContent =
      (node.getAttr("content") as DropContent | undefined) ??
      (node instanceof Konva.Text ? { text: node.text(), urls: [], images: [] } : { text: "", urls: [], images: [] });

    // Imagens do cartão; para traços, o próprio desenho vira imagem.
    const imgs: Konva.Node[] =
      node instanceof Konva.Group ? (node.find("Image") as Konva.Node[]) : node instanceof Konva.Path ? [node] : [];
    const ratio = (n: Konva.Node) => 1 / (n.getAbsoluteScale().x || 1);
    const dataUrls = imgs.map((i) => i.toDataURL({ pixelRatio: ratio(i) }));

    const text = [content.text, ...content.urls].filter(Boolean).join("\n\n");
    const html = [
      ...dataUrls.map((u) => `<img src="${u}">`),
      content.text ? `<p>${esc(content.text).replace(/\n/g, "<br>")}</p>` : "",
      ...content.urls.map((u) => `<p><a href="${esc(u)}">${esc(u)}</a></p>`),
    ].join("");
    const png = imgs.length
      ? new Promise<Blob | null>((resolve) =>
          (imgs[0].toCanvas({ pixelRatio: ratio(imgs[0]) }) as HTMLCanvasElement).toBlob((b) => resolve(b), "image/png"),
        )
      : Promise.resolve(null);
    return { text, html, png };
  }

  deleteSelected() {
    if (!this.selected) return;
    this.removeWithUndo(this.selected);
    this.select(null);
  }

  /** Tira o item do quadro sem destruir, para o Ctrl+Z poder trazer de volta. */
  private removeWithUndo(node: Konva.Node) {
    const z = node.zIndex();
    node.remove();
    this.record({
      undo: () => { this.layer.add(node as Konva.Shape); node.zIndex(z); },
      redo: () => node.remove(),
    });
  }

  bringToFront() {
    this.reorder((n) => n.moveToTop());
  }

  sendToBack() {
    this.reorder((n) => n.moveToBottom());
  }

  private reorder(move: (n: Konva.Node) => void) {
    const n = this.selected;
    if (!n) return;
    const z = n.zIndex();
    move(n);
    this.transformer.moveToTop();
    const after = n.zIndex();
    this.record({ undo: () => n.zIndex(z), redo: () => n.zIndex(after) });
  }
}

interface Step {
  undo: () => void;
  redo: () => void;
}

type Pose = { x: number; y: number; scaleX: number; scaleY: number; rotation: number };
const pose = (n: Konva.Node): Pose => ({ x: n.x(), y: n.y(), scaleX: n.scaleX(), scaleY: n.scaleY(), rotation: n.rotation() });

function itemOf(node: Konva.Node): Konva.Node | null {
  let n: Konva.Node | null = node;
  while (n && !n.hasName("item")) n = n.getParent();
  return n;
}

export function isTyping(target: EventTarget | null) {
  return target instanceof Element && !!target.closest("input, textarea, [contenteditable]");
}

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
