/**
 * Barra de título interna. A janela não tem moldura do sistema; esta barra
 * fica escondida e aparece quando o mouse chega no topo da janela.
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
  title.textContent = "Outboard Outthink";
  title.setAttribute("data-tauri-drag-region", "");

  bar.append(lights, title);
  document.body.append(bar);

  // Mostra a barra perto do topo e esconde ao sair dela.
  let hideTimer = 0;
  const show = () => {
    clearTimeout(hideTimer);
    bar.classList.add("visible");
  };
  const hide = () => {
    hideTimer = window.setTimeout(() => bar.classList.remove("visible"), 400);
  };
  window.addEventListener("pointermove", (e) => {
    if (e.clientY <= 10) show();
    else if (!bar.contains(e.target as Node)) hide();
  });
  document.documentElement.addEventListener("pointerleave", hide);

  // Cantos arredondados somem quando a janela está maximizada.
  const syncMaximized = async () => document.body.classList.toggle("maximized", await win.isMaximized());
  void syncMaximized();
  void win.onResized(() => void syncMaximized());
}
