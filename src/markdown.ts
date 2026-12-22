/**
 * Markdown simples desenhado direto no canvas (Konva): títulos, negrito,
 * itálico, riscado, código, links, listas, listas de tarefas, citações e linha.
 * Tudo vira formas do Konva, então continua nítido no zoom e pode ser copiado.
 */
import Konva from "konva";
import { Lexer, type Token, type Tokens } from "marked";

export type FontKind = "hand" | "normal" | "code";

export const FONT_FAMILIES: Record<FontKind, string> = {
  hand: "Excalifont, 'Segoe UI', system-ui, sans-serif",
  normal: "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif",
  code: "ui-monospace, 'Cascadia Code', Consolas, 'DejaVu Sans Mono', monospace",
};

export interface MdStyle {
  /** Largura para quebrar linhas. Sem largura, só quebra onde o texto quebra. */
  width?: number;
  fontSize: number;
  color: string;
  font: FontKind;
  linkColor?: string;
}

interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  href?: string;
}

const LINE = 1.35;
const ctx = document.createElement("canvas").getContext("2d")!;

/** Desenha o Markdown num grupo. Devolve o grupo e o tamanho ocupado. */
export function renderMarkdown(md: string, style: MdStyle): { group: Konva.Group; width: number; height: number } {
  const group = new Konva.Group();
  const layout = new Layout(group, style);
  const tokens = new Lexer({ gfm: true, breaks: true }).lex(md.replace(/\r\n/g, "\n"));
  layout.blocks(tokens, 0, style.width);
  const height = Math.max(layout.y - style.fontSize * 0.35, style.fontSize * LINE);
  return { group, width: style.width ?? Math.max(layout.maxX, 4), height };
}

class Layout {
  y = 0;
  maxX = 0;
  constructor(
    private group: Konva.Group,
    private style: MdStyle,
  ) {}

  blocks(tokens: Token[], x: number, width: number | undefined) {
    const base = this.style.fontSize;
    for (const t of tokens) {
      switch (t.type) {
        case "space":
        case "checkbox": // a caixinha da tarefa já é desenhada como marcador da lista
          break;
        case "heading": {
          const h = t as Tokens.Heading;
          const scale = [1.6, 1.4, 1.2, 1.1, 1, 1][h.depth - 1] ?? 1;
          this.inline(runs(h.tokens, { bold: true }), x, width, base * scale);
          this.y += base * 0.25;
          break;
        }
        case "paragraph":
          this.inline(runs((t as Tokens.Paragraph).tokens), x, width, base);
          this.y += base * 0.35;
          break;
        case "text": {
          const tt = t as Tokens.Text;
          this.inline(tt.tokens ? runs(tt.tokens) : [{ text: decode(tt.text) }], x, width, base);
          break;
        }
        case "list": {
          const list = t as Tokens.List;
          const start = typeof list.start === "number" ? list.start : 1;
          list.items.forEach((item, i) => {
            const marker = item.task ? (item.checked ? "☑" : "☐") : list.ordered ? `${start + i}.` : "•";
            const indent = base * (list.ordered ? 1.6 : 1.1);
            this.text(marker, x, this.y, { text: marker }, base);
            this.blocks(item.tokens, x + indent, width === undefined ? undefined : width - indent);
          });
          this.y += base * 0.2;
          break;
        }
        case "blockquote": {
          const top = this.y;
          const indent = base * 0.9;
          this.blocks((t as Tokens.Blockquote).tokens, x + indent, width === undefined ? undefined : width - indent);
          this.group.add(new Konva.Rect({ x, y: top, width: 3, height: Math.max(4, this.y - top - base * 0.35), fill: "#c9c9d6", cornerRadius: 2 }));
          break;
        }
        case "code": {
          const top = this.y;
          const pad = base * 0.4;
          this.y += pad;
          for (const line of (t as Tokens.Code).text.split("\n")) this.inline([{ text: line || " ", code: true }], x + pad, width === undefined ? undefined : width - pad * 2, base * 0.9);
          this.y += pad;
          const w = width ?? this.maxX - x + pad;
          const bg = new Konva.Rect({ x, y: top, width: w, height: this.y - top, fill: "#f1f1f4", cornerRadius: 6 });
          this.group.add(bg);
          bg.moveToBottom();
          this.y += base * 0.35;
          break;
        }
        case "hr": {
          const w = width ?? Math.max(this.maxX - x, base * 6);
          this.group.add(new Konva.Line({ points: [x, this.y + base * 0.5, x + w, this.y + base * 0.5], stroke: "#d0d0d8", strokeWidth: 1 }));
          this.y += base;
          break;
        }
        default: {
          const raw = "text" in t && typeof t.text === "string" ? t.text : t.raw;
          if (raw.trim()) this.inline([{ text: decode(raw) }], x, width, base);
        }
      }
    }
  }

  /** Quebra as palavras em linhas e desenha cada trecho com o seu estilo. */
  inline(list: Run[], x0: number, width: number | undefined, size: number) {
    const lineH = size * LINE;
    let x = x0;
    let line: { x: number; run: Run; text: string }[] = [];

    const flush = () => {
      // Espaço no fim da linha quebrada passaria da largura da caixa.
      while (width !== undefined && line.length && /^\s+$/.test(line[line.length - 1].text)) x = line.pop()!.x;
      // Junta trechos vizinhos com o mesmo estilo num só texto.
      const merged: typeof line = [];
      for (const piece of line) {
        const last = merged[merged.length - 1];
        if (last && sameStyle(last.run, piece.run)) last.text += piece.text;
        else merged.push({ ...piece });
      }
      for (const m of merged) {
        if (!m.text.trim() && !m.run.code) continue;
        this.text(m.text, m.x, this.y, m.run, size);
      }
      this.maxX = Math.max(this.maxX, x);
      this.y += lineH;
      x = x0;
      line = [];
    };

    for (const run of list) {
      const parts = run.text.split(/(\n|\s+)/).filter((p) => p !== "");
      // Palavras maiores que a largura (ex.: links longos) são quebradas em pedaços.
      if (width !== undefined) {
        for (let i = 0; i < parts.length; i++) {
          if (measure(parts[i], run, size, this.style.font) <= width) continue;
          const chunks: string[] = [];
          let cur = "";
          for (const ch of parts[i]) {
            if (cur && measure(cur + ch, run, size, this.style.font) > width) {
              chunks.push(cur);
              cur = "";
            }
            cur += ch;
          }
          if (cur) chunks.push(cur);
          parts.splice(i, 1, ...chunks);
          i += chunks.length - 1;
        }
      }
      for (const part of parts) {
        if (part === "\n") {
          flush();
          continue;
        }
        const w = measure(part, run, size, this.style.font);
        const isSpace = /^\s+$/.test(part);
        if (width !== undefined && !isSpace && x + w > x0 + width && x > x0) flush();
        if (isSpace && x === x0) continue; // sem espaço no começo da linha
        line.push({ x, run, text: part });
        x += w;
      }
    }
    if (line.length || x === x0) flush();
  }

  text(value: string, x: number, y: number, run: Run, size: number) {
    const family = run.code ? FONT_FAMILIES.code : FONT_FAMILIES[this.style.font];
    const fontSize = run.code ? size * 0.9 : size;
    const node = new Konva.Text({
      x,
      y: y + (size - fontSize) / 2,
      text: value,
      fontSize,
      fontFamily: family,
      fontStyle: fontStyle(run),
      textDecoration: [run.strike ? "line-through" : "", run.href ? "underline" : ""].filter(Boolean).join(" "),
      fill: run.href ? this.style.linkColor ?? "#6965db" : this.style.color,
      lineHeight: 1,
    });
    if (run.href) node.setAttr("href", run.href);
    if (run.code) {
      const bg = new Konva.Rect({ x: x - 2, y: y - 1, width: node.width() + 4, height: size + 2, fill: "#f1f1f4", cornerRadius: 4 });
      this.group.add(bg);
    }
    this.group.add(node);
  }
}

function runs(tokens: Token[] | undefined, inherited: Omit<Run, "text"> = {}): Run[] {
  const out: Run[] = [];
  for (const t of tokens ?? []) {
    switch (t.type) {
      case "checkbox":
        break;
      case "strong":
        out.push(...runs((t as Tokens.Strong).tokens, { ...inherited, bold: true }));
        break;
      case "em":
        out.push(...runs((t as Tokens.Em).tokens, { ...inherited, italic: true }));
        break;
      case "del":
        out.push(...runs((t as Tokens.Del).tokens, { ...inherited, strike: true }));
        break;
      case "codespan":
        out.push({ ...inherited, text: decode((t as Tokens.Codespan).text), code: true });
        break;
      case "link":
        out.push(...runs((t as Tokens.Link).tokens, { ...inherited, href: (t as Tokens.Link).href }));
        break;
      case "br":
        out.push({ ...inherited, text: "\n" });
        break;
      case "image":
        out.push({ ...inherited, text: (t as Tokens.Image).text || "[imagem]" });
        break;
      case "text": {
        const tt = t as Tokens.Text;
        if (tt.tokens?.length) out.push(...runs(tt.tokens, inherited));
        else out.push({ ...inherited, text: decode(tt.text) });
        break;
      }
      default:
        out.push({ ...inherited, text: decode("text" in t && typeof t.text === "string" ? t.text : t.raw) });
    }
  }
  return out;
}

const fontStyle = (r: Run) => [r.italic ? "italic" : "", r.bold ? "bold" : ""].filter(Boolean).join(" ") || "normal";
const sameStyle = (a: Run, b: Run) =>
  !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.strike === !!b.strike && !!a.code === !!b.code && a.href === b.href;

function measure(text: string, run: Run, size: number, font: FontKind) {
  const family = run.code ? FONT_FAMILIES.code : FONT_FAMILIES[font];
  const px = run.code ? size * 0.9 : size;
  ctx.font = `${run.italic ? "italic " : ""}${run.bold ? "bold " : ""}${px}px ${family}`;
  return ctx.measureText(text).width;
}

function decode(s: string) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Espera a fonte manuscrita carregar antes de medir textos. */
export async function loadFonts() {
  await Promise.all([
    document.fonts.load("20px Excalifont"),
    document.fonts.load("bold 20px Excalifont"),
  ]).catch(() => undefined);
}
