/**
 * GIFs animados no quadro.
 *
 * O canvas só desenha o primeiro quadro de um GIF, então decodificamos os quadros
 * (gifuct-js) e trocamos a imagem do nó a cada quadro. "Lazy loading": o GIF só é
 * decodificado quando aparece na tela pela primeira vez, e só anima enquanto
 * estiver visível.
 */
import Konva from "konva";
import { decompressFrames, parseGIF, type ParsedFrame } from "gifuct-js";

export function isGif(src: string, type?: string) {
  return type === "image/gif" || /^data:image\/gif/i.test(src) || /\.gif(\?|#|$)/i.test(src);
}

class Player {
  readonly canvas = document.createElement("canvas");
  private ctx = this.canvas.getContext("2d")!;
  private patch = document.createElement("canvas");
  private index = -1;
  private nextAt = 0;
  private pendingClear: ParsedFrame["dims"] | null = null;

  constructor(private frames: ParsedFrame[], width: number, height: number) {
    this.canvas.width = width;
    this.canvas.height = height;
  }

  /** Avança para o quadro da vez. Devolve true se a imagem mudou. */
  tick(now: number) {
    if (now < this.nextAt) return false;
    this.index = (this.index + 1) % this.frames.length;
    if (this.index === 0) this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (this.pendingClear) {
      const d = this.pendingClear;
      this.ctx.clearRect(d.left, d.top, d.width, d.height);
      this.pendingClear = null;
    }
    const f = this.frames[this.index];
    this.patch.width = f.dims.width;
    this.patch.height = f.dims.height;
    const pctx = this.patch.getContext("2d")!;
    pctx.putImageData(new ImageData(new Uint8ClampedArray(f.patch), f.dims.width, f.dims.height), 0, 0);
    this.ctx.drawImage(this.patch, f.dims.left, f.dims.top); // drawImage respeita a transparência
    if (f.disposalType === 2) this.pendingClear = f.dims;
    this.nextAt = now + Math.max(20, f.delay || 100);
    return true;
  }
}

interface Entry {
  node: Konva.Image;
  src: string;
  state: "idle" | "loading" | "ready" | "failed";
  player?: Player;
}

const entries = new Set<Entry>();
let running = false;

/** Faz um nó de imagem animar o GIF de `src`. */
export function animateGif(node: Konva.Image, src: string) {
  entries.add({ node, src, state: "idle" });
  if (!running) {
    running = true;
    requestAnimationFrame(loop);
  }
}

function loop(now: number) {
  for (const e of entries) {
    const stage = e.node.getStage();
    if (!stage) continue; // fora do quadro (apagado; pode voltar com desfazer)
    if (!visible(e.node, stage)) continue;
    if (e.state === "idle") void load(e);
    if (e.state === "ready" && e.player!.tick(now)) {
      if (e.node.image() !== e.player!.canvas) e.node.image(e.player!.canvas);
      e.node.getLayer()?.batchDraw();
    }
  }
  requestAnimationFrame(loop);
}

function visible(node: Konva.Node, stage: Konva.Stage) {
  const r = node.getClientRect();
  return r.x + r.width > 0 && r.y + r.height > 0 && r.x < stage.width() && r.y < stage.height();
}

async function load(e: Entry) {
  e.state = "loading";
  try {
    const buf = await (await fetch(e.src)).arrayBuffer();
    const gif = parseGIF(buf);
    const frames = decompressFrames(gif, true);
    if (frames.length < 2) {
      e.state = "failed"; // GIF parado: a imagem normal já basta
      return;
    }
    e.player = new Player(frames, gif.lsd.width, gif.lsd.height);
    e.state = "ready";
  } catch {
    e.state = "failed";
  }
}
