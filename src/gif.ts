/**
 * Imagens animadas no quadro: GIF, WebP animado, PNG animado (APNG) e os
 * "GIFs" em vídeo (MP4/WebM) que sites como o Tenor e o Giphy usam.
 *
 * O canvas só desenha o primeiro quadro de uma imagem animada, então os quadros
 * são decodificados (ImageDecoder do navegador, ou gifuct-js como reserva para
 * GIF) e trocados no nó a cada quadro. "Lazy loading": nada é decodificado antes
 * de aparecer na tela, e tudo pausa enquanto está fora dela.
 */
import Konva from "konva";
import { decompressFrames, parseGIF, type ParsedFrame } from "gifuct-js";

const ANIMATABLE = /^image\/(gif|webp|png|apng|avif)$/i;

export function isVideo(src: string, type?: string) {
  return !!type?.startsWith("video/") || /^data:video\//i.test(src) || /\.(mp4|webm|m4v)(\?|#|$)/i.test(src);
}

/** Pode ser animada? A confirmação (mais de um quadro) só acontece ao decodificar. */
export function mayAnimate(src: string, type?: string) {
  if (isVideo(src, type)) return true;
  const mime = type || src.match(/^data:([^;,]+)/)?.[1] || "";
  return ANIMATABLE.test(mime) || /\.(gif|webp|png|apng|avif)(\?|#|$)/i.test(src);
}

interface Player {
  /** Avança se for a hora. Devolve a imagem atual quando ela mudou. */
  tick(now: number): CanvasImageSource | null;
  pause?(): void;
}

/** Usa o ImageDecoder do navegador (WebView2/Chromium): GIF, WebP, APNG, AVIF. */
async function decoderPlayer(blob: Blob, type: string): Promise<Player | null> {
  const ImageDecoderCtor = (window as unknown as { ImageDecoder?: typeof ImageDecoder }).ImageDecoder;
  if (!ImageDecoderCtor || !(await ImageDecoderCtor.isTypeSupported(type))) return null;
  const decoder = new ImageDecoderCtor({ data: blob.stream(), type });
  await decoder.tracks.ready;
  const track = decoder.tracks.selectedTrack;
  await decoder.completed.catch(() => undefined);
  if (!track || track.frameCount < 2) return null;

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  let index = -1;
  let nextAt = 0;
  let busy = false;
  let ready = false;
  return {
    tick(now) {
      if (!busy && now >= nextAt) {
        busy = true;
        index = (index + 1) % track.frameCount;
        decoder
          .decode({ frameIndex: index })
          .then(({ image }) => {
            canvas.width = image.displayWidth;
            canvas.height = image.displayHeight;
            ctx.drawImage(image, 0, 0);
            nextAt = performance.now() + Math.max(20, (image.duration ?? 100_000) / 1000);
            image.close();
            ready = true;
          })
          .catch(() => (nextAt = performance.now() + 100))
          .finally(() => (busy = false));
      }
      if (ready) {
        ready = false;
        return canvas;
      }
      return null;
    },
  };
}

/** Reserva para GIF quando não há ImageDecoder (ex.: WebKitGTK no Linux). */
async function gifPlayer(blob: Blob): Promise<Player | null> {
  const gif = parseGIF(await blob.arrayBuffer());
  const frames = decompressFrames(gif, true);
  if (frames.length < 2) return null;
  const canvas = document.createElement("canvas");
  canvas.width = gif.lsd.width;
  canvas.height = gif.lsd.height;
  const ctx = canvas.getContext("2d")!;
  const patch = document.createElement("canvas");
  let index = -1;
  let nextAt = 0;
  let pendingClear: ParsedFrame["dims"] | null = null;
  return {
    tick(now) {
      if (now < nextAt) return null;
      index = (index + 1) % frames.length;
      if (index === 0) ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (pendingClear) {
        ctx.clearRect(pendingClear.left, pendingClear.top, pendingClear.width, pendingClear.height);
        pendingClear = null;
      }
      const f = frames[index];
      patch.width = f.dims.width;
      patch.height = f.dims.height;
      patch.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(f.patch), f.dims.width, f.dims.height), 0, 0);
      ctx.drawImage(patch, f.dims.left, f.dims.top); // drawImage respeita a transparência
      if (f.disposalType === 2) pendingClear = f.dims;
      nextAt = now + Math.max(20, f.delay || 100);
      return canvas;
    },
  };
}

/** Vídeo mudo em loop, tocando só enquanto aparece na tela. */
function videoPlayer(video: HTMLVideoElement): Player {
  return {
    tick() {
      if (video.paused) void video.play().catch(() => undefined);
      return video;
    },
    pause() {
      if (!video.paused) video.pause();
    },
  };
}

/** Cria o elemento de vídeo de um "GIF" em MP4/WebM. Resolve quando sabe o tamanho. */
export function loadVideo(src: string): Promise<HTMLVideoElement | null> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.preload = "metadata";
    v.onloadeddata = () => resolve(v);
    v.onerror = () => resolve(null);
    v.src = src;
  });
}

interface Entry {
  node: Konva.Image;
  src: string;
  type?: string;
  video?: HTMLVideoElement;
  state: "idle" | "loading" | "ready" | "failed";
  player?: Player;
}

const entries = new Set<Entry>();
let running = false;

/** Faz um nó de imagem animar. Para vídeo, passe o elemento já criado. */
export function animateImage(node: Konva.Image, src: string, type?: string, video?: HTMLVideoElement) {
  entries.add({ node, src, type, video, state: "idle" });
  if (!running) {
    running = true;
    requestAnimationFrame(loop);
  }
}

function loop(now: number) {
  for (const e of entries) {
    const stage = e.node.getStage();
    const onScreen = !!stage && visible(e.node, stage);
    if (!onScreen) {
      e.player?.pause?.();
      continue;
    }
    if (e.state === "idle") void load(e);
    if (e.state !== "ready") continue;
    const frame = e.player!.tick(now);
    if (frame) {
      if (e.node.image() !== frame) e.node.image(frame);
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
    if (e.video) {
      e.player = videoPlayer(e.video);
      e.state = "ready";
      return;
    }
    const blob = await (await fetch(e.src)).blob();
    const type = (blob.type || e.type || "").toLowerCase();
    const player =
      (ANIMATABLE.test(type) ? await decoderPlayer(blob, type).catch(() => null) : null) ??
      (type === "image/gif" ? await gifPlayer(blob).catch(() => null) : null);
    if (!player) {
      e.state = "failed"; // imagem parada: a imagem normal já basta
      return;
    }
    e.player = player;
    e.state = "ready";
  } catch {
    e.state = "failed";
  }
}
