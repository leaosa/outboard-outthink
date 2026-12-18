/**
 * Recorte de imagem: abre a imagem inteira numa janela dentro do app, com um
 * retângulo que se arrasta e se redimensiona pelos cantos e pelas bordas.
 * Devolve o recorte em frações (0 a 1) da imagem, para valer em qualquer tamanho.
 */
export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type CropResult = Crop | "reset" | null;

const MIN = 0.04; // recorte mínimo: 4% da imagem

export function openCropper(src: string, current?: Crop, video = false): Promise<CropResult> {
  return new Promise((resolve) => {
    const back = document.createElement("div");
    back.className = "cropper";
    const card = document.createElement("div");
    card.className = "cropper-card";
    const title = document.createElement("div");
    title.className = "menu-section";
    title.textContent = "Recortar imagem";
    const stage = document.createElement("div");
    stage.className = "cropper-stage";
    const media = video ? document.createElement("video") : document.createElement("img");
    if (media instanceof HTMLVideoElement) {
      media.muted = true;
      media.loop = true;
      media.autoplay = true;
      media.playsInline = true;
    }
    media.src = src;
    media.draggable = false;
    const box = document.createElement("div");
    box.className = "cropper-box";
    for (const h of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) {
      const handle = document.createElement("span");
      handle.className = `cropper-handle ${h}`;
      handle.dataset.h = h;
      box.append(handle);
    }
    const shade = document.createElement("div");
    shade.className = "cropper-shade";
    stage.append(media, shade, box);

    const buttons = document.createElement("div");
    buttons.className = "ask-buttons";
    const button = (label: string, run: () => void, primary = false) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      if (primary) b.className = "primary";
      b.addEventListener("click", run);
      return b;
    };
    const hint = document.createElement("span");
    hint.className = "cropper-hint";
    hint.textContent = "Enter aplica · Esc cancela";
    buttons.append(
      hint,
      button("Imagem inteira", () => done("reset")),
      button("Cancelar", () => done(null)),
      button("Aplicar", () => done({ ...crop }), true),
    );
    card.append(title, stage, buttons);
    back.append(card);
    document.body.append(back);

    let crop: Crop = current ? { ...current } : { x: 0, y: 0, w: 1, h: 1 };
    const render = () => {
      Object.assign(box.style, {
        left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%`,
      });
      // Escurece só fora do recorte (furo no meio).
      const [l, t, r, b] = [crop.x, crop.y, crop.x + crop.w, crop.y + crop.h].map((v) => `${v * 100}%`);
      shade.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${l} ${t}, ${r} ${t}, ${r} ${b}, ${l} ${b}, ${l} ${t})`;
    };
    render();

    // Arrastar: dentro do retângulo move, nas alças redimensiona.
    let drag: { h: string; x: number; y: number; start: Crop } | null = null;
    box.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      box.setPointerCapture(e.pointerId);
      const h = (e.target as HTMLElement).dataset.h ?? "move";
      drag = { h, x: e.clientX, y: e.clientY, start: { ...crop } };
    });
    box.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const r = media.getBoundingClientRect();
      const dx = (e.clientX - drag.x) / r.width;
      const dy = (e.clientY - drag.y) / r.height;
      const s = drag.start;
      let { x, y, w, h } = s;
      if (drag.h === "move") {
        x = clamp(s.x + dx, 0, 1 - s.w);
        y = clamp(s.y + dy, 0, 1 - s.h);
      } else {
        if (drag.h.includes("w")) { x = clamp(s.x + dx, 0, s.x + s.w - MIN); w = s.x + s.w - x; }
        if (drag.h.includes("e")) w = clamp(s.w + dx, MIN, 1 - s.x);
        if (drag.h.includes("n")) { y = clamp(s.y + dy, 0, s.y + s.h - MIN); h = s.y + s.h - y; }
        if (drag.h.includes("s")) h = clamp(s.h + dy, MIN, 1 - s.y);
      }
      crop = { x, y, w, h };
      render();
    });
    box.addEventListener("pointerup", () => (drag = null));

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") done(null);
      else if (e.key === "Enter") done({ ...crop });
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    back.addEventListener("pointerdown", (e) => {
      if (e.target === back) done(null);
    });

    function done(result: CropResult) {
      window.removeEventListener("keydown", onKey, true);
      back.remove();
      // Recorte que pega a imagem toda é o mesmo que não recortar.
      if (result && result !== "reset" && result.x < 0.001 && result.y < 0.001 && result.w > 0.999 && result.h > 0.999) result = "reset";
      resolve(result);
    }
  });
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
