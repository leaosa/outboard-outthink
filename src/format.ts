/**
 * Formato do arquivo .board: um zip com `board.json` e as imagens em `media/`.
 *
 * Regras para nunca haver conflito entre versões do app:
 * - `formatVersion` diz a versão do formato. Arquivos antigos passam pelas
 *   migrações em ordem (1 → 2 → 3 …) ao abrir; nunca se edita uma migração já lançada.
 * - Campos e itens que esta versão não conhece são guardados como vieram e
 *   gravados de volta no save, junto com as imagens que eles usam.
 * - Arquivo de versão mais nova: abre, avisa, e o save mantém a versão dele
 *   (o app nunca rebaixa o arquivo).
 * - Imagens iguais viram um arquivo só (nome = hash do conteúdo).
 */
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";

export const FORMAT = "outboard-outthink";
export const FORMAT_VERSION = 1;
const DOC_FILE = "board.json";

export interface BoardItem {
  type: string;
  [key: string]: unknown;
}

export interface BoardDoc {
  format: typeof FORMAT;
  formatVersion: number;
  view?: { x: number; y: number; scale: number };
  items: BoardItem[];
  [key: string]: unknown;
}

export type Media = Map<string, Uint8Array>;

/**
 * Migrações: a chave é a versão de origem. Exemplo para quando existir a versão 2:
 *   1: (doc) => ({ ...doc, items: doc.items.map(...) }),
 */
const MIGRATIONS: Record<number, (doc: BoardDoc) => BoardDoc> = {};

export function emptyDoc(): BoardDoc {
  return { format: FORMAT, formatVersion: FORMAT_VERSION, items: [] };
}

/** Leva um documento de qualquer versão antiga até a atual. */
export function migrate(doc: BoardDoc): BoardDoc {
  let d = doc;
  while (d.formatVersion < FORMAT_VERSION) {
    const step = MIGRATIONS[d.formatVersion];
    if (!step) throw new Error(`Falta a migração da versão ${d.formatVersion}`);
    d = { ...step(d), formatVersion: d.formatVersion + 1 };
  }
  return d;
}

export function pack(doc: BoardDoc, media: Media, extra: Record<string, unknown> = {}): Uint8Array {
  const files: Zippable = {
    // Primeiro, sem compressão: dá para reconhecer o arquivo só pelo começo.
    mimetype: [strToU8("application/x-outboard-board"), { level: 0 }],
    [DOC_FILE]: [strToU8(JSON.stringify(doc)), { level: 9 }],
  };
  for (const [name, data] of Object.entries(extra)) files[name] = [strToU8(JSON.stringify(data)), { level: 9 }];
  // Imagens já são comprimidas: guardar sem recomprimir é mais rápido e do mesmo tamanho.
  for (const [path, bytes] of media) files[path] = [bytes, { level: 0 }];
  return zipSync(files);
}

export interface Unpacked {
  doc: BoardDoc;
  media: Media;
  /** Feito por uma versão mais nova do app. */
  newer: boolean;
  extra: Record<string, unknown>;
}

export function unpack(bytes: Uint8Array): Unpacked {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error("Este arquivo não é um quadro do Outboard Outthink.");
  }
  const raw = files[DOC_FILE];
  if (!raw) throw new Error("Este arquivo não é um quadro do Outboard Outthink.");
  const parsed = JSON.parse(strFromU8(raw)) as BoardDoc;
  if (parsed.format !== FORMAT || typeof parsed.formatVersion !== "number" || !Array.isArray(parsed.items)) {
    throw new Error("Este arquivo não é um quadro do Outboard Outthink.");
  }
  const media: Media = new Map();
  const extra: Record<string, unknown> = {};
  for (const [name, data] of Object.entries(files)) {
    if (name.startsWith("media/")) media.set(name, data);
    else if (name !== DOC_FILE && name.endsWith(".json")) {
      try {
        extra[name] = JSON.parse(strFromU8(data));
      } catch {
        // arquivo extra ilegível: ignora
      }
    }
  }
  return { doc: migrate(parsed), media, newer: parsed.formatVersion > FORMAT_VERSION, extra };
}

// ---------- imagens: data: URL no app, arquivo em media/ no disco ----------

const EXT: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp",
  "image/avif": "avif", "image/svg+xml": "svg", "image/bmp": "bmp", "video/mp4": "mp4", "video/webm": "webm",
};
const MIME = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m]));

export type Optimize = (bytes: Uint8Array, mime: string) => Promise<{ bytes: Uint8Array; mime: string } | null>;

/** Converte imagens já vistas uma vez só (o save automático roda muitas vezes). */
const known = new Map<string, { path: string; bytes: Uint8Array }>();

/**
 * Troca cada data: (ou blob:) URL dentro do valor por `media/<hash>.<ext>` e guarda os
 * bytes em `media`. Serve para qualquer campo, inclusive os desconhecidos.
 */
export async function externalize<T>(value: T, media: Media, optimize?: Optimize): Promise<T> {
  const walk = async (v: unknown): Promise<unknown> => {
    if (typeof v === "string") {
      const blob = v.startsWith("blob:");
      if (!v.startsWith("data:") && !blob) return v;
      let hit = known.get(v);
      if (!hit) {
        const decoded = blob ? await readBlobUrl(v) : decodeDataUrl(v);
        if (!decoded) return v;
        let { bytes, mime } = decoded;
        const better = optimize ? await optimize(bytes, mime).catch(() => null) : null;
        if (better && better.bytes.length < bytes.length) ({ bytes, mime } = better);
        hit = { path: `media/${await hash(bytes)}.${EXT[mime] ?? "bin"}`, bytes };
        known.set(v, hit);
      }
      media.set(hit.path, hit.bytes);
      return hit.path;
    }
    if (Array.isArray(v)) return Promise.all(v.map(walk));
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = await walk(x);
      return out;
    }
    return v;
  };
  return (await walk(value)) as T;
}

/** O contrário de `externalize`: `media/...` volta a ser data: URL. */
export function internalize<T>(value: T, media: Media): T {
  const urls = new Map<string, string>();
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      const bytes = media.get(v);
      if (!bytes) return v;
      let url = urls.get(v);
      if (!url) {
        const ext = v.slice(v.lastIndexOf(".") + 1);
        url = `data:${MIME[ext] ?? "application/octet-stream"};base64,${toBase64(bytes)}`;
        urls.set(v, url);
        known.set(url, { path: v, bytes }); // salvar de novo não reprocessa
      }
      return url;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

/** Imagens soltas de arquivos ficam em blob: URL, que só vale enquanto o app está aberto. */
async function readBlobUrl(url: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
  try {
    const blob = await (await fetch(url)).blob();
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type || "application/octet-stream" };
  } catch {
    return null;
  }
}

function decodeDataUrl(url: string): { bytes: Uint8Array; mime: string } | null {
  const m = url.match(/^data:([^;,]*)(;[^,]*)?,(.*)$/s);
  if (!m) return null;
  const mime = m[1] || "application/octet-stream";
  if (m[2]?.includes("base64")) return { bytes: fromBase64(m[3]), mime };
  return { bytes: strToU8(decodeURIComponent(m[3])), mime };
}

async function hash(bytes: Uint8Array) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return Array.from(d.slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromBase64(b64: string) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toBase64(bytes: Uint8Array) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
