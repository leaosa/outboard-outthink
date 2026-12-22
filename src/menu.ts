/**
 * Menu de contexto (clique direito) e atalhos de teclado.
 * Todas as opções ficam aqui para a interface do quadro continuar limpa.
 */
import { checkForUpdate } from "./updates";
import { setTitlebarVisible, titlebarVisible } from "./titlebar";
import { GRID_SIZES, isTyping, nextGrid, type Board, type BrushType, type GridStyle, type Tool } from "./board";
import type { FontKind } from "./markdown";
import { icon, type IconName } from "./icons";
import { COLORS, setupToolbar, toolbarVisible } from "./toolbar";
import { openLink } from "./preview";
import type { Files } from "./files";


interface Shortcut {
  keys: string;
  label: string;
}

/** Lista única usada pelo menu, pela janela de atalhos e pelo tratamento de teclas. */
export const SHORTCUTS: Shortcut[] = [
  { keys: "Ctrl+S", label: "Salvar o quadro" },
  { keys: "Ctrl+Shift+S", label: "Salvar como" },
  { keys: "Ctrl+O", label: "Abrir um quadro (.board)" },
  { keys: "Ctrl+N", label: "Quadro novo" },
  { keys: "Ctrl+W", label: "Fechar o app (o quadro aberto fica guardado)" },
  { keys: "V", label: "Ferramenta: selecionar e mover" },
  { keys: "T", label: "Ferramenta: texto" },
  { keys: "D", label: "Ferramenta: desenho livre" },
  { keys: "1 / 2 / 3", label: "Pincel: caneta, marcador, marca-texto" },
  { keys: "[ / ]", label: "Diminuir / aumentar o pincel" },
  { keys: "Q", label: "Quebra automática do texto selecionado ou dos novos" },
  { keys: "O", label: "Organizar sozinho, em colunas" },
  { keys: "G", label: "Ligar ou desligar o snapping" },
  { keys: "Shift+G", label: "Grade: nenhuma, pontos, linhas" },
  { keys: "Ctrl+Z", label: "Desfazer" },
  { keys: "Ctrl+Shift+Z / Ctrl+Y", label: "Refazer" },
  { keys: "Ctrl+C", label: "Copiar o item selecionado" },
  { keys: "Ctrl+V", label: "Colar no quadro" },
  { keys: "Delete", label: "Apagar o item selecionado" },
  { keys: "Ctrl+Shift+↑ / ↓", label: "Trazer para frente / enviar para trás" },
  { keys: "Duplo clique", label: "Editar um texto / recortar uma imagem" },
  { keys: "Ctrl+clique", label: "Abrir um link no navegador" },
  { keys: "Clique fora / Ctrl+Enter / Esc", label: "Terminar de editar o texto" },
  { keys: "Espaço + arrastar", label: "Mover o quadro com qualquer ferramenta" },
  { keys: "Roda do mouse", label: "Zoom" },
  { keys: "Ctrl+ / Ctrl−", label: "Aumentar / diminuir o zoom" },
  { keys: "Ctrl+0", label: "Zoom em 100%" },
  { keys: "L", label: "Ligar ou desligar a prévia de links" },
  { keys: "I", label: "Mostrar ou esconder o inspetor de arrasto" },
  { keys: "?", label: "Esta lista de atalhos" },
];

export function setupMenu(board: Board, files: Files, toggleInspector: () => void) {
  const menu = document.createElement("div");
  menu.className = "context-menu";
  menu.hidden = true;
  document.body.append(menu);

  const status = document.createElement("div");
  status.className = "status-pill";
  document.body.append(status);

  const close = () => (menu.hidden = true);
  window.addEventListener("pointerdown", (e) => {
    if (!menu.contains(e.target as Node)) close();
  });
  window.addEventListener("blur", close);

  const toolNames: Record<Tool, string> = { select: "Selecionar", text: "Texto", draw: "Desenho" };
  const brushNames: Record<BrushType, string> = { caneta: "Caneta", marcador: "Marcador", "marca-texto": "Marca-texto" };

  const renderStatus = () => {
    const s = board.settings;
    const extra = s.tool === "draw" ? ` · ${brushNames[s.brush]} ${s.size}px` : "";
    status.innerHTML = "";
    const dot = document.createElement("span");
    dot.className = "swatch";
    dot.style.background = s.color;
    status.append(icon(s.tool === "draw" ? s.brush : s.tool), dot, `${toolNames[s.tool]}${extra}${board.auto ? " · organizando sozinho" : ""}${s.snap ? " · snapping" : ""} · clique direito para opções`);
  };
  const renderToolbar = setupToolbar(board, files, { toggleInspector, showShortcuts: () => showShortcuts() });
  board.onChange = () => {
    renderStatus();
    renderToolbar();
  };
  renderStatus();

  window.addEventListener("contextmenu", (e) => {
    if (isTyping(e.target) || (e.target instanceof Element && e.target.closest(".inspector"))) return;
    e.preventDefault();
    const item = board.selectAt(e.clientX, e.clientY);
    build(item !== null);
    menu.hidden = false;
    // Mantém o menu dentro da janela.
    const { width, height } = menu.getBoundingClientRect();
    // Janela baixa: o menu fica com a altura da janela e o resto aparece rolando.
    menu.scrollTop = 0;
    requestAnimationFrame(updateMore);
    menu.style.left = `${Math.max(8, Math.min(e.clientX, window.innerWidth - width - 8))}px`;
    const minTop = document.body.classList.contains("has-titlebar") ? 46 : 8; // abaixo da barra de título
    menu.style.top = `${Math.max(minTop, Math.min(e.clientY, window.innerHeight - height - 8))}px`;
  });

  function build(onItem: boolean) {
    menu.replaceChildren();
    const s = board.settings;

    if (onItem) {
      const links = board.selectedLinks();
      if (links.length) action(links.length > 1 ? "Abrir o primeiro link" : "Abrir link", "Ctrl+clique", () => void openLink(links[0]).catch(() => {}), "link");
      if (board.canRefreshPreview()) action("Atualizar prévia do link", "", () => void board.refreshSelectedPreview(), "update");
      action("Copiar", "Ctrl+C", () => document.execCommand("copy"), "copy");
      action("Trazer para frente", "Ctrl+Shift+↑", () => board.bringToFront(), "front");
      action("Enviar para trás", "Ctrl+Shift+↓", () => board.sendToBack(), "back");
      action("Apagar", "Delete", () => board.deleteSelected(), "trash");
      separator();
    }

    const fileRow = document.createElement("div");
    fileRow.className = "menu-row file-row";
    const fileChip = (label: string, keys: string, ic: IconName, run: () => void) => chip(label, false, run, keys, ic);
    fileRow.append(
      fileChip("Novo", "Ctrl+N", "new", () => void files.newBoard()),
      fileChip("Abrir", "Ctrl+O", "open", () => void files.open()),
      fileChip("Salvar", "Ctrl+S", "save", () => void files.save()),
      fileChip("Salvar como", "Ctrl+Shift+S", "save-as", () => void files.saveAs()),
    );
    section("Arquivo", "save");
    menu.append(fileRow);
    separator();

    section("Ferramenta", "select");
    row(
      (["select", "text", "draw"] as Tool[]).map((t) =>
        chip(toolNames[t], s.tool === t, () => board.setTool(t), t === "select" ? "V" : t === "text" ? "T" : "D", t),
      ),
    );

    section("Pincel", "draw");
    row(
      (["caneta", "marcador", "marca-texto"] as BrushType[]).map((b, i) =>
        chip(brushNames[b], s.brush === b, () => board.update({ brush: b }), String(i + 1), b),
      ),
    );

    section("Fonte", "text");
    const fontNames: Record<FontKind, string> = { hand: "Manuscrita", normal: "Normal", code: "Código" };
    row(
      (["hand", "normal", "code"] as FontKind[]).map((f) =>
        chip(fontNames[f], s.font === f, () => {
          board.update({ font: f });
          board.restyleSelected({ font: f });
        }, "", f),
      ),
    );

    toggle(board.wrapsSelection ? "Quebra automática de texto" : "Quebra em textos novos", "Q", board.wrapOn, () => board.toggleWrap(), "wrap");

    const sizeLabel = section(`Tamanho: ${s.size}px`, "size");
    const range = document.createElement("input");
    range.type = "range";
    range.min = "1";
    range.max = "48";
    range.value = String(s.size);
    range.addEventListener("input", () => {
      board.update({ size: Number(range.value) });
      sizeLabel.textContent = `Tamanho: ${range.value}px`;
    });
    menu.append(range);

    section("Cor", "color");
    const colors = document.createElement("div");
    colors.className = "menu-row";
    for (const c of COLORS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "swatch-button" + (s.color === c ? " active" : "");
      b.style.background = c;
      b.title = c;
      b.addEventListener("click", () => {
        board.update({ color: c });
        board.restyleSelected({ color: c });
        build(onItem);
      });
      colors.append(b);
    }
    const custom = document.createElement("input");
    custom.type = "color";
    custom.value = s.color;
    custom.title = "Outra cor";
    custom.addEventListener("input", () => board.update({ color: custom.value }));
    custom.addEventListener("change", () => board.restyleSelected({ color: custom.value }));
    colors.append(custom);
    menu.append(colors);

    section(`Zoom: ${Math.round(board.zoom * 100)}%`, "zoom");
    row([
      chip("Diminuir", false, () => board.zoomStep(-1), "Ctrl−", "zoom-out"),
      chip("100%", Math.abs(board.zoom - 1) < 0.001, () => board.zoomTo(1), "Ctrl+0"),
      chip("Aumentar", false, () => board.zoomStep(1), "Ctrl+", "zoom"),
    ]);

    section("Grade", "grid");
    const gridNames: [GridStyle, string, IconName][] = [["off", "Nenhuma", "grid-off"], ["dots", "Pontos", "dots"], ["lines", "Linhas", "grid"]];
    row(gridNames.map(([g, label, ic]) => chip(label, s.grid === g, () => board.update({ grid: g }), "Shift+G", ic)));
    row(GRID_SIZES.map((n) => chip(`${n}px`, s.gridSize === n, () => board.update({ gridSize: n, grid: s.grid === "off" ? "dots" : s.grid }), "")));

    separator();
    action("Desfazer", "Ctrl+Z", () => board.undo(), "undo");
    action("Refazer", "Ctrl+Shift+Z", () => board.redo(), "redo");
    toggle("Barra de título", "", titlebarVisible(), () => {
      setTitlebarVisible(!titlebarVisible());
      renderToolbar();
    }, "titlebar");
    toggle("Barra de ferramentas", "", toolbarVisible(), () => {
      localStorage.setItem("outboard.toolbar", toolbarVisible() ? "hidden" : "shown");
      renderToolbar();
    }, "collapse");
    toggle("Organizar sozinho", "O", board.auto, () => board.toggleAuto(), "tidy");
    toggle("Snapping", "G", s.snap, () => board.update({ snap: !board.settings.snap }), "snap");
    toggle("Prévia de links", "L", s.linkPreview, () =>
      board.update({ linkPreview: !board.settings.linkPreview }), "link",
    );
    action("Inspetor de arrasto", "I", toggleInspector, "inspector");
    action("Atalhos de teclado", "?", showShortcuts, "keyboard");
    action("Procurar atualizações", "", () => void checkForUpdate(true), "update");

    // Indicador de "tem mais embaixo": fica preso no pé do menu enquanto houver rolagem.
    const more = document.createElement("button");
    more.type = "button";
    more.className = "menu-more";
    more.title = "Mais opções abaixo";
    more.setAttribute("aria-label", "Mais opções abaixo");
    more.append(icon("chevron-down"));
    more.addEventListener("click", () => menu.scrollBy({ top: menu.clientHeight * 0.7, behavior: "smooth" }));
    menu.append(more);
  }

  /** Mostra a setinha só quando ainda há itens escondidos embaixo. */
  function updateMore() {
    const hidden = menu.scrollHeight - menu.scrollTop - menu.clientHeight > 4;
    menu.classList.toggle("has-more", hidden);
  }
  menu.addEventListener("scroll", updateMore, { passive: true });
  window.addEventListener("resize", () => !menu.hidden && updateMore());

  function section(text: string, ic?: IconName) {
    const el = document.createElement("div");
    el.className = "menu-section";
    if (ic) el.append(icon(ic));
    const t = document.createElement("span");
    t.textContent = text;
    el.append(t);
    menu.append(el);
    return t;
  }
  function separator() {
    menu.append(document.createElement("hr"));
  }
  function row(children: HTMLElement[]) {
    const el = document.createElement("div");
    el.className = "menu-row";
    el.append(...children);
    menu.append(el);
  }
  function chip(label: string, active: boolean, run: () => void, key: string, ic?: IconName) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (active ? " active" : "");
    if (ic) b.append(icon(ic));
    b.append(label);
    if (key) b.title = `Atalho: ${key}`;
    b.addEventListener("click", () => {
      run();
      close();
    });
    return b;
  }
  function action(label: string, keys: string, run: () => void, ic?: IconName) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "menu-item";
    const l = document.createElement("span");
    l.className = "menu-label";
    if (ic) l.append(icon(ic));
    l.append(label);
    b.append(l);
    if (keys) {
      const k = document.createElement("kbd");
      k.textContent = keys;
      b.append(k);
    }
    b.addEventListener("click", () => {
      close();
      run();
    });
    menu.append(b);
  }
  function toggle(label: string, keys: string, on: boolean, run: () => void, ic?: IconName) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "menu-item";
    b.setAttribute("role", "switch");
    b.setAttribute("aria-checked", String(on));
    const l = document.createElement("span");
    l.className = "menu-label";
    if (ic) l.append(icon(ic));
    l.append(label);
    const right = document.createElement("span");
    right.className = "menu-right";
    if (keys) {
      const k = document.createElement("kbd");
      k.textContent = keys;
      right.append(k);
    }
    const sw = document.createElement("span");
    sw.className = "switch" + (on ? " on" : "");
    right.append(sw);
    b.append(l, right);
    b.addEventListener("click", () => {
      run();
      const now = sw.classList.toggle("on"); // o menu continua aberto para ver o switch mudar
      b.setAttribute("aria-checked", String(now));
    });
    menu.append(b);
  }


  // ---------- janela de atalhos ----------
  const dialog = document.createElement("div");
  dialog.className = "shortcuts";
  dialog.hidden = true;
  const card = document.createElement("div");
  card.className = "shortcuts-card";
  const title = document.createElement("strong");
  title.textContent = "Atalhos de teclado";
  const table = document.createElement("table");
  for (const s of SHORTCUTS) {
    const tr = table.insertRow();
    const k = document.createElement("kbd");
    k.textContent = s.keys;
    tr.insertCell().append(k);
    tr.insertCell().textContent = s.label;
  }
  const ok = document.createElement("button");
  ok.type = "button";
  ok.textContent = "Fechar";
  ok.addEventListener("click", () => (dialog.hidden = true));
  card.append(title, table, ok);
  dialog.append(card);
  dialog.addEventListener("pointerdown", (e) => {
    if (e.target === dialog) dialog.hidden = true;
  });
  document.body.append(dialog);
  function showShortcuts() {
    dialog.hidden = false;
  }

  // ---------- teclas ----------
  window.addEventListener("keydown", (e) => {
    if (isTyping(e.target)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.key === "Escape") {
      close();
      dialog.hidden = true;
      board.select(null);
      return;
    }
    const key = e.key.toLowerCase();
    if (ctrl && key === "z" && !e.shiftKey) return void (e.preventDefault(), board.undo());
    if (ctrl && ((key === "z" && e.shiftKey) || key === "y")) return void (e.preventDefault(), board.redo());
    if (ctrl && key === "s") return void (e.preventDefault(), e.shiftKey ? files.saveAs() : files.save());
    // Zoom do quadro (e não da página inteira, que é o padrão do navegador).
    if (ctrl && (e.key === "=" || e.key === "+")) return void (e.preventDefault(), board.zoomStep(1));
    if (ctrl && (e.key === "-" || e.key === "_")) return void (e.preventDefault(), board.zoomStep(-1));
    if (ctrl && e.key === "0") return void (e.preventDefault(), board.zoomTo(1));
    if (ctrl && key === "w") {
      e.preventDefault();
      if ("__TAURI_INTERNALS__" in window) void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().close());
      return;
    }
    if (ctrl && key === "o") return void (e.preventDefault(), files.open());
    if (ctrl && key === "n") return void (e.preventDefault(), files.newBoard());
    if (ctrl && e.shiftKey && e.key === "ArrowUp") return void board.bringToFront();
    if (ctrl && e.shiftKey && e.key === "ArrowDown") return void board.sendToBack();
    if (ctrl || e.altKey) return; // Ctrl+C / Ctrl+V ficam com os eventos copy e paste
    const brushes: BrushType[] = ["caneta", "marcador", "marca-texto"];
    switch (e.key) {
      case "Delete":
      case "Backspace":
        board.deleteSelected();
        break;
      case "v": case "V": board.setTool("select"); break;
      case "t": case "T": board.setTool("text"); break;
      case "d": case "D": board.setTool("draw"); break;
      case "1": case "2": case "3": board.update({ brush: brushes[Number(e.key) - 1] }); break;
      case "[": board.update({ size: Math.max(1, board.settings.size - 1) }); break;
      case "]": board.update({ size: Math.min(48, board.settings.size + 1) }); break;
      case "q": case "Q": board.toggleWrap(); break;
      case "o": case "O": board.toggleAuto(); break;
      case "g": board.update({ snap: !board.settings.snap }); break;
      case "G": board.update({ grid: nextGrid(board.settings.grid) }); break;
      case "i": case "I": toggleInspector(); break;
      case "l": case "L": board.update({ linkPreview: !board.settings.linkPreview }); break;
      case "?": showShortcuts(); break;
      default: return;
    }
    e.preventDefault();
  });
}
