/**
 * Barra de ferramentas na lateral esquerda, com os mesmos ícones do menu.
 * Pode ser recolhida (a escolha fica salva); recolhida, sobra só um botão.
 */
import { nextGrid, type Board, type BrushType, type Tool } from "./board";
import { icon, type IconName } from "./icons";
import type { FontKind } from "./markdown";
import { setTitlebarVisible, titlebarVisible } from "./titlebar";
import type { Files } from "./files";

export const COLORS = ["#1e1e1e", "#e03131", "#f08c00", "#2f9e44", "#1971c2", "#9c36b5", "#ffd43b", "#ffffff"];
const KEY = "outboard.toolbar";

export function toolbarVisible() {
  return localStorage.getItem(KEY) !== "hidden";
}

export function setupToolbar(board: Board, files: Files, actions: { toggleInspector: () => void; showShortcuts: () => void }) {
  const bar = document.createElement("nav");
  bar.className = "toolbar";
  const reopen = button("expand", "Mostrar barra de ferramentas", () => setVisible(true));
  reopen.classList.add("toolbar-reopen");
  document.body.append(bar, reopen);

  const popover = document.createElement("div");
  popover.className = "toolbar-popover";
  popover.hidden = true;
  document.body.append(popover);
  window.addEventListener("pointerdown", (e) => {
    const t = e.target as Node;
    if (!popover.contains(t) && !(t instanceof Element && t.closest(".color-button"))) popover.hidden = true;
  });

  function setVisible(v: boolean) {
    localStorage.setItem(KEY, v ? "shown" : "hidden");
    render();
  }

  function render() {
    const s = board.settings;
    const visible = toolbarVisible();
    bar.hidden = !visible;
    reopen.hidden = visible;
    bar.replaceChildren();

    const tools: [Tool, IconName, string][] = [
      ["select", "select", "Selecionar (V)"],
      ["text", "text", "Texto (T)"],
      ["draw", "draw", "Desenho livre (D)"],
    ];
    group(tools.map(([t, ic, tip]) => button(ic, tip, () => board.setTool(t), s.tool === t)));

    // Opções da ferramenta atual: pincéis no desenho, fontes no texto.
    if (s.tool === "draw") {
      const brushes: [BrushType, string][] = [["caneta", "Caneta (1)"], ["marcador", "Marcador (2)"], ["marca-texto", "Marca-texto (3)"]];
      group(brushes.map(([b, tip]) => button(b, tip, () => board.update({ brush: b }), s.brush === b)));
    } else if (s.tool === "text") {
      const fonts: [FontKind, string][] = [["hand", "Fonte manuscrita"], ["normal", "Fonte normal"], ["code", "Fonte de código"]];
      group(fonts.map(([f, tip]) => button(f, tip, () => board.update({ font: f }), s.font === f)));
    }

    const color = document.createElement("button");
    color.type = "button";
    color.className = "tool-button color-button";
    color.title = "Cor e tamanho";
    const dot = document.createElement("span");
    dot.className = "color-dot";
    dot.style.background = s.color;
    dot.style.width = dot.style.height = `${Math.max(8, Math.min(20, 6 + s.size / 2))}px`;
    color.append(dot);
    color.addEventListener("click", () => openColor(color));
    group([color]);

    group([
      button("open", "Abrir quadro (Ctrl+O)", () => void files.open()),
      button("save", "Salvar (Ctrl+S)", () => void files.save()),
    ]);
    group([button("undo", "Desfazer (Ctrl+Z)", () => board.undo()), button("redo", "Refazer (Ctrl+Shift+Z)", () => board.redo())]);
    const wrap = button("wrap", "Quebra automática de texto (Q)", () => board.toggleWrap(), board.wrapOn, true);
    wrap.addEventListener("mousedown", (e) => e.preventDefault()); // não tira o foco do texto em edição
    group([
      wrap,
      button(s.grid === "dots" ? "dots" : s.grid === "lines" ? "grid" : "grid-off", "Grade: nenhuma, pontos, linhas (Shift+G)", () =>
        board.update({ grid: nextGrid(board.settings.grid) }), s.grid !== "off", true),
      button("tidy", "Organizar sozinho, em colunas (O)", () => board.toggleAuto(), board.auto, true),
      button("snap", "Snapping (G)", () => board.update({ snap: !board.settings.snap }), s.snap, true),
      button("link", "Prévia de links (L)", () => board.update({ linkPreview: !board.settings.linkPreview }), s.linkPreview, true),
      button("titlebar", "Barra de título", () => {
        setTitlebarVisible(!titlebarVisible());
        render();
      }, titlebarVisible(), true),
    ]);
    group([
      button("inspector", "Inspetor de arrasto (I)", actions.toggleInspector),
      button("keyboard", "Atalhos de teclado (?)", actions.showShortcuts),
    ]);
    group([button("collapse", "Ocultar barra de ferramentas", () => setVisible(false))]);
  }

  function group(buttons: HTMLElement[]) {
    const g = document.createElement("div");
    g.className = "toolbar-group";
    g.append(...buttons);
    bar.append(g);
  }

  function openColor(anchor: HTMLElement) {
    const s = board.settings;
    popover.replaceChildren();
    const swatches = document.createElement("div");
    swatches.className = "menu-row";
    for (const c of COLORS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "swatch-button" + (s.color === c ? " active" : "");
      b.style.background = c;
      b.title = c;
      b.addEventListener("click", () => {
        board.update({ color: c });
        board.restyleSelected({ color: c });
        openColor(anchor);
      });
      swatches.append(b);
    }
    const custom = document.createElement("input");
    custom.type = "color";
    custom.value = s.color;
    custom.title = "Outra cor";
    custom.addEventListener("input", () => board.update({ color: custom.value }));
    custom.addEventListener("change", () => board.restyleSelected({ color: custom.value }));
    swatches.append(custom);

    const label = document.createElement("div");
    label.className = "menu-section";
    label.textContent = `Tamanho: ${s.size}px`;
    const range = document.createElement("input");
    range.type = "range";
    range.min = "1";
    range.max = "48";
    range.value = String(s.size);
    range.addEventListener("input", () => {
      board.update({ size: Number(range.value) });
      label.textContent = `Tamanho: ${range.value}px`;
    });
    popover.append(swatches, label, range);
    popover.hidden = false;
    const r = anchor.getBoundingClientRect();
    popover.style.left = `${r.right + 10}px`;
    popover.style.top = `${Math.min(r.top, window.innerHeight - popover.offsetHeight - 12)}px`;
  }

  render();
  return render;
}

function button(ic: IconName, tip: string, run: () => void, active = false, toggle = false) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "tool-button" + (active ? (toggle ? " on" : " active") : "");
  if (toggle) b.setAttribute("aria-pressed", String(active));
  b.title = tip;
  b.setAttribute("aria-label", tip);
  b.append(icon(ic));
  b.addEventListener("click", run);
  return b;
}
