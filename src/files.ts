/**
 * Novo, abrir (também arrastando um .board para a janela), salvar e salvar como. No app, os arquivos vão direto para o
 * disco (gravação atômica feita no Rust); no navegador, baixa e escolhe arquivo.
 *
 * A sessão é guardada sozinha na pasta de dados do app (como o Excalidraw faz
 * no navegador): fechar e abrir o app traz o quadro de volta, salvo ou não.
 */
import type { Board } from "./board";
import { externalize, internalize, pack, unpack, type BoardDoc, type Media } from "./format";
import { setTitle } from "./titlebar";

const inTauri = "__TAURI_INTERNALS__" in window;
const SESSION_FILE = "session.json";

interface State {
  path: string | null;
  dirty: boolean;
}

export interface Files {
  newBoard(): Promise<void>;
  open(path?: string): Promise<void>;
  openDropped(file: File): Promise<void>;
  save(): Promise<boolean>;
  saveAs(): Promise<boolean>;
}

export function setupFiles(board: Board): Files {
  const state: State = { path: null, dirty: false };
  let loading = false;

  let droppedName = "";
  const name = () => (state.path ? state.path.split(/[\\/]/).pop()!.replace(/\.board$/i, "") : droppedName || "Sem título");
  const render = () => setTitle(`${state.dirty ? "• " : ""}${name()} — Outboard Outthink`);

  board.onEdit = () => {
    if (loading) return;
    state.dirty = true;
    render();
    scheduleSession();
  };

  async function serialize(withSession = false) {
    const media: Media = new Map();
    const doc = await externalize(board.toDoc(), media, toWebp);
    return pack(doc, media, withSession ? { [SESSION_FILE]: { ...state } } : {});
  }

  async function load(bytes: Uint8Array) {
    const { doc, media, newer, extra } = unpack(bytes);
    loading = true;
    try {
      await board.loadDoc(internalize<BoardDoc>(doc, media));
    } finally {
      loading = false;
    }
    if (newer) {
      toast("Este quadro foi feito numa versão mais nova do app. O que esta versão não mostra fica guardado e não se perde ao salvar.");
    }
    return extra;
  }

  // ---------- disco ----------

  async function writeFile(path: string, bytes: Uint8Array) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("write_board", bytes, { headers: { "x-path": encodeURIComponent(path) } });
  }

  async function readFile(path: string) {
    const { invoke } = await import("@tauri-apps/api/core");
    return new Uint8Array(await invoke<ArrayBuffer>("read_board", { path }));
  }

  const filters = [{ name: "Quadro do Outboard Outthink", extensions: ["board"] }];

  async function pickSavePath() {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = await save({ filters, defaultPath: `${name()}.board` });
    if (!path) return null;
    return /\.board$/i.test(path) ? path : `${path}.board`;
  }

  // ---------- sessão (salva sozinha) ----------

  let sessionTimer = 0;
  function scheduleSession() {
    if (!inTauri) return;
    clearTimeout(sessionTimer);
    sessionTimer = window.setTimeout(() => void writeSession(), 1500);
  }
  async function writeSession() {
    clearTimeout(sessionTimer);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("write_session", await serialize(true));
    } catch (e) {
      console.warn("sessão não salva", e);
    }
  }

  // ---------- ações ----------

  /** Antes de trocar de quadro: oferece salvar o que mudou. */
  async function canLeave() {
    if (!state.dirty) return true;
    const answer = await ask(`Salvar as alterações em "${name()}"?`, ["Salvar", "Não salvar", "Cancelar"]);
    if (answer === 0) return save();
    return answer === 1;
  }

  async function newBoard() {
    if (!(await canLeave())) return;
    loading = true;
    await board.loadDoc({ format: "outboard-outthink", formatVersion: 1, items: [] });
    loading = false;
    Object.assign(state, { path: null, dirty: false });
    droppedName = "";
    render();
    void writeSession();
  }

  async function open(path?: string) {
    if (!(await canLeave())) return;
    try {
      let bytes: Uint8Array;
      if (inTauri) {
        if (!path) {
          const { open: pick } = await import("@tauri-apps/plugin-dialog");
          const chosen = await pick({ filters, multiple: false, directory: false });
          if (!chosen) return;
          path = chosen;
        }
        bytes = await readFile(path);
      } else {
        const file = await pickBrowserFile();
        if (!file) return;
        path = file.name;
        bytes = new Uint8Array(await file.arrayBuffer());
      }
      await load(bytes);
      Object.assign(state, { path, dirty: false });
      render();
      void writeSession();
    } catch (e) {
      toast(`Não deu para abrir: ${message(e)}`);
    }
  }

  /** Um .board arrastado para a janela. Sem o caminho, o Ctrl+S pergunta onde salvar. */
  async function openDropped(file: File) {
    if (!(await canLeave())) return;
    try {
      await load(new Uint8Array(await file.arrayBuffer()));
      Object.assign(state, { path: null, dirty: false });
      droppedName = file.name.replace(/\.board$/i, "");
      render();
      void writeSession();
    } catch (e) {
      toast(`Não deu para abrir: ${message(e)}`);
    }
  }

  async function save(): Promise<boolean> {
    if (!state.path || !inTauri) return saveAs();
    return saveTo(state.path);
  }

  async function saveAs(): Promise<boolean> {
    if (!inTauri) {
      download(await serialize(), `${name()}.board`);
      state.dirty = false;
      render();
      return true;
    }
    const path = await pickSavePath();
    return path ? saveTo(path) : false;
  }

  async function saveTo(path: string) {
    try {
      await writeFile(path, await serialize());
      Object.assign(state, { path, dirty: false });
      droppedName = "";
      render();
      toast("Salvo", 1200);
      void writeSession();
      return true;
    } catch (e) {
      toast(`Não deu para salvar: ${message(e)}`);
      return false;
    }
  }

  // ---------- início ----------

  render();
  void (async () => {
    if (!inTauri) return;
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      const extra = await load(new Uint8Array(await invoke<ArrayBuffer>("read_session")));
      const saved = extra[SESSION_FILE] as Partial<State> | undefined;
      Object.assign(state, { path: saved?.path ?? null, dirty: !!saved?.dirty });
      render();
    } catch {
      // primeira vez ou sessão ilegível: quadro vazio
    }
    // Duplo clique num .board: o app abre com ele.
    const file = await invoke<string | null>("startup_file");
    if (file) await open(file);
    const { listen } = await import("@tauri-apps/api/event");
    await listen<string>("open-file", (e) => void open(e.payload));
    // Fechar a janela: grava a sessão antes, para nada se perder.
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const win = getCurrentWindow();
    await win.onCloseRequested(async (e) => {
      e.preventDefault();
      await writeSession();
      await win.destroy();
    });
  })();

  return { newBoard, open, openDropped, save, saveAs };
}

/** Fotos (PNG/JPEG sem animação) viram WebP quando fica menor. */
async function toWebp(bytes: Uint8Array, mime: string) {
  if (mime !== "image/png" && mime !== "image/jpeg") return null;
  if (mime === "image/png" && isApng(bytes)) return null;
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.9 });
  if (blob.type !== "image/webp") return null; // sistema sem codificador WebP
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: "image/webp" };
}

function isApng(bytes: Uint8Array) {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
  const actl = head.indexOf("acTL");
  return actl !== -1 && (head.indexOf("IDAT") === -1 || actl < head.indexOf("IDAT"));
}

function message(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

function download(bytes: Uint8Array, filename: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/x-outboard-board" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function pickBrowserFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".board";
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

/** Pergunta dentro do app (sem janela do sistema). Devolve o índice do botão, ou -1. */
export function ask(text: string, buttons: string[]): Promise<number> {
  return new Promise((resolve) => {
    const back = document.createElement("div");
    back.className = "shortcuts";
    const card = document.createElement("div");
    card.className = "shortcuts-card ask-card";
    const p = document.createElement("p");
    p.textContent = text;
    const row = document.createElement("div");
    row.className = "ask-buttons";
    const done = (i: number) => {
      back.remove();
      window.removeEventListener("keydown", onKey, true);
      resolve(i);
    };
    buttons.forEach((label, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      if (i === 0) b.className = "primary";
      b.addEventListener("click", () => done(i));
      row.append(b);
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        done(-1);
      }
    };
    window.addEventListener("keydown", onKey, true);
    card.append(p, row);
    back.append(card);
    document.body.append(back);
    (row.firstElementChild as HTMLButtonElement).focus();
  });
}

let toastTimer = 0;
export function toast(text: string, ms = 5000) {
  let el = document.querySelector<HTMLDivElement>(".toast");
  if (!el) {
    el = document.createElement("div");
    el.className = "toast";
    document.body.append(el);
  }
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el!.hidden = true), ms);
}
