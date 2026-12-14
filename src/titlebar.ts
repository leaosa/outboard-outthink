/**
 * Barra de título interna. A janela não tem moldura do sistema; esta barra
 * faz o papel dela e pode ser ocultada pelo menu de contexto.
 */
import { getCurrentWindow } from "@tauri-apps/api/window";

export function setupTitlebar() {
  if (!("__TAURI_INTERNALS__" in window)) return; // fora do app (navegador de teste)
  const win = getCurrentWindow();
  const bar = document.createElement("div");
  bar.className = "titlebar";
  bar.setAttribute("data-tauri-drag-region", ""); // arrastar move; duplo clique maximiza

  const lights = document.createElement("div");
  lights.className = "traffic-lights";
  const button = (cls: string, title: string, glyph: string, run: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `light ${cls}`;
    b.title = title;
    b.textContent = glyph;
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      run();
    });
    return b;
  };
  lights.append(
    button("close", "Fechar", "×", () => void win.close()),
    button("min", "Minimizar", "−", () => void win.minimize()),
    button("max", "Maximizar", "+", () => void win.toggleMaximize()),
  );

  const title = document.createElement("span");
  title.className = "titlebar-title";
  title.textContent = document.title || "Outboard Outthink";
  title.setAttribute("data-tauri-drag-region", "");

  bar.append(lights, title);
  document.body.append(bar);

  // Sempre visível por padrão; o menu de contexto liga e desliga (fica salvo).
  // Oculta, sobra uma faixa fina e invisível no topo para ainda arrastar a janela.
  const strip = document.createElement("div");
  strip.className = "drag-strip";
  strip.setAttribute("data-tauri-drag-region", "");
  document.body.append(strip);
  applyTitlebar(titlebarVisible());

  // Cantos arredondados somem quando a janela está maximizada.
  const syncMaximized = async () => document.body.classList.toggle("maximized", await win.isMaximized());
  void syncMaximized();
  void win.onResized(() => void syncMaximized());
}

/** Nome do quadro na barra de título e na janela (• = alterações não salvas). */
export function setTitle(text: string) {
  document.title = text;
  const el = document.querySelector(".titlebar-title");
  if (el) el.textContent = text;
}

const KEY = "outboard.titlebar";

export function titlebarVisible() {
  return localStorage.getItem(KEY) !== "hidden";
}

export function setTitlebarVisible(visible: boolean) {
  localStorage.setItem(KEY, visible ? "shown" : "hidden");
  applyTitlebar(visible);
}

function applyTitlebar(visible: boolean) {
  document.body.classList.toggle("has-titlebar", visible);
}
