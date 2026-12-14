/**
 * Leitura de arrastos (drag and drop) e de colagens (Ctrl+V) vindos de outros
 * apps, como o WhatsApp. Os dois entregam um DataTransfer com os mesmos formatos.
 *
 * Um arrasto pode trazer vários formatos ao mesmo tempo (texto puro, HTML,
 * lista de links, arquivos). `readDrop` captura todos eles sem perder nada,
 * e `interpretDrop` junta tudo em um único conteúdo: texto, links e imagens.
 */
import type { LinkPreview } from "./preview";

export interface DropFile {
  name: string;
  type: string;
  size: number;
  /** URL local (blob:) para mostrar a imagem no app. */
  objectUrl?: string;
}

export interface DropReport {
  at: string;
  source: "arrasto" | "colar";
  types: { type: string; value: string }[];
  files: DropFile[];
  /** Itens de DataTransfer.items, que às vezes trazem formatos extras. */
  items: { kind: string; type: string }[];
}

export interface DropContent {
  text: string;
  urls: string[];
  images: { src: string; name?: string }[];
  /** Prévias dos links, preenchidas depois que a página responde. */
  previews?: LinkPreview[];
}

export function readDrop(dt: DataTransfer, source: DropReport["source"]): DropReport {
  const types: DropReport["types"] = [];
  for (const type of Array.from(dt.types)) {
    if (type === "Files") continue;
    let value = "";
    try {
      value = dt.getData(type);
    } catch {
      value = "(não foi possível ler este formato)";
    }
    types.push({ type, value });
  }

  const files: DropFile[] = Array.from(dt.files).map((f) => ({
    name: f.name,
    type: f.type,
    size: f.size,
    objectUrl: f.type.startsWith("image/") ? URL.createObjectURL(f) : undefined,
  }));

  const items = Array.from(dt.items).map((i) => ({ kind: i.kind, type: i.type }));

  return { at: new Date().toISOString(), source, types, files, items };
}

const URL_RE = /\bhttps?:\/\/[^\s<>"')]+/gi;

/** Valores que são imagens embutidas (data:), não texto nem link de verdade. */
const isDataUrl = (v: string) => /^\s*data:/i.test(v);

export function interpretDrop(report: DropReport): DropContent {
  const get = (t: string) => report.types.find((x) => x.type === t)?.value ?? "";
  const html = get("text/html");
  // O WhatsApp manda a própria imagem em base64 como "texto" e como "link".
  const plain = isDataUrl(get("text/plain")) ? "" : get("text/plain");
  const uriList = isDataUrl(get("text/uri-list")) ? "" : get("text/uri-list");

  const urls = new Set<string>();
  const images: DropContent["images"] = [];
  let text = plain;

  // Arquivos de imagem têm prioridade: são a imagem original, sem duplicar.
  for (const f of report.files) {
    if (f.objectUrl) images.push({ src: f.objectUrl, name: f.name });
  }

  if (html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("a[href]").forEach((a) => {
      const href = a.getAttribute("href") ?? "";
      if (/^https?:/i.test(href)) urls.add(href);
    });
    if (images.length === 0) {
      const seen = new Set<string>();
      doc.querySelectorAll("img[src]").forEach((img) => {
        const src = img.getAttribute("src") ?? "";
        // Imagens blob: de outro app não carregam aqui, então ficam só no relatório.
        if ((src.startsWith("data:image/") || /^https?:/i.test(src)) && !seen.has(src)) {
          seen.add(src);
          images.push({ src });
        }
      });
    }
    if (!text) text = doc.body.innerText ?? doc.body.textContent ?? "";
  }

  uriList
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith("#"))
    .forEach((u) => {
      if (/^https?:/i.test(u)) urls.add(u.trim());
    });
  for (const m of text.matchAll(URL_RE)) urls.add(m[0]);

  // Se o texto é só o próprio link, não repetimos.
  if (urls.size === 1 && text.trim() === [...urls][0]) text = "";

  return { text: text.replace(/\r\n/g, "\n").trim(), urls: [...urls], images };
}

/** Versão do relatório sem URLs locais, para copiar e colar. */
export function serializeReports(reports: DropReport[]): string {
  return JSON.stringify(
    reports.map((r) => ({
      ...r,
      files: r.files.map(({ objectUrl: _u, ...rest }) => rest),
      types: r.types.map((t) => ({
        type: t.type,
        length: t.value.length,
        value: t.value.length > 4000 ? t.value.slice(0, 4000) + "…(cortado)" : t.value,
      })),
    })),
    null,
    2,
  );
}
