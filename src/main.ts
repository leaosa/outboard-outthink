import { Board, isTyping } from "./board";
import { loadFonts } from "./markdown";
import { setupMenu } from "./menu";
import { setupFiles } from "./files";
import { setupTitlebar } from "./titlebar";
import { checkForUpdate } from "./updates";
import { getPreview } from "./preview";
import { interpretDrop, readDrop, serializeReports, type DropContent, type DropReport } from "./drop";

await loadFonts(); // medir textos só depois que a fonte manuscrita carregar
const board = new Board(document.querySelector<HTMLDivElement>("#board")!);
const files = setupFiles(board);
const overlay = document.querySelector<HTMLDivElement>("#drop-overlay")!;
const inspector = document.querySelector<HTMLElement>("#inspector")!;
const list = document.querySelector<HTMLOListElement>("#drops")!;
const reports: DropReport[] = [];

/** Põe o cartão no quadro na hora e, se tiver link, completa com a prévia depois. */
async function placeCard(at: { x: number; y: number }, content: DropContent) {
  const group = await board.addCard(at, content);
  if (!group || !board.settings.linkPreview || content.urls.length === 0) return;
  const previews = (await Promise.all(content.urls.slice(0, 3).map(getPreview))).filter((p) => p !== null);
  if (previews.length) await board.updateCard(group, { ...content, previews });
}

// Sem isto o navegador interno abriria o arquivo arrastado em vez de soltar no quadro.
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  e.preventDefault();
  dragDepth++;
  overlay.classList.add("visible");
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) overlay.classList.remove("visible");
});
window.addEventListener("dragover", (e) => {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  overlay.classList.remove("visible");
  if (!e.dataTransfer) return;

  // Arquivo .board arrastado: abre o quadro em vez de virar cartão.
  const board_ = Array.from(e.dataTransfer.files).find((f) => /\.board$/i.test(f.name));
  if (board_) return void files.openDropped(board_);

  const report = readDrop(e.dataTransfer, "arrasto");
  reports.push(report);
  renderReport(report);
  void placeCard(board.toBoard(e.clientX, e.clientY), interpretDrop(report));
});

// Colar (Ctrl+V) usa o mesmo caminho do arrasto: os dados chegam no mesmo formato.
let lastPointer = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
window.addEventListener("pointermove", (e) => (lastPointer = { x: e.clientX, y: e.clientY }));
window.addEventListener("paste", (e) => {
  if (isTyping(e.target)) return; // colar em campo de texto
  if (!e.clipboardData) return;
  e.preventDefault();
  const report = readDrop(e.clipboardData, "colar");
  reports.push(report);
  renderReport(report);
  void placeCard(board.toBoard(lastPointer.x, lastPointer.y), interpretDrop(report));
});

// Copiar (Ctrl+C) o cartão selecionado: texto, links e imagem.
window.addEventListener("copy", (e) => {
  if (isTyping(e.target) || (e.target instanceof Element && e.target.closest(".inspector"))) return;
  const data = board.selectedForClipboard();
  if (!data || !e.clipboardData) return;
  e.preventDefault();
  e.clipboardData.setData("text/plain", data.text);
  e.clipboardData.setData("text/html", data.html);
  // Imagem como PNG de verdade, para colar em outros apps (WhatsApp, editores).
  void data.png.then(async (blob) => {
    if (!blob || typeof ClipboardItem === "undefined") return;
    try {
      const item: Record<string, Blob> = { "image/png": blob, "text/html": new Blob([data.html], { type: "text/html" }) };
      if (data.text) item["text/plain"] = new Blob([data.text], { type: "text/plain" });
      await navigator.clipboard.write([new ClipboardItem(item)]);
    } catch {
      // Sem suporte a imagem na área de transferência: fica o texto e o HTML.
    }
  });
});

setupTitlebar();
setupMenu(board, files, () => inspector.classList.toggle("hidden"));
document.querySelector("#clear-report")!.addEventListener("click", () => {
  reports.length = 0;
  list.replaceChildren();
});
document.querySelector<HTMLButtonElement>("#copy-report")!.addEventListener("click", async (e) => {
  const btn = e.currentTarget as HTMLButtonElement;
  try {
    await navigator.clipboard.writeText(serializeReports(reports));
    btn.textContent = "Copiado!";
  } catch {
    btn.textContent = "Falhou ao copiar";
  }
  setTimeout(() => (btn.textContent = "Copiar relatório"), 1500);
});

function renderReport(r: DropReport) {
  const li = document.createElement("li");
  const head = document.createElement("div");
  head.textContent = `${new Date(r.at).toLocaleTimeString()} · ${r.source} · ${r.types.length} formato(s), ${r.files.length} arquivo(s)`;
  li.append(head);

  for (const t of r.types) {
    const d = document.createElement("details");
    const s = document.createElement("summary");
    s.textContent = `${t.type} (${t.value.length} caracteres)`;
    const pre = document.createElement("pre");
    pre.textContent = t.value;
    d.append(s, pre);
    li.append(d);
  }

  for (const f of r.files) {
    const div = document.createElement("div");
    div.textContent = `Arquivo: ${f.name} · ${f.type || "tipo desconhecido"} · ${(f.size / 1024).toFixed(1)} KB`;
    li.append(div);
    if (f.objectUrl) {
      const img = document.createElement("img");
      img.src = f.objectUrl;
      li.append(img);
    }
  }

  list.prepend(li);
}

void checkForUpdate();
document.querySelector("#close-inspector")!.addEventListener("click", () => inspector.classList.add("hidden"));
