//! Lado nativo do Outboard Outthink.
//!
//! O único acesso à rede é `fetch_preview`, usado para montar a prévia de links:
//! baixa o HTML da página (para ler título, descrição e imagem) ou a imagem da
//! prévia. Fica no Rust porque o WebView bloquearia essas buscas por CORS.

use base64::Engine;
use std::time::Duration;

const MAX_HTML: usize = 1024 * 1024; // 1 MB: as tags de prévia ficam no começo da página
const MAX_IMAGE: usize = 5 * 1024 * 1024;

/// Só http(s) e nunca endereços da rede local.
fn check_url(raw: &str) -> Result<url::Url, String> {
    let u = url::Url::parse(raw).map_err(|_| "endereço inválido".to_string())?;
    if u.scheme() != "http" && u.scheme() != "https" {
        return Err("só http e https".into());
    }
    let host = u.host_str().unwrap_or("").to_ascii_lowercase();
    let local = host == "localhost"
        || host.ends_with(".local")
        || host.starts_with("127.")
        || host.starts_with("10.")
        || host.starts_with("192.168.")
        || host.starts_with("169.254.")
        || (host.starts_with("172.")
            && host
                .split('.')
                .nth(1)
                .and_then(|n| n.parse::<u8>().ok())
                .is_some_and(|n| (16..=31).contains(&n)))
        || host.starts_with('[');
    if local {
        return Err("endereço local".into());
    }
    Ok(u)
}

async fn read_limited(mut res: reqwest::Response, max: usize) -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
        let room = max.saturating_sub(buf.len());
        buf.extend_from_slice(&chunk[..chunk.len().min(room)]);
        if buf.len() >= max {
            break;
        }
    }
    Ok(buf)
}

/// `kind = "html"` devolve o texto da página; `kind = "image"` devolve um data: URL.
#[tauri::command]
async fn fetch_preview(url: String, kind: String) -> Result<String, String> {
    let u = check_url(&url)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::limited(5))
        .user_agent("Mozilla/5.0 (compatible; OutboardOutthink/0.1; +link-preview)")
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .get(u)
        .header("Accept-Language", "pt-BR,pt;q=0.9,en;q=0.8")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("HTTP {}", res.status()));
    }
    let mime = res
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_string();

    if kind == "image" {
        if !mime.starts_with("image/") {
            return Err("não é imagem".into());
        }
        let bytes = read_limited(res, MAX_IMAGE).await?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
        return Ok(format!("data:{mime};base64,{b64}"));
    }

    if !mime.is_empty() && !mime.contains("html") {
        return Err("não é página".into());
    }
    let bytes = read_limited(res, MAX_HTML).await?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![fetch_preview])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
