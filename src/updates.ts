/**
 * Verificação de nova versão ao abrir o app.
 *
 * - Só consulta a última release publicada no GitHub, uma vez por abertura.
 * - Não baixa nada e não abre navegador nem janela: mostra um aviso no quadro.
 * - O repositório vem do build (VITE_UPDATE_REPO, definido no GitHub Actions),
 *   então nenhum nome de usuário fica escrito no código. Sem ele, não faz nada.
 */
import { getVersion } from "@tauri-apps/api/app";

const REPO = import.meta.env.VITE_UPDATE_REPO as string | undefined;

/**
 * Procura uma versão nova. Ao abrir o app (`manual = false`) só avisa se houver
 * novidade; pelo menu (`manual = true`) também diz quando está tudo em dia ou
 * quando não deu para verificar.
 */
export async function checkForUpdate(manual = false): Promise<void> {
  const say = (msg: string): void => {
    if (manual) showBanner(msg);
  };
  if (!REPO) return say("A verificação de versão só funciona nos instaladores gerados pelo GitHub.");
  try {
    const current = await getVersion();
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404) {
      return say("Nenhuma versão publicada encontrada. O repositório precisa ser público e ter uma release publicada.");
    }
    if (!res.ok) return say(`Não foi possível verificar agora (GitHub respondeu ${res.status}).`);
    const release = (await res.json()) as { tag_name?: string; html_url?: string };
    const latest = (release.tag_name ?? "").replace(/^v/i, "");
    if (latest && isNewer(latest, current)) showBanner(`Nova versão ${latest} disponível.`, release.html_url ?? "");
    else say(`Você está na versão mais recente (${current}).`);
  } catch {
    say("Não foi possível verificar: sem internet ou o GitHub não respondeu.");
  }
}

/** Compara versões no formato 1.2.3. */
export function isNewer(latest: string, current: string): boolean {
  const a = latest.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const b = current.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

function showBanner(text: string, url = "") {
  document.querySelector(".update-banner")?.remove();
  const el = document.createElement("div");
  el.className = "update-banner";
  const msg = document.createElement("span");
  msg.textContent = text;
  el.append(msg);

  if (url) {
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "Copiar link de download";
    copy.addEventListener("click", async () => {
      await navigator.clipboard.writeText(url).catch(() => undefined);
      copy.textContent = "Link copiado";
    });
    el.append(copy);
  }

  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "Dispensar";
  close.addEventListener("click", () => el.remove());
  el.append(close);

  document.body.append(el);
}
