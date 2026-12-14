import { Board } from "./board";
import { interpretDrop, readDrop, serializeReports, type DropReport } from "./drop";

const board = new Board(document.querySelector<HTMLDivElement>("#board")!);
const overlay = document.querySelector<HTMLDivElement>("#drop-overlay")!;
const inspector = document.querySelector<HTMLElement>("#inspector")!;
const list = document.querySelector<HTMLOListElement>("#drops")!;
const reports: DropReport[] = [];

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

  const report = readDrop(e.dataTransfer, "arrasto");
  reports.push(report);
  renderReport(report);
  void board.addCard(board.toBoard(e.clientX, e.clientY), interpretDrop(report));
});

// Colar (Ctrl+V) usa o mesmo caminho do arrasto: os dados chegam no mesmo formato.
let lastPointer = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
window.addEventListener("pointermove", (e) => (lastPointer = { x: e.clientX, y: e.clientY }));
window.addEventListener("paste", (e) => {
  const target = e.target as HTMLElement | null;
  if (target?.closest("input, textarea, [contenteditable]")) return; // colar em campo de texto
  if (!e.clipboardData) return;
  e.preventDefault();
  const report = readDrop(e.clipboardData, "colar");
  reports.push(report);
  renderReport(report);
  void board.addCard(board.toBoard(lastPointer.x, lastPointer.y), interpretDrop(report));
});

document.querySelector("#toggle-inspector")!.addEventListener("click", () => {
  inspector.classList.toggle("hidden");
});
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
