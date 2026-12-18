//! Lado nativo do Outboard Outthink.
//!
//! O único acesso à rede é `fetch_preview` (e `open_url`, que só abre o navegador quando a pessoa pede), usado para montar a prévia de links:
//! baixa o HTML da página (para ler título, descrição e imagem) ou a imagem da
//! prévia. Fica no Rust porque o WebView bloquearia essas buscas por CORS.
//!
//! Arquivos: `read_board` / `write_board` leem e gravam quadros `.board`.
//! A gravação é atômica (arquivo temporário + renomear), então um save
//! interrompido nunca estraga o arquivo e não sobra cópia de segurança visível.
//! A sessão (quadro aberto, mesmo sem salvar) fica na pasta de dados do app.

use base64::Engine;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager};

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

/// Lê o corpo até `max` bytes. `strict`: passar do limite é erro (imagem cortada não abre).
async fn read_limited(mut res: reqwest::Response, max: usize, strict: bool) -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
        if buf.len() + chunk.len() > max {
            if strict {
                return Err("arquivo grande demais".into());
            }
            buf.extend_from_slice(&chunk[..max - buf.len()]);
            break;
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf)
}

/// Texto da página no encoding certo (muito site brasileiro ainda usa ISO-8859-1).
fn decode_html(bytes: &[u8], content_type: &str) -> String {
    let from_header = content_type
        .split(';')
        .find_map(|p| p.trim().strip_prefix("charset="))
        .map(|c| c.trim_matches('"').to_string());
    let from_meta = || {
        let head = String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]).to_ascii_lowercase();
        let i = head.find("charset=")? + 8;
        let rest = head[i..].trim_start_matches(['"', '\'']);
        let end = rest.find(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_'))?;
        Some(rest[..end].to_string())
    };
    let label = from_header.or_else(from_meta).unwrap_or_else(|| "utf-8".into());
    let enc = encoding_rs::Encoding::for_label(label.as_bytes()).unwrap_or(encoding_rs::UTF_8);
    enc.decode(bytes).0.into_owned()
}

/// `kind = "html"` devolve o texto da página; `"json"` o texto (oEmbed);
/// `"image"` devolve um data: URL.
#[tauri::command]
async fn fetch_preview(url: String, kind: String) -> Result<String, String> {
    let u = check_url(&url)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        // Cada redirecionamento passa pela mesma checagem (nunca cai na rede local).
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 {
                attempt.error("redirecionamentos demais")
            } else if check_url(attempt.url().as_str()).is_err() {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        // Navegador comum: muitos sites recusam ou escondem as tags de prévia para robôs.
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 OutboardOutthink/0.1")
        .build()
        .map_err(|e| e.to_string())?;
    let accept = match kind.as_str() {
        "image" => "image/avif,image/webp,image/*,*/*;q=0.8",
        "json" => "application/json,*/*;q=0.5",
        _ => "text/html,application/xhtml+xml,*/*;q=0.8",
    };
    let res = client
        .get(u)
        .header("Accept", accept)
        .header("Accept-Language", "pt-BR,pt;q=0.9,en;q=0.8")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("HTTP {}", res.status()));
    }
    let content_type = res
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let mime = content_type.split(';').next().unwrap_or("").trim().to_ascii_lowercase();

    match kind.as_str() {
        "image" => {
            if !mime.starts_with("image/") && !mime.starts_with("video/") {
                return Err("não é imagem".into());
            }
            let bytes = read_limited(res, MAX_IMAGE, true).await?;
            let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
            Ok(format!("data:{mime};base64,{b64}"))
        }
        "json" => {
            let bytes = read_limited(res, MAX_HTML, true).await?;
            Ok(String::from_utf8_lossy(&bytes).into_owned())
        }
        _ => {
            if !mime.is_empty() && !mime.contains("html") {
                return Err("não é página".into());
            }
            let bytes = read_limited(res, MAX_HTML, false).await?;
            Ok(decode_html(&bytes, &content_type))
        }
    }
}

/// Abre um link no navegador padrão (só quando a pessoa pede: Ctrl+clique ou menu).
#[tauri::command]
fn open_url(app: AppHandle, url: String) -> Result<(), String> {
    let u = url::Url::parse(&url).map_err(|_| "endereço inválido".to_string())?;
    if u.scheme() != "http" && u.scheme() != "https" {
        return Err("só http e https".into());
    }
    use tauri_plugin_opener::OpenerExt;
    app.opener().open_url(u.as_str(), None::<&str>).map_err(|e| e.to_string())
}

// ---------- arquivos .board ----------

fn board_path(raw: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(raw);
    let ok = p.is_absolute()
        && p
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("board"));
    if !ok {
        return Err("só arquivos .board".into());
    }
    Ok(p)
}

/// Grava num temporário oculto ao lado e troca de uma vez pelo arquivo final.
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let dir = path.parent().ok_or("pasta inválida")?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let name = path.file_name().ok_or("nome inválido")?.to_string_lossy();
    let tmp = dir.join(format!(".{name}.{}.tmp", std::process::id()));
    let result = (|| {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result.map_err(|e| e.to_string())
}

fn body_bytes(request: &tauri::ipc::Request) -> Result<Vec<u8>, String> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => Ok(b.clone()),
        _ => Err("conteúdo inválido".into()),
    }
}

fn header_path(request: &tauri::ipc::Request) -> Result<String, String> {
    let raw = request
        .headers()
        .get("x-path")
        .and_then(|v| v.to_str().ok())
        .ok_or("caminho ausente")?;
    url::form_urlencoded::parse(format!("p={raw}").as_bytes())
        .next()
        .map(|(_, v)| v.into_owned())
        .ok_or_else(|| "caminho inválido".into())
}

#[tauri::command]
fn read_board(path: String) -> Result<Response, String> {
    let p = board_path(&path)?;
    fs::read(p).map(Response::new).map_err(|e| e.to_string())
}

#[tauri::command]
fn write_board(request: tauri::ipc::Request) -> Result<(), String> {
    let p = board_path(&header_path(&request)?)?;
    write_atomic(&p, &body_bytes(&request)?)
}

fn session_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("sessao.board"))
}

#[tauri::command]
fn read_session(app: AppHandle) -> Result<Response, String> {
    fs::read(session_file(&app)?).map(Response::new).map_err(|e| e.to_string())
}

#[tauri::command]
fn write_session(app: AppHandle, request: tauri::ipc::Request) -> Result<(), String> {
    write_atomic(&session_file(&app)?, &body_bytes(&request)?)
}

/// Arquivo .board recebido pela linha de comando (duplo clique no arquivo).
fn board_arg(args: &[String], cwd: &Path) -> Option<String> {
    args.iter().skip(1).find_map(|a| {
        let p = Path::new(a);
        let p = if p.is_absolute() { p.to_path_buf() } else { cwd.join(p) };
        board_path(&p.to_string_lossy()).ok()?;
        Some(p.to_string_lossy().into_owned())
    })
}

/// O arquivo com que o app foi aberto, entregue uma vez só.
#[tauri::command]
fn startup_file(state: tauri::State<StartupFile>) -> Option<String> {
    state.0.lock().ok()?.take()
}

struct StartupFile(Mutex<Option<String>>);

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    let cwd = std::env::current_dir().unwrap_or_default();
    tauri::Builder::default()
        // Abrir outro .board com o app já aberto: vai para a janela que existe.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            if let Some(file) = board_arg(&args, Path::new(&cwd)) {
                let _ = app.emit("open-file", file);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(StartupFile(Mutex::new(board_arg(&args, &cwd))))
        .invoke_handler(tauri::generate_handler![
            fetch_preview,
            open_url,
            read_board,
            write_board,
            read_session,
            write_session,
            startup_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodifica_latin1_e_utf8() {
        let latin1 = b"<meta charset=\"iso-8859-1\"><title>Cora\xe7\xe3o</title>";
        assert!(decode_html(latin1, "text/html").contains("Coração"));
        assert!(decode_html("<title>Coração</title>".as_bytes(), "text/html; charset=utf-8").contains("Coração"));
        assert!(decode_html(b"<title>Cora\xe7\xe3o</title>", "text/html; charset=ISO-8859-1").contains("Coração"));
    }

    #[test]
    fn bloqueia_rede_local() {
        assert!(check_url("http://192.168.0.1/").is_err());
        assert!(check_url("file:///etc/passwd").is_err());
        assert!(check_url("https://example.com/").is_ok());
    }
}
