/**
 * Leitura de arrastos (drag and drop) e de colagens (Ctrl+V) vindos de outros
 * apps, como o WhatsApp. Os dois entregam um DataTransfer com os mesmos formatos.
 *
 * Um arrasto pode trazer vários formatos ao mesmo tempo (texto puro, HTML,
 * lista de links, arquivos). `readDrop` captura todos eles sem perder nada,
 * e `interpretDrop` junta tudo em um único conteúdo: texto, links e imagens.
 */
import type { LinkPreview } from "./preview";
import { isVideo, mayAnimate } from "./gif";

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
  /** `crop`: recorte feito no app, em frações (0 a 1) da imagem. */
  images: { src: string; name?: string; type?: string; crop?: { x: number; y: number; w: number; h: number } }[];
  /** Prévias dos links, preenchidas depois que a página responde. */
  previews?: LinkPreview[];
  /** Fonte do cartão, guardada para não mudar quando a prévia chegar. */
  font?: string;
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
    if (f.objectUrl) images.push({ src: f.objectUrl, name: f.name, type: f.type });
  }

  if (html) {
    const doc = new DOMParser().parseFromString(html, "text/html");

    // Ao arrastar um GIF de um site, o navegador entrega uma cópia PNG parada como
    // arquivo. O endereço original (GIF, WebP animado ou vídeo) vem no HTML: ele ganha.
    const original = [
      ...Array.from(doc.querySelectorAll("video[src], video source[src]"), (v) => ({ src: v.getAttribute("src") ?? "", type: "video/mp4" })),
      ...Array.from(doc.querySelectorAll("img[src]"), (i) => ({ src: i.getAttribute("src") ?? "", type: "" })),
    ].find((o) => /^https?:/i.test(o.src) && (isVideo(o.src) || o.type || !/\.(png|jpe?g)(\?|#|$)/i.test(o.src)));
    const onlyStaticFile = images.length === 1 && /^image\/(png|jpeg|bmp)$/.test(images[0].type ?? "");
    if (original && (images.length === 0 || onlyStaticFile) && mayAnimate(original.src, original.type || undefined)) {
      images.length = 0;
      images.push({ src: original.src, type: original.type || undefined });
    }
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
    // HTML formatado (WhatsApp, navegador) vira Markdown, mantendo negrito, listas etc.
    if (doc.body.querySelector("strong, b, em, i, del, s, strike, code, ul, ol, blockquote, h1, h2, h3, a")) {
      const md = htmlToMarkdown(doc.body);
      if (md.trim()) text = md;
    }
    if (!text) text = doc.body.innerText ?? doc.body.textContent ?? "";
  }

  // Vídeo arrastado direto (ex.: "GIF" do Tenor em MP4) vem só como link.
  const videoLink = uriList.split(/\r?\n/).find((u) => /^https?:/i.test(u) && isVideo(u.trim()));
  if (videoLink && images.length === 0) images.push({ src: videoLink.trim(), type: "video/mp4" });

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

/** Converte HTML simples em Markdown. Pensado para o HTML que o WhatsApp manda. */
export function htmlToMarkdown(root: Element): string {
  const BLOCK = new Set(["P", "DIV", "LI", "H1", "H2", "H3", "H4", "BLOCKQUOTE", "UL", "OL", "PRE", "TR"]);
  const isBlock = (el: Element) =>
    BLOCK.has(el.tagName) || /display:\s*block/i.test(el.getAttribute("style") ?? "");

  const walk = (node: Node, ctx: { list?: "ul" | "ol"; index?: number }): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
    if (!(node instanceof Element)) return "";
    const tag = node.tagName;
    if (tag === "BR") return "\n";
    if (tag === "IMG" || tag === "SCRIPT" || tag === "STYLE") return "";

    const inner = (c = ctx) => Array.from(node.childNodes).map((n) => walk(n, c)).join("");
    const wrap = (mark: string) => {
      const t = inner();
      // O marcador vai colado no texto: "**negrito** " e não "** negrito **".
      const m = t.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
      return m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : t;
    };

    switch (tag) {
      case "STRONG": case "B": return wrap("**");
      case "EM": case "I": return wrap("*");
      case "DEL": case "S": case "STRIKE": return wrap("~~");
      case "CODE": return node.parentElement?.tagName === "PRE" ? inner() : "`" + inner() + "`";
      case "PRE": return "\n```\n" + inner().replace(/\n$/, "") + "\n```\n";
      case "A": {
        const href = node.getAttribute("href") ?? "";
        const t = inner().trim();
        if (!/^https?:/i.test(href)) return inner();
        return !t || t === href ? href : `[${t}](${href})`;
      }
      case "H1": return "\n# " + inner().trim() + "\n";
      case "H2": return "\n## " + inner().trim() + "\n";
      case "H3": case "H4": return "\n### " + inner().trim() + "\n";
      case "UL": case "OL": {
        let i = 0;
        const kind = tag === "UL" ? "ul" : "ol";
        const items = Array.from(node.children)
          .filter((c) => c.tagName === "LI")
          .map((li) => walk(li, { list: kind, index: ++i }));
        return "\n" + items.join("") + "\n";
      }
      case "LI": {
        const marker = ctx.list === "ol" ? `${ctx.index ?? 1}. ` : "- ";
        return marker + inner({}).trim().replace(/\n+/g, " ") + "\n";
      }
      case "BLOCKQUOTE":
        return "\n" + inner().trim().split("\n").map((l) => "> " + l).join("\n") + "\n";
    }
    const t = inner();
    return isBlock(node) && !t.endsWith("\n") ? t + "\n" : t;
  };

  return walk(root, {})
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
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
