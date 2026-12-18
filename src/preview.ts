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

/** Prévia do link (guardada na memória). `fresh` busca de novo. Falhas não ficam guardadas. */
export function getPreview(url: string, fresh = false): Promise<LinkPreview | null> {
  if (fresh || !cache.has(url)) {
    const p = load(url);
    cache.set(url, p);
    void p.then((r) => r === null && cache.delete(url)); // sem rede agora não impede tentar depois
  }
  return cache.get(url)!;
}

/**
 * Sites que montam a página com JavaScript (vídeos, redes sociais) quase não
 * têm tags de prévia no HTML. Para eles, o oEmbed oficial é bem mais confiável.
 */
const OEMBED: [RegExp, string][] = [
  [/^(www\.|m\.|music\.)?youtube\.com$|^youtu\.be$/, "https://www.youtube.com/oembed?format=json&url="],
  [/^(www\.|mobile\.)?(twitter|x)\.com$/, "https://publish.twitter.com/oembed?omit_script=1&url="],
  [/^(www\.|m\.|vm\.)?tiktok\.com$/, "https://www.tiktok.com/oembed?url="],
  [/^open\.spotify\.com$/, "https://open.spotify.com/oembed?url="],
  [/^(www\.)?vimeo\.com$/, "https://vimeo.com/api/oembed.json?url="],
  [/^(www\.)?dailymotion\.com$|^dai\.ly$/, "https://www.dailymotion.com/services/oembed?url="],
  [/^(www\.|old\.)?reddit\.com$/, "https://www.reddit.com/oembed?url="],
];

interface OEmbed {
  title?: string;
  author_name?: string;
  provider_name?: string;
  thumbnail_url?: string;
  html?: string;
}

async function oembed(request: string, url: string, host: string): Promise<LinkPreview | null> {
  const raw = await invoke<string>("fetch_preview", { url: request, kind: "json" });
  const o = JSON.parse(raw) as OEmbed;
  // Tweet: o texto vem dentro do HTML do oEmbed.
  const tweet = o.html ? new DOMParser().parseFromString(o.html, "text/html").querySelector("p")?.textContent?.trim() : "";
  const title = o.title?.trim() || (o.author_name ? `${o.author_name}` : "");
  if (!title && !tweet) return null;
  const image = o.thumbnail_url ? await fetchImage(o.thumbnail_url) : undefined;
  return {
    url,
    title: title || host,
    description: tweet || (o.title && o.author_name ? o.author_name : ""),
    site: o.provider_name || host,
    image,
  };
}

const fetchImage = (src: string) => invoke<string>("fetch_preview", { url: src, kind: "image" }).catch(() => undefined);

async function load(url: string): Promise<LinkPreview | null> {
  let host: string;
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
  const provider = OEMBED.find(([re]) => re.test(new URL(url).hostname));
  if (provider) {
    const viaOembed = await oembed(provider[1] + encodeURIComponent(url), url, host).catch(() => null);
    if (viaOembed) return viaOembed;
  }
  try {
    const html = await invoke<string>("fetch_preview", { url, kind: "html" });
    const doc = new DOMParser().parseFromString(html, "text/html");
    const meta = (...keys: string[]) => {
      for (const k of keys) {
        const el = doc.querySelector(`meta[property="${k}" i], meta[name="${k}" i], meta[itemprop="${k}" i]`);
        const v = el?.getAttribute("content")?.trim();
        if (v) return v;
      }
      return "";
    };
    const ogTitle = meta("og:title", "twitter:title", "name");
    // Sem tags de prévia, mas a página aponta um oEmbed: usa ele.
    const discovered = doc.querySelector<HTMLLinkElement>('link[type="application/json+oembed"]')?.getAttribute("href");
    if (!ogTitle && discovered) {
      const viaLink = await oembed(new URL(discovered, url).href, url, host).catch(() => null);
      if (viaLink) return viaLink;
    }
    const title = ogTitle || doc.title.trim() || host;
    const description = meta("og:description", "twitter:description", "description");
    const site = meta("og:site_name", "application-name") || host;

    let image: string | undefined;
    const rawImage =
      meta("og:image", "og:image:url", "og:image:secure_url", "twitter:image", "twitter:image:src", "image") ||
      doc.querySelector('link[rel="image_src"]')?.getAttribute("href") ||
      "";
    if (rawImage) image = await fetchImage(new URL(rawImage, url).href);
    return { url, title, description, site, image };
  } catch {
    return null; // sem rede, página fora do ar ou bloqueada: fica só o link
  }
}

/** Abre o link no navegador (só quando a pessoa pede). */
export async function openLink(url: string) {
  if (!/^https?:\/\//i.test(url)) return;
  if ("__TAURI_INTERNALS__" in window) await invoke("open_url", { url });
  else window.open(url, "_blank", "noopener");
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
