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

export async function checkForUpdate(): Promise<void> {
  if (!REPO) return;
  try {
    const current = await getVersion();
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return; // sem release publicada, repositório privado ou offline
    const release = (await res.json()) as { tag_name?: string; html_url?: string };
    const latest = (release.tag_name ?? "").replace(/^v/i, "");
    if (latest && isNewer(latest, current)) showBanner(latest, release.html_url ?? "");
  } catch {
    // Offline ou bloqueado: o app segue normalmente, sem avisar nada.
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

function showBanner(version: string, url: string) {
  const el = document.createElement("div");
  el.className = "update-banner";
  const msg = document.createElement("span");
  msg.textContent = `Nova versão ${version} disponível.`;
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
