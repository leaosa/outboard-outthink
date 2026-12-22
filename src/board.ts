import Konva from "konva";
import { getStroke } from "perfect-freehand";
import type { DropContent } from "./drop";
import { animateImage, isVideo, loadVideo, mayAnimate } from "./gif";
import { setupVideoHover, videoEmbed } from "./video";
import { getPreview, localImage, openLink } from "./preview";
import { openCropper } from "./crop";
import { FONT_FAMILIES as FONT_CSS, renderMarkdown, type FontKind } from "./markdown";
import { cardWidth, clusters, tidy, under, union, type Box } from "./tidy";
import { FORMAT, FORMAT_VERSION, type BoardDoc, type BoardItem } from "./format";

const CARD_WIDTH = 280;
const PADDING = 12;
const MIN_SCALE = 0.1;
const MAX_SCALE = 8;
const SNAP_DISTANCE = 6; // em pixels de tela
/** Largura inicial e mínima da caixa com quebra automática, em múltiplos do tamanho da letra. */
const WRAP_DEFAULT = 20;
const WRAP_MIN = 4;
const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"];
const SIDES = ["middle-left", "middle-right"];

export type Tool = "select" | "text" | "draw";
export type BrushType = "caneta" | "marcador" | "marca-texto";
export type GridStyle = "off" | "dots" | "lines";
export const GRID_SIZES = [10, 20, 40, 80];
const GRID_KEY = "outboard.grid";

export interface Settings {
  tool: Tool;
  brush: BrushType;
  size: number;
  color: string;
  snap: boolean;
  linkPreview: boolean;
  font: FontKind;
  /** Textos novos já nascem com quebra automática. */
  wrap: boolean;
  /** Grade visível no fundo; o snapping usa o mesmo tamanho. */
  grid: GridStyle;
  gridSize: number;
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
  readonly settings: Settings = {
    tool: "select", brush: "caneta", size: 6, color: "#1e1e1e", snap: false, linkPreview: true, font: "hand", wrap: false,
    ...loadGrid(),
  };
  onChange: () => void = () => {};
  /** Qualquer mudança no conteúdo do quadro (para o "não salvo" e o save automático). */
  onEdit: () => void = () => {};

  private layer: Konva.Layer;
  private guides: Konva.Layer;
  private transformer: Konva.Transformer;
  private selected: Konva.Node | null = null;
  private drawing: { node: Konva.Path; points: number[][] } | null = null;
  private spaceDown = false;
  private editing = false;
  private undoStack: Step[] = [];
  private redoStack: Step[] = [];

  constructor(container: HTMLDivElement) {
    this.stage = new Konva.Stage({ container, width: window.innerWidth, height: window.innerHeight, draggable: true });
    this.layer = new Konva.Layer();
    this.guides = new Konva.Layer({ listening: false });
    this.stage.add(this.layer, this.guides);
    let side: SideDrag | null = null;
    this.transformer = new Konva.Transformer({
      rotateEnabled: true,
      keepRatio: true,
      enabledAnchors: CORNERS,
      // Alças laterais mudam a largura do texto (resizeText), sem esticar as letras.
      boundBoxFunc: (old, next) => (side ? old : next),
      borderStroke: "#6965db",
      anchorStroke: "#6965db",
    });
    this.layer.add(this.transformer);
    let before: Pose | null = null;
    this.transformer.on("transformstart", () => {
      const n = this.transformer.nodes()[0];
      if (!n) return;
      before = pose(n);
      const anchor = this.transformer.getActiveAnchor();
      const pointer = this.stage.getRelativePointerPosition();
      if (isTextItem(n) && pointer && SIDES.includes(anchor ?? "")) {
        const toLocal = n.getTransform().copy().invert();
        side = { left: anchor === "middle-left", from: before, width: n.getAttr("wrapWidth") as number, toLocal, startX: toLocal.point(pointer).x };
      }
    });
    this.transformer.on("transform", () => {
      const n = this.transformer.nodes()[0];
      const pointer = this.stage.getRelativePointerPosition();
      if (side && pointer && isTextItem(n)) this.resizeText(n, side, side.toLocal.point(pointer).x - side.startX);
    });
    this.transformer.on("transformend", () => {
      const n = this.transformer.nodes()[0];
      if (side && before && isTextItem(n)) this.recordResize(n, before, side.width);
      else if (n && before) this.recordPose(n, before);
      before = null;
      side = null;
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
      this.zoomTo(this.stage.scaleX() * Math.exp(-e.evt.deltaY * 0.0015), pointer);
    });

    this.stage.on("pointerdown", (e) => {
      this.finishMotion();
      // Clicar fora do texto em edição só termina a edição.
      if (this.closeEditor) {
        e.evt.preventDefault();
        this.closeEditor();
        return;
      }
      if (e.evt.button !== 0 || this.spaceDown) return;
      const { tool } = this.settings;
      if (tool === "draw") return this.startStroke();
      if (tool === "text") {
        e.evt.preventDefault(); // não deixa o canvas roubar o foco do campo de texto
        // Em cima de um item: arrastar move, clicar sem arrastar edita (evento click abaixo).
        if (itemOf(e.target)) return;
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

    this.stage.on("click tap", (e) => {
      const item = itemOf(e.target);
      if (this.settings.tool === "text" && isTextItem(item)) this.editText(item);
    });

    this.stage.on("dblclick dbltap", (e) => {
      const item = itemOf(e.target);
      if (isTextItem(item)) return this.editText(item);
      // Duplo clique numa imagem do cartão: recortar.
      const index = (e.target as Konva.Node).getAttr("imageIndex") as number | undefined;
      if (item instanceof Konva.Group && index !== undefined && this.settings.tool !== "draw") void this.cropImage(item, index);
    });

    this.updateDraggable();
    setupVideoHover(this.stage);
    this.stage.on("xChange yChange scaleXChange", () => this.drawGrid());

    // Links: Ctrl+clique abre no navegador. Passar o mouse mostra a mãozinha e a dica.
    const hrefOf = (node: Konva.Node | null) => {
      for (let n = node; n && n !== this.stage; n = n.getParent()) {
        const h = n.getAttr("href") as string | undefined;
        if (h) return h;
      }
      return "";
    };
    this.stage.on("click tap", (e) => {
      const href = hrefOf(e.target);
      if (href && (e.evt.ctrlKey || e.evt.metaKey)) void openLink(href).catch(() => {});
    });
    this.stage.on("mouseover", (e) => {
      const href = hrefOf(e.target);
      const el = this.stage.container();
      el.title = href ? `Ctrl+clique para abrir: ${href}` : "";
      el.style.cursor = href && this.settings.tool !== "draw" ? "pointer" : this.toolCursor();
    });
    this.drawGrid();
  }

  // ---------- zoom ----------

  /** Muda o zoom mantendo parado o ponto `at` da tela (padrão: centro da janela). */
  zoomTo(scale: number, at = { x: this.stage.width() / 2, y: this.stage.height() / 2 }) {
    const old = this.stage.scaleX();
    const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
    const anchor = { x: (at.x - this.stage.x()) / old, y: (at.y - this.stage.y()) / old };
    this.stage.scale({ x: s, y: s });
    this.stage.position({ x: at.x - anchor.x * s, y: at.y - anchor.y * s });
  }

  /** Passos de zoom do teclado: 10%, 25%, 50%, 75%, 100%, 125%, 150%, 200%… */
  zoomStep(dir: 1 | -1) {
    const steps = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8];
    const cur = this.stage.scaleX();
    const next = dir > 0 ? steps.find((v) => v > cur + 0.001) : [...steps].reverse().find((v) => v < cur - 0.001);
    this.zoomTo(next ?? cur);
  }

  get zoom() {
    return this.stage.scaleX();
  }

  // ---------- ferramentas ----------

  setTool(tool: Tool) {
    this.settings.tool = tool;
    if (tool !== "select") this.select(null);
    this.updateDraggable();
    this.stage.container().style.cursor = this.toolCursor();
    this.settle(); // o que foi desenhado se encaixa ao sair do desenho
    this.onChange();
  }

  private toolCursor() {
    const tool = this.settings.tool;
    return tool === "draw" ? "crosshair" : tool === "text" ? "text" : "default";
  }

  // ---------- links ----------

  /** Links do item selecionado: os do cartão e os do Markdown de um texto. */
  selectedLinks(): string[] {
    const n = this.selected;
    if (!n) return [];
    const content = n.getAttr("content") as DropContent | undefined;
    const fromText = (md: string) => [...md.matchAll(/\bhttps?:\/\/[^\s<>"')\]]+/gi)].map((m) => m[0]);
    const links = content ? [...content.urls, ...fromText(content.text)] : isTextItem(n) ? fromText(n.getAttr("markdown") as string) : [];
    return [...new Set(links)];
  }

  /** O item selecionado é um cartão com link (dá para buscar a prévia de novo). */
  canRefreshPreview() {
    const content = this.selected?.getAttr("content") as DropContent | undefined;
    return !!content && content.urls.length > 0;
  }

  refreshSelectedPreview() {
    const n = this.selected;
    if (n instanceof Konva.Group) return this.loadPreviews(n, true);
    return Promise.resolve(false);
  }

  update(patch: Partial<Settings>) {
    Object.assign(this.settings, patch);
    if ("grid" in patch || "gridSize" in patch) {
      localStorage.setItem(GRID_KEY, JSON.stringify({ grid: this.settings.grid, gridSize: this.settings.gridSize }));
      this.drawGrid();
    }
    this.onChange();
  }

  /** Grade como fundo do quadro (CSS), acompanhando zoom e pan. Não entra no arquivo nem na exportação. */
  private drawGrid() {
    const style = this.stage.container().style;
    const { grid, gridSize } = this.settings;
    let step = gridSize * this.stage.scaleX();
    if (grid === "off") {
      style.backgroundImage = "none";
      return;
    }
    while (step < 8) step *= 2; // muito afastado: uma linha a cada duas, para não virar borrão
    const c = grid === "dots" ? "rgb(0 0 0 / 18%)" : "rgb(0 0 0 / 7%)";
    style.backgroundImage =
      grid === "dots"
        ? `radial-gradient(circle, ${c} 1.2px, transparent 1.4px)`
        : `linear-gradient(to right, ${c} 1px, transparent 1px), linear-gradient(to bottom, ${c} 1px, transparent 1px)`;
    style.backgroundSize = `${step}px ${step}px`;
    const off = grid === "dots" ? step / 2 : 0; // o ponto fica no cruzamento da grade
    style.backgroundPosition = `${this.stage.x() - off}px ${this.stage.y() - off}px`;
  }

  private updateDraggable() {
    const select = this.settings.tool === "select";
    // Itens podem ser arrastados com selecionar e com texto; só o desenho não move nada.
    const movable = this.settings.tool !== "draw" && !this.spaceDown;
    this.stage.draggable(select || this.spaceDown);
    this.items().forEach((n) => n.draggable(movable));
  }

  private items() {
    return this.layer.getChildren((n) => n.hasName("item"));
  }

  /** Registra um nó como item do quadro: selecionável, móvel e com snapping. */
  private addItem(item: Konva.Group | Konva.Shape, history = true) {
    const node = item as Konva.Node;
    node.addName("item");
    node.draggable(this.settings.tool !== "draw");
    let before: Pose | null = null;
    let z: (readonly [Konva.Node, number])[] = [];
    node.on("dragstart", () => {
      before = pose(node);
      // No automático, os traços feitos em cima do item sobem junto, para não ficarem escondidos.
      const over = [...this.attached].filter(([s, a]) => this.auto && a.on === node && s.getLayer() && s.zIndex() > node.zIndex()).map(([s]) => s);
      z = [node, ...over.sort((a, b) => a.zIndex() - b.zIndex())].map((n) => [n, n.zIndex()] as const);
      z.forEach(([n]) => n.moveToTop());
      this.transformer.moveToTop();
    });
    node.on("dragmove", () => this.snap(node));
    node.on("dragend", () => {
      this.guides.destroyChildren();
      if (!before) return;
      const from = before, after = pose(node), zFrom = z, zAfter = z.map(([n]) => [n, n.zIndex()] as const);
      const restack = (list: typeof z) => list.forEach(([n, i]) => n.zIndex(i));
      this.record({
        undo: () => { node.setAttrs(from); restack(zFrom); },
        redo: () => { node.setAttrs(after); restack([...zAfter].reverse()); }, // subindo: o de cima vai primeiro
      });
      before = null;
      if (this.auto) this.reveal(node);
    });
    this.layer.add(item);
    if (!history) return;
    this.record({
      undo: () => { node.remove(); if (this.selected === node) this.select(null); },
      redo: () => this.layer.add(item),
    });
    if (this.auto) this.reveal(node);
  }

  // ---------- desfazer / refazer ----------

  private record(step: Step) {
    // No automático, a mudança e o que ela empurrou são um passo só do desfazer.
    const moves = this.auto && this.settings.tool !== "draw" ? this.arrange() : null;
    this.pushStep(moves ? { undo: () => { moves.undo(); step.undo(); }, redo: () => { step.redo(); moves.redo(); } } : step);
  }

  private pushStep(step: Step) {
    this.undoStack.push(step);
    if (this.undoStack.length > 300) this.undoStack.shift();
    this.redoStack = [];
    this.onEdit();
  }

  private recordPose(node: Konva.Node, from: Pose) {
    const after = pose(node);
    this.record({ undo: () => node.setAttrs(from), redo: () => node.setAttrs(after) });
  }

  undo() {
    const step = this.undoStack.pop();
    if (!step) return;
    this.finishMotion();
    step.undo();
    this.redoStack.push(step);
    this.afterHistory();
    this.onEdit();
  }

  redo() {
    const step = this.redoStack.pop();
    if (!step) return;
    this.finishMotion();
    step.redo();
    this.undoStack.push(step);
    this.afterHistory();
    this.onEdit();
  }

  private afterHistory() {
    if (this.selected && !this.selected.getLayer()) this.select(null);
    this.attached.clear(); // as posições voltaram: descobre de novo em que item está cada traço
    this.settle();
    this.transformer.forceUpdate();
    this.transformer.moveToTop();
    this.layer.batchDraw();
  }

  // ---------- organizar sozinho (contas em tidy.ts) ----------

  /** Ligado, tudo que entra, muda ou sai do quadro se encaixa em colunas. Fica guardado no arquivo. */
  auto = false;
  /** Traço feito em cima de um item, e onde os dois estavam na última arrumação. */
  private attached = new Map<Konva.Node, { on: Konva.Node; onWas: Konva.Transform; was: string }>();
  private motion: { frame: number; nodes: Map<Konva.Node, { x: number; y: number }> } | null = null;

  toggleAuto() {
    this.finishMotion();
    const on = !this.auto;
    const view = () => ({ x: this.stage.x(), y: this.stage.y(), scaleX: this.stage.scaleX(), scaleY: this.stage.scaleY() });
    const before = view();
    this.auto = on;
    const moves = on ? this.arrange() : null;
    if (on) this.fit();
    const after = view();
    this.pushStep({
      undo: () => { this.auto = !on; moves?.undo(); this.stage.setAttrs(before); this.onChange(); },
      redo: () => { this.auto = on; moves?.redo(); this.stage.setAttrs(after); this.onChange(); },
    });
    this.onChange();
  }

  /** Rearruma depois de algo que não é um passo do desfazer (chegou a prévia de um link, saiu do desenho). */
  private settle() {
    if (!this.auto || this.editing || this.settings.tool === "draw") return;
    // No meio de um arrasto nada se mexe: soltar já arruma.
    if (this.transformer.isTransforming() || this.items().some((n) => n.isDragging())) return;
    if (this.arrange().moved) this.onEdit();
  }

  private boxOf(n: Konva.Node): Box {
    const r = n.getClientRect({ relativeTo: this.layer, skipShadow: true });
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }

  /** Encaixa todos os itens nas colunas e devolve como desfazer. */
  private arrange(): Step & { moved: boolean } {
    this.finishMotion();
    const all = this.items() as Konva.Node[];
    const before = all.map((n) => [n, pose(n)] as const);
    const items = all.filter((n) => !(n instanceof Konva.Path));
    const strokes = all.filter((n) => n instanceof Konva.Path);

    // Em que item está cada traço. Se só o item foi movido, o traço continua sendo dele.
    const itemBoxes = items.map((n) => this.boxOf(n));
    const links = new Map<Konva.Node, { on: Konva.Node; onWas: Konva.Transform }>();
    const loose: Konva.Node[] = [];
    for (const s of strokes) {
      const known = this.attached.get(s);
      if (known && known.on.getLayer() && known.was === JSON.stringify(pose(s))) {
        links.set(s, known);
        continue;
      }
      const i = under(this.boxOf(s), itemBoxes);
      if (i < 0) loose.push(s);
      else links.set(s, { on: items[i], onWas: items[i].getTransform().copy() });
    }

    // Cartões ocupam colunas inteiras; textos e desenhos mantêm o tamanho.
    for (const n of items) {
      if (isTextItem(n) || Math.abs(Math.sin((n.rotation() * Math.PI) / 180)) > 0.01) continue;
      const w = CARD_WIDTH * Math.abs(n.scaleX());
      const k = cardWidth(w) / w;
      if (Math.abs(k - 1) > 1e-6) n.scale({ x: n.scaleX() * k, y: n.scaleY() * k });
    }

    const looseBoxes = loose.map((n) => this.boxOf(n));
    const pins = [
      ...items.map((n) => ({ nodes: [n], box: this.boxOf(n) })),
      ...clusters(looseBoxes).map((ids) => ({ nodes: ids.map((i) => loose[i]), box: union(ids.map((i) => looseBoxes[i])) })),
    ];
    tidy(pins.map((p) => p.box)).forEach((to, i) => {
      const { nodes, box } = pins[i];
      const dx = to.x - box.x, dy = to.y - box.y;
      if (Math.abs(dx) < 0.1 && Math.abs(dy) < 0.1) return;
      for (const n of nodes) n.position({ x: n.x() + dx, y: n.y() + dy });
    });

    // Os traços acompanham o item em que foram feitos: posição, tamanho e giro.
    this.attached.clear();
    for (const [s, { on, onWas }] of links) {
      const now = on.getTransform().copy();
      if (now.m.some((v, i) => Math.abs(v - onWas.m[i]) > 1e-6)) {
        const t = now.copy().multiply(onWas.copy().invert()).multiply(s.getTransform()).decompose();
        s.setAttrs({ x: t.x, y: t.y, scaleX: t.scaleX, scaleY: t.scaleY, rotation: t.rotation });
      }
      this.attached.set(s, { on, onWas: now, was: JSON.stringify(pose(s)) });
    }

    const after = all.map((n) => [n, pose(n)] as const);
    const moved = after.some(([, p], i) => JSON.stringify(p) !== JSON.stringify(before[i][1]));
    if (moved) this.glide(before);
    this.transformer.forceUpdate();
    this.layer.batchDraw();
    return {
      moved,
      undo: () => before.forEach(([n, p]) => n.setAttrs(p)),
      redo: () => after.forEach(([n, p]) => n.setAttrs(p)),
    };
  }

  /**
   * Desliza os itens do lugar antigo até o novo. A posição de verdade já é a nova (salvar no meio não
   * grava nada errado): só o `offset`, que não vai para o arquivo, é animado.
   */
  private glide(before: (readonly [Konva.Node, Pose])[]) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const nodes = new Map<Konva.Node, { x: number; y: number }>();
    for (const [n, from] of before) {
      const dx = from.x - n.x(), dy = from.y - n.y();
      if (!dx && !dy) continue;
      const t = new Konva.Transform();
      t.rotate((n.rotation() * Math.PI) / 180);
      t.scale(n.scaleX(), n.scaleY());
      const p = t.invert().point({ x: dx, y: dy });
      nodes.set(n, { x: -p.x, y: -p.y });
    }
    const start = performance.now();
    const step = (now: number) => {
      const left = (1 - Math.min(1, Math.max(0, (now - start) / 220))) ** 3;
      if (!left) return this.finishMotion();
      nodes.forEach((o, n) => n.offset({ x: o.x * left, y: o.y * left }));
      this.transformer.forceUpdate();
      this.motion!.frame = requestAnimationFrame(step);
    };
    this.motion = { frame: 0, nodes };
    step(start);
  }

  private finishMotion() {
    if (!this.motion) return;
    cancelAnimationFrame(this.motion.frame);
    this.motion.nodes.forEach((_, n) => n.offset({ x: 0, y: 0 }));
    this.motion = null;
    this.transformer.forceUpdate();
  }

  /** Enquadra tudo na janela, sem passar de 100%. */
  private fit() {
    const nodes = this.items() as Konva.Node[];
    if (!nodes.length) return;
    this.finishMotion();
    const b = union(nodes.map((n) => this.boxOf(n)));
    const pad = 80; // livre da barra lateral, da barra de título e do rodapé
    const w = this.stage.width() - pad * 2, h = this.stage.height() - pad * 2;
    const s = Math.max(MIN_SCALE, Math.min(1, w / b.w, h / b.h));
    this.stage.scale({ x: s, y: s });
    // Não coube nem no zoom mínimo: mostra a partir do começo.
    this.stage.position({ x: pad + Math.max(0, (w - b.w * s) / 2) - b.x * s, y: pad + Math.max(0, (h - b.h * s) / 2) - b.y * s });
  }

  /** Se a arrumação levou o item para fora da tela, leva a vista até ele. */
  private reveal(n: Konva.Node) {
    const v = this.visibleArea(), o = n.offset();
    n.offset({ x: 0, y: 0 }); // onde ele vai parar, não onde a animação está
    const b = this.boxOf(n);
    n.offset(o);
    if (b.x < v.x + v.width && b.x + b.w > v.x && b.y < v.y + v.height && b.y + b.h > v.y) return;
    const s = this.stage.scaleX();
    this.stage.position({ x: this.stage.width() / 2 - (b.x + b.w / 2) * s, y: this.stage.height() / 2 - (b.y + b.h / 2) * s });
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
    node.setAttr("points", points.map(([x, y]) => [x, y]));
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

  /** Redesenha um texto do quadro a partir do Markdown guardado nele. */
  private drawText(group: Konva.Group) {
    const a = group.getAttrs() as TextAttrs;
    const { group: md, width, height } = renderMarkdown(a.markdown, { width: a.wrapWidth, fontSize: a.fontSize, color: a.color, font: a.font });
    group.destroyChildren();
    // Área invisível para clicar em qualquer ponto do texto, não só nas letras.
    group.add(new Konva.Rect({ width, height, fill: "rgba(0,0,0,0)" }), ...md.getChildren());
    md.destroy();
    if (group === this.selected) this.updateAnchors();
    this.transformer.forceUpdate();
  }

  // ---------- quebra automática de texto ----------

  /** Texto que o botão de quebra automática muda: o que está em edição ou o selecionado. */
  private wrapTarget(): Konva.Group | null {
    return this.editor?.group ?? (isTextItem(this.selected) ? this.selected : null);
  }

  /** Estado do botão: o do texto selecionado ou, sem texto, o dos textos novos. */
  get wrapOn() {
    const g = this.wrapTarget();
    return g ? g.getAttr("wrapWidth") !== undefined : this.settings.wrap;
  }

  /** Há um texto selecionado (ou em edição) para o botão mudar. */
  get wrapsSelection() {
    return this.wrapTarget() !== null;
  }

  /** Liga ou desliga a quebra no texto selecionado; sem texto selecionado, nos próximos textos. */
  toggleWrap() {
    const g = this.wrapTarget();
    if (!g) return this.update({ wrap: !this.settings.wrap });
    const { wrapWidth: before, lastWrapWidth, fontSize } = g.getAttrs() as TextAttrs;
    // Religar volta à última largura; na primeira vez, a atual, limitada para a quebra aparecer.
    const natural = Math.ceil(g.findOne("Rect")!.width()) + 1;
    const after = before === undefined
      ? lastWrapWidth ?? Math.max(fontSize * WRAP_MIN, Math.min(natural, fontSize * WRAP_DEFAULT))
      : undefined;
    const apply = (width: number | undefined) => {
      g.setAttrs({ wrapWidth: width, lastWrapWidth: width ?? before ?? after });
      this.drawText(g);
      this.onChange();
    };
    apply(after);
    this.editor?.sync();
    if (!this.editor?.isNew) this.record({ undo: () => apply(before), redo: () => apply(after) });
  }

  /** Arrasta a lateral da caixa: o texto se reajusta e o lado oposto fica parado. */
  private resizeText(group: Konva.Group, drag: SideDrag, dx: number) {
    const min = (group.getAttr("fontSize") as number) * WRAP_MIN;
    const width = Math.max(min, drag.width + (drag.left ? -dx : dx));
    group.setAttrs({ ...drag.from, wrapWidth: width });
    if (drag.left) group.position(drag.toLocal.copy().invert().point({ x: drag.width - width, y: 0 }));
    this.drawText(group);
  }

  private recordResize(group: Konva.Group, from: Pose, width: number) {
    const after = pose(group), widthAfter = group.getAttr("wrapWidth") as number;
    const apply = (p: Pose, w: number) => {
      group.setAttrs({ ...p, wrapWidth: w });
      this.drawText(group);
    };
    this.record({ undo: () => apply(from, width), redo: () => apply(after, widthAfter) });
  }

  /** Alças laterais só aparecem em texto com quebra automática. */
  private updateAnchors() {
    const wraps = isTextItem(this.selected) && this.selected.getAttr("wrapWidth") !== undefined;
    const anchors = wraps ? [...CORNERS, ...SIDES] : CORNERS;
    if (this.transformer.enabledAnchors().length !== anchors.length) this.transformer.enabledAnchors(anchors);
  }

  // ---------- edição de texto ----------

  /** Texto em edição, para o botão de quebra agir nele sem fechar o editor. */
  private editor: { group: Konva.Group; isNew: boolean; sync: () => void } | null = null;

  /** Fecha a edição de texto aberta (clicar fora do texto). */
  private closeEditor: (() => void) | null = null;

  /**
   * Abre a edição de um texto (Markdown). Sem item, cria um texto novo em `at`.
   * O quadro mostra o texto já formatado enquanto se digita; o Markdown cru fica
   * num painel pequeno logo abaixo dele.
   */
  editText(item: Konva.Group | null, at?: { x: number; y: number }) {
    if (this.editing) return;
    this.editing = true;
    this.select(null);
    const group =
      item ??
      new Konva.Group({
        x: at!.x, y: at!.y, kind: "text", markdown: "",
        fontSize: Math.max(16, this.settings.size * 3), color: this.settings.color, font: this.settings.font,
      });
    if (!item && this.settings.wrap) group.setAttr("wrapWidth", (group.getAttr("fontSize") as number) * WRAP_DEFAULT);
    if (!item) this.layer.add(group); // precisa estar no quadro para calcular a posição
    const a = group.getAttrs() as TextAttrs;
    const previous = a.markdown;

    const frame = document.createElement("div");
    frame.className = "text-frame";
    const panel = document.createElement("div");
    panel.className = "text-panel";
    const area = document.createElement("textarea");
    area.className = "text-editor";
    area.value = previous;
    area.spellcheck = false;
    area.placeholder = "Escreva aqui… **negrito**, *itálico*, # título, - lista";
    area.style.fontFamily = FONT_CSS[a.font];
    const hint = document.createElement("div");
    hint.className = "text-hint";
    hint.textContent = "Markdown · clique fora ou Ctrl+Enter para terminar";
    panel.append(area, hint);
    document.body.append(frame, panel);

    // Prévia ao vivo: redesenha o texto no quadro a cada tecla e acompanha com o painel.
    const sync = () => {
      group.setAttr("markdown", area.value);
      this.drawText(group);
      this.layer.batchDraw();
      area.style.height = "auto";
      area.style.height = `${Math.min(260, area.scrollHeight)}px`;
      const box = this.stage.container().getBoundingClientRect();
      const r = group.getClientRect();
      const minW = 24 * this.stage.scaleX();
      Object.assign(frame.style, {
        left: `${box.left + r.x - 6}px`, top: `${box.top + r.y - 6}px`,
        width: `${Math.max(minW, r.width) + 12}px`, height: `${Math.max(a.fontSize * this.stage.scaleX() * 1.35, r.height) + 12}px`,
      });
      const top = box.top + r.y + Math.max(a.fontSize * this.stage.scaleX() * 1.35, r.height) + 14;
      const left = Math.min(box.left + r.x - 6, window.innerWidth - panel.offsetWidth - 8);
      panel.style.left = `${Math.max(8, left)}px`;
      // Sem espaço embaixo, o painel vai para cima do texto.
      panel.style.top = `${top + panel.offsetHeight > window.innerHeight - 8 ? Math.max(8, box.top + r.y - panel.offsetHeight - 14) : top}px`;
    };
    this.editor = { group, isNew: !item, sync };
    this.onChange();
    sync();
    area.addEventListener("input", sync);
    this.stage.on("xChange.edit yChange.edit scaleXChange.edit", sync);
    area.focus();

    let done = false;
    const commit = () => {
      if (done) return;
      done = true;
      this.editing = false;
      this.closeEditor = null;
      this.editor = null;
      this.stage.off(".edit");
      const value = area.value.replace(/\s+$/, "");
      frame.remove();
      panel.remove();
      const set = (md: string) => {
        group.setAttr("markdown", md);
        this.drawText(group);
      };
      if (!value) {
        set(previous);
        if (item) this.removeWithUndo(item);
        else group.destroy();
        this.settle();
        this.select(null);
        this.layer.batchDraw();
        return;
      }
      set(value);
      if (!item) {
        group.remove();
        this.addItem(group);
        // Como no Excalidraw: terminou o texto, volta para selecionar com ele marcado.
        this.setTool("select");
        this.select(group);
      } else {
        if (previous !== value) this.record({ undo: () => set(previous), redo: () => set(value) });
        this.settle();
        this.select(group);
      }
      this.layer.batchDraw();
    };
    this.closeEditor = () => area.blur();
    area.addEventListener("blur", commit);
    area.addEventListener("keydown", (e) => {
      if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        area.blur();
      }
    });
  }

  /** Muda cor ou fonte do texto selecionado (com desfazer). */
  restyleSelected(patch: Partial<Pick<TextAttrs, "color" | "font">>) {
    const g = this.selected;
    if (!isTextItem(g)) return;
    const before = { color: g.getAttr("color") as string, font: g.getAttr("font") as FontKind };
    const after = { ...before, ...patch };
    const apply = (v: typeof before) => {
      g.setAttrs(v);
      this.drawText(g);
    };
    apply(after);
    this.record({ undo: () => apply(before), redo: () => apply(after) });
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

    const g = this.settings.gridSize;
    const dx = bestX ? bestX.d : Math.round(box.x / g) * g - box.x;
    const dy = bestY ? bestY.d : Math.round(box.y / g) * g - box.y;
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
    this.settle(); // o cartão mudou de altura
    this.transformer.forceUpdate();
    this.onEdit();
  }

  /** Abre o recorte de uma imagem do cartão; aplicar e voltar ficam no desfazer. */
  async cropImage(group: Konva.Group, index: number) {
    const content = group.getAttr("content") as DropContent | undefined;
    const img = content?.images[index];
    if (!content || !img) return;
    const result = await openCropper(img.src, img.crop, isVideo(img.src, img.type));
    if (result === null) return;
    const before = img.crop;
    const after = result === "reset" ? undefined : result;
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const apply = (c: typeof before) => {
      const next = { ...content, images: content.images.map((im, i) => (i === index ? { ...im, crop: c } : im)) };
      if (!c) delete next.images[index].crop;
      void this.fillCard(group, next).then(() => {
        this.settle();
        this.transformer.forceUpdate();
        this.layer.batchDraw();
      });
    };
    apply(after);
    this.record({ undo: () => apply(before), redo: () => apply(after) });
  }

  /** Busca a prévia dos links do cartão (até 3). `fresh`: busca de novo, ignorando a memória. */
  async loadPreviews(group: Konva.Group, fresh = false) {
    const content = group.getAttr("content") as DropContent | undefined;
    if (!content || content.urls.length === 0) return false;
    const previews = (await Promise.all(content.urls.slice(0, 3).map((u) => getPreview(u, fresh)))).filter((p) => p !== null);
    if (!previews.length) return false;
    await this.updateCard(group, { ...content, previews });
    return true;
  }

  private async fillCard(group: Konva.Group, content: DropContent) {
    group.setAttr("content", content); // guardado mesmo se a imagem não carregar
    const inner = CARD_WIDTH - PADDING * 2;
    const parts: (Konva.Shape | Konva.Group)[] = [];
    let y = PADDING;
    const add = (shape: Konva.Shape | Konva.Group, gap: number, height = shape.height()) => {
      parts.push(shape);
      y += height + gap;
    };
    const md = (text: string, fontSize: number, color = "#1e1e1e") => {
      const r = renderMarkdown(text, { width: inner, fontSize, color, font });
      r.group.position({ x: PADDING, y });
      add(r.group, 6, r.height);
    };
    const font = (content.font as FontKind | undefined) ?? this.settings.font;
    content.font = font;
    const image = (el: HTMLImageElement, maxH = Infinity) => {
      const h = Math.min(maxH, (el.naturalHeight / el.naturalWidth) * inner);
      // Recorta pelo centro quando a imagem é mais alta que o limite.
      const cropH = (h / inner) * el.naturalWidth;
      return new Konva.Image({
        image: el, x: PADDING, y, width: inner, height: h, cornerRadius: 8,
        crop: { x: 0, y: (el.naturalHeight - cropH) / 2, width: el.naturalWidth, height: cropH },
      });
    };

    // Recorte feito pela pessoa (duplo clique na imagem), em pixels da imagem original.
    const userCrop = (img: DropContent["images"][number], nw: number, nh: number) =>
      img.crop ? { x: img.crop.x * nw, y: img.crop.y * nh, width: img.crop.w * nw, height: img.crop.h * nh } : null;

    for (const [index, img] of content.images.entries()) {
      if (isVideo(img.src, img.type)) {
        const video = await loadVideo(img.src);
        if (!video) continue;
        const c = userCrop(img, video.videoWidth, video.videoHeight);
        const h = c ? (c.height / c.width) * inner : (video.videoHeight / video.videoWidth) * inner;
        const node = new Konva.Image({ image: video, x: PADDING, y, width: inner, height: h, cornerRadius: 8 });
        if (c) node.crop(c);
        node.setAttr("imageIndex", index);
        animateImage(node, img.src, img.type, video);
        add(node, 8);
        continue;
      }
      const animated = mayAnimate(img.src, img.type);
      const src = await localImage(img.src); // imagens da web viram data: URL
      if (src !== img.src) img.src = src;
      const el = await loadImage(src);
      if (!el) continue;
      const node = image(el);
      const c = userCrop(img, el.naturalWidth, el.naturalHeight);
      if (c) {
        node.crop(c);
        node.height((c.height / c.width) * inner);
      }
      node.setAttr("imageIndex", index);
      if (animated || mayAnimate(src)) {
        if (!c) node.crop(undefined as unknown as Konva.IRect); // animação ocupa a área toda, sem recorte
        animateImage(node, src, img.type);
      }
      add(node, 8);
    }

    if (content.text) {
      md(content.text, 16);
    }

    const previewed = new Set((content.previews ?? []).map((p) => p.url));
    for (const p of content.previews ?? []) {
      // O cartão já tem a imagem (ex.: GIF arrastado do site): a miniatura da página seria repetida.
      // Vídeo é exceção: a miniatura é onde o mouse toca a prévia.
      const embed = videoEmbed(p.url);
      const el = p.image && (embed || content.images.length === 0) ? await loadImage(p.image) : null;
      if (el) {
        const thumb = image(el, 160);
        if (embed) thumb.setAttr("video", embed); // passa o mouse: toca a prévia sem som
        thumb.setAttr("href", p.url);
        add(thumb, 6);
      }
      add(new Konva.Text({ x: PADDING, y, width: inner, text: p.title, fontSize: 15, fontStyle: "bold", fontFamily: FONT_CSS[font], lineHeight: 1.3, fill: "#1e1e1e", wrap: "word", href: p.url } as Konva.TextConfig), 4);
      if (p.description) {
        // Até 3 linhas; descrição curta ocupa só o que precisa (sem buraco no cartão).
        const desc = new Konva.Text({ x: PADDING, y, width: inner, text: p.description, fontSize: 13, fontFamily: FONT_CSS[font], lineHeight: 1.35, fill: "#6b6b6b", ellipsis: true });
        if (desc.height() > 13 * 1.35 * 3) desc.height(13 * 1.35 * 3);
        add(desc, 4);
      }
      add(new Konva.Text({ x: PADDING, y, width: inner, text: p.site, fontSize: 12, fontFamily: FONT_CSS[font], fill: "#6965db", href: p.url } as Konva.TextConfig), 10);
    }

    for (const url of content.urls) {
      if (previewed.has(url) || content.text.includes(url)) continue; // o link já aparece no texto
      add(new Konva.Text({ x: PADDING, y, width: inner, text: url, fontSize: 13, fontFamily: FONT_CSS[font], fill: "#6965db", textDecoration: "underline", href: url } as Konva.TextConfig), 6);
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
    const changed = this.selected !== node;
    this.selected = node;
    this.transformer.nodes(node ? [node] : []);
    this.updateAnchors();
    this.transformer.moveToTop();
    if (changed) this.onChange(); // o botão de quebra mostra o estado do texto selecionado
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
      (isTextItem(node) ? { text: node.getAttr("markdown") as string, urls: [], images: [] } : { text: "", urls: [], images: [] });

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

  // ---------- arquivo ----------

  /** O quadro como documento (imagens ainda em data: URL). */
  toDoc(): BoardDoc {
    const items: BoardItem[] = [];
    for (const child of this.layer.getChildren((c) => c.hasName("item") || c.hasName("foreign"))) {
      const n = child as Konva.Node;
      const raw = (n.getAttr("raw") as BoardItem | undefined) ?? ({} as BoardItem);
      if (n.hasName("foreign")) {
        items.push(raw); // item de uma versão mais nova: volta como veio
        continue;
      }
      const base = { ...raw, ...poseOf(n) };
      if (isTextItem(n)) {
        const a = n.getAttrs() as TextAttrs;
        const text: BoardItem = { ...base, type: "text", markdown: a.markdown, fontSize: a.fontSize, color: a.color, font: a.font };
        if (a.wrapWidth === undefined) delete text.wrapWidth; // desligada depois de abrir o arquivo
        else text.wrapWidth = round(a.wrapWidth);
        items.push(text);
      } else if (n instanceof Konva.Path) {
        const b = n.getAttr("brush") as Settings;
        const points = ((n.getAttr("points") as number[][] | undefined) ?? []).flat().map(round);
        items.push({ ...base, type: "stroke", brush: b.brush, size: b.size, color: b.color, points });
      } else if (n.getAttr("content")) {
        items.push({ ...base, type: "card", content: n.getAttr("content") });
      }
    }
    const view = { x: round(this.stage.x()), y: round(this.stage.y()), scale: this.stage.scaleX() };
    return { ...this.docExtra, ...(this.auto && { auto: true }), format: FORMAT, formatVersion: Math.max(FORMAT_VERSION, this.docVersion), view, items };
  }

  private docExtra: Record<string, unknown> = {};
  private docVersion = FORMAT_VERSION;

  /** Troca todo o conteúdo do quadro pelo documento (sem entrar no desfazer). */
  async loadDoc(doc: BoardDoc) {
    this.select(null);
    for (const n of this.layer.getChildren((c) => c.hasName("item") || c.hasName("foreign"))) n.destroy();
    this.undoStack = [];
    this.redoStack = [];
    const { format: _f, formatVersion, view, items, ...extra } = doc;
    this.finishMotion();
    this.attached.clear();
    this.auto = extra.auto === true;
    if (this.auto) delete extra.auto;
    this.docExtra = extra;
    this.docVersion = formatVersion;
    if (view) {
      this.stage.position({ x: view.x, y: view.y });
      this.stage.scale({ x: view.scale, y: view.scale });
    } else {
      this.stage.position({ x: 0, y: 0 });
      this.stage.scale({ x: 1, y: 1 });
    }

    const pending: Promise<unknown>[] = [];
    for (const it of items) {
      const p = { x: num(it.x), y: num(it.y), scaleX: num(it.scaleX, 1), scaleY: num(it.scaleY, 1), rotation: num(it.rotation) };
      let node: Konva.Group | Konva.Path | null = null;
      if (it.type === "text" && typeof it.markdown === "string") {
        node = new Konva.Group({
          ...p, kind: "text", markdown: it.markdown, fontSize: num(it.fontSize, 24),
          color: String(it.color ?? "#1e1e1e"), font: (it.font as FontKind) ?? "hand",
        });
        if (num(it.wrapWidth) > 0) node.setAttr("wrapWidth", it.wrapWidth);
        this.drawText(node);
      } else if (it.type === "stroke" && Array.isArray(it.points)) {
        const flat = it.points as number[];
        const points: number[][] = [];
        for (let i = 0; i + 1 < flat.length; i += 2) points.push([flat[i], flat[i + 1]]);
        const brush = { ...this.settings, brush: (it.brush as BrushType) in BRUSHES ? (it.brush as BrushType) : "caneta", size: num(it.size, 6), color: String(it.color ?? "#1e1e1e") };
        const b = BRUSHES[brush.brush];
        node = new Konva.Path({
          ...p, fill: brush.color, opacity: b.opacity,
          globalCompositeOperation: brush.brush === "marca-texto" ? "multiply" : "source-over",
          data: this.strokePath(points.map(([x, y]) => [x, y, 0.5]), brush, true),
        });
        node.setAttrs({ brush, points });
      } else if (it.type === "card" && it.content && typeof it.content === "object") {
        const group = new Konva.Group(p);
        node = group;
        pending.push(this.fillCard(group, it.content as DropContent));
      }
      if (!node) {
        // Tipo desconhecido (versão mais nova do app): fica guardado, invisível, no mesmo lugar da pilha.
        const keep = new Konva.Group({ name: "foreign", visible: false, listening: false });
        keep.setAttr("raw", it);
        this.layer.add(keep);
        continue;
      }
      (node as Konva.Node).setAttr("raw", it);
      this.addItem(node, false);
    }
    this.updateDraggable();
    await Promise.all(pending);
    this.settle();
    this.finishMotion();
    this.onChange();
    this.transformer.moveToTop();
    this.layer.batchDraw();
  }
}

function loadGrid(): { grid: GridStyle; gridSize: number } {
  try {
    const v = JSON.parse(localStorage.getItem(GRID_KEY) ?? "{}");
    return {
      grid: ["off", "dots", "lines"].includes(v.grid) ? v.grid : "dots", // padrão: grade de pontos
      gridSize: GRID_SIZES.includes(v.gridSize) ? v.gridSize : 20,
    };
  } catch {
    return { grid: "dots", gridSize: 20 };
  }
}

const round = (v: number) => Math.round(v * 10) / 10;
const num = (v: unknown, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/** Posição, escala e giro, sem os valores padrão (arquivo menor). */
function poseOf(n: Konva.Node) {
  const out: Record<string, number> = { x: round(n.x()), y: round(n.y()) };
  if (n.scaleX() !== 1) out.scaleX = n.scaleX();
  if (n.scaleY() !== 1) out.scaleY = n.scaleY();
  if (n.rotation() !== 0) out.rotation = n.rotation();
  return out;
}

interface Step {
  undo: () => void;
  redo: () => void;
}

type Pose = { x: number; y: number; scaleX: number; scaleY: number; rotation: number };
const pose = (n: Konva.Node): Pose => ({ x: n.x(), y: n.y(), scaleX: n.scaleX(), scaleY: n.scaleY(), rotation: n.rotation() });

interface TextAttrs {
  markdown: string;
  fontSize: number;
  color: string;
  font: FontKind;
  /** Largura da caixa com quebra automática; sem ela, a linha só quebra no Enter. */
  wrapWidth?: number;
  /** Última largura usada, para religar a quebra (não vai para o arquivo). */
  lastWrapWidth?: number;
}

/** Arrasto de uma alça lateral de um texto com quebra automática. */
interface SideDrag {
  left: boolean;
  from: Pose;
  width: number;
  toLocal: Konva.Transform;
  startX: number;
}

function isTextItem(n: Konva.Node | null | undefined): n is Konva.Group {
  return !!n && n instanceof Konva.Group && n.getAttr("kind") === "text";
}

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

export function nextGrid(g: GridStyle): GridStyle {
  return g === "off" ? "dots" : g === "dots" ? "lines" : "off";
}
