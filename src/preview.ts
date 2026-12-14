/**
 * Prévia de links: título, descrição, imagem e site, lidos das tags Open Graph
 * da página. A busca é feita pelo lado nativo (comando fetch_preview).
 */
import { invoke } from "@tauri-apps/api/core";

export interface LinkPreview {
  url: string;
  title: string;
  description: string;
  site: string;
  image?: string; // data: URL
}

const cache = new Map<string, Promise<LinkPreview | null>>();

export function getPreview(url: string): Promise<LinkPreview | null> {
  if (!cache.has(url)) cache.set(url, load(url));
  return cache.get(url)!;
}

async function load(url: string): Promise<LinkPreview | null> {
  try {
    const html = await invoke<string>("fetch_preview", { url, kind: "html" });
    const doc = new DOMParser().parseFromString(html, "text/html");
    const meta = (...keys: string[]) => {
      for (const k of keys) {
        const el = doc.querySelector(`meta[property="${k}"], meta[name="${k}"]`);
        const v = el?.getAttribute("content")?.trim();
        if (v) return v;
      }
      return "";
    };
    const host = new URL(url).hostname.replace(/^www\./, "");
    const title = meta("og:title", "twitter:title") || doc.title.trim() || host;
    const description = meta("og:description", "twitter:description", "description");
    const site = meta("og:site_name") || host;

    let image: string | undefined;
    const rawImage = meta("og:image", "og:image:url", "twitter:image", "twitter:image:src");
    if (rawImage) {
      const abs = new URL(rawImage, url).href;
      image = await invoke<string>("fetch_preview", { url: abs, kind: "image" }).catch(() => undefined);
    }
    return { url, title, description, site, image };
  } catch {
    return null; // sem rede, página fora do ar ou bloqueada: fica só o link
  }
}

/**
 * Baixa uma imagem da internet pelo lado nativo e devolve um data: URL.
 * Assim GIFs da web podem ser decodificados (sem bloqueio de CORS) e o canvas
 * continua podendo ser copiado. Sem rede ou fora do app, devolve o endereço original.
 */
export async function localImage(src: string): Promise<string> {
  if (!/^https?:/i.test(src)) return src;
  try {
    return await invoke<string>("fetch_preview", { url: src, kind: "image" });
  } catch {
    return src;
  }
}
