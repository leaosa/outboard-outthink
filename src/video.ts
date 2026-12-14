/**
 * Prévia de vídeo (YouTube e Dailymotion) ao passar o mouse na imagem do cartão.
 * Usa o player oficial embutido, sempre sem som, por cima da miniatura. Ao tirar
 * o mouse, o player é removido. Se o vídeo não puder ser embutido, fica a miniatura.
 */
import Konva from "konva";

/** Endereço do player embutido, mudo e em autoplay, ou null se não for vídeo suportado. */
export function videoEmbed(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www\.|m\.)/, "");
  let id = "";
  if (host === "youtu.be") id = u.pathname.slice(1);
  else if (host.endsWith("youtube.com")) {
    id = u.searchParams.get("v") ?? u.pathname.match(/^\/(?:shorts|embed|live)\/([^/?#]+)/)?.[1] ?? "";
  }
  if (/^[\w-]{6,}$/.test(id)) {
    const origin = encodeURIComponent(location.origin);
    return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&controls=0&playsinline=1&loop=1&playlist=${id}&modestbranding=1&rel=0&enablejsapi=1&origin=${origin}`;
  }
  let dm = "";
  if (host === "dai.ly") dm = u.pathname.slice(1);
  else if (host.endsWith("dailymotion.com")) dm = u.pathname.match(/\/video\/([a-zA-Z0-9]+)/)?.[1] ?? "";
  if (/^[a-zA-Z0-9]{5,}$/.test(dm)) {
    return `https://www.dailymotion.com/embed/video/${dm}?autoplay=1&mute=1&controls=0&ui-start-screen-info=0&queue-enable=0&sharing-enable=0`;
  }
  return null;
}

const blocked = new Set<string>(); // vídeos que o site não deixou embutir
const HOVER_DELAY = 5000; // só toca depois de 5 s com o mouse parado em cima

export function setupVideoHover(stage: Konva.Stage) {
  let current: { node: Konva.Node; frame: HTMLIFrameElement } | null = null;

  let pending: { node: Konva.Node; timer: number } | null = null;

  const hide = () => {
    if (pending) clearTimeout(pending.timer);
    pending = null;
    current?.frame.remove();
    current = null;
  };

  /** Espera o tempo de hover antes de abrir o player. */
  const arm = (node: Konva.Node, src: string) => {
    if (current?.node === node) return place();
    if (pending?.node === node) return;
    hide();
    pending = { node, timer: window.setTimeout(() => {
      pending = null;
      if (node.getStage()) show(node, src);
    }, HOVER_DELAY) };
  };

  const show = (node: Konva.Node, src: string) => {
    if (current?.node === node) return place();
    hide();
    const frame = document.createElement("iframe");
    frame.className = "video-hover";
    frame.src = src;
    frame.allow = "autoplay; encrypted-media; picture-in-picture";
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    frame.tabIndex = -1;
    // Avisa o YouTube que queremos eventos, para saber se deu erro.
    frame.addEventListener("load", () => {
      frame.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "*");
    });
    document.body.append(frame);
    current = { node, frame };
    place();
  };

  const place = () => {
    if (!current) return;
    const r = current.node.getClientRect();
    const box = stage.container().getBoundingClientRect();
    Object.assign(current.frame.style, {
      left: `${box.left + r.x}px`,
      top: `${box.top + r.y}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
    });
  };

  stage.on("pointermove", (e) => {
    const target = e.target as Konva.Node;
    const src = target.getAttr("video") as string | undefined;
    if (src && !blocked.has(src) && target.getStage()) arm(target, src);
    else hide();
  });
  stage.on("pointerleave wheel dragstart pointerdown", hide);
  stage.on("dragmove", place);

  window.addEventListener("message", (e) => {
    if (!current || e.source !== current.frame.contentWindow) return;
    let data: { event?: string } = {};
    try {
      data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
    } catch {
      return;
    }
    if (data?.event === "onError") {
      blocked.add(current.frame.src);
      hide();
    }
  });
}
