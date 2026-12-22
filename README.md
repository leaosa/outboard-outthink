# Outboard Outthink

Whiteboard e memory board **local**, livre e de código aberto (GPL-3.0), para Windows e Linux.
Arraste imagens, textos e links (inclusive do WhatsApp) e organize tudo livremente num quadro infinito.

> Estado atual: **v0.0 – protótipo do passo 1.** O app já tem quadro com zoom e pan,
> recebe arrastos e colagens (Ctrl+V) e transforma cada um num cartão móvel. Ele também tem um
> **Inspetor de arrasto** que mostra tudo o que outro app entregou no arrasto,
> para descobrirmos o que o WhatsApp envia.

## Plano do MVP

1. **Base do projeto** – Tauri 2 + TypeScript + Konva.js, build automático para Windows e Linux, teste de arrasto do WhatsApp.
2. **Canvas e ferramentas** – notas adesivas, desenho livre, formas e setas, imagens, seleção, redimensionar e rotacionar, o "drop inteligente" que junta texto, link e imagem num só cartão (no arrasto e no Ctrl+V), e Markdown simples em notas e textos, convertendo a formatação do WhatsApp.
3. **Formato de arquivo enxuto** – `.board` = zip com o JSON do quadro e as imagens em binário (WebP, deduplicadas), Ctrl+S para salvar (e Ctrl+Shift+S para salvar como), salvamento automático, exportação PNG e PDF.
4. **Acabamento e v0.1** – fontes estilo mão (Excalifont, OFL), tema claro e escuro, atalhos, release.

## Como usar

A **barra lateral esquerda** tem um botão para cada ferramenta e opção, e pode ser recolhida
(a escolha fica salva). Tudo também está no **menu do clique direito** (ferramentas,
pincel, tamanho, cor, snapping, inspetor de arrasto e a lista de atalhos).

| Atalho | O que faz |
| --- | --- |
| Ctrl+S / Ctrl+Shift+S | Salvar / salvar como |
| Ctrl+O / Ctrl+N | Abrir um quadro / quadro novo |
| Ctrl+W | Fechar o app (o quadro aberto fica guardado) |
| V / T / D | Selecionar, texto, desenho livre |
| 1 / 2 / 3 | Caneta, marcador, marca-texto |
| [ / ] | Diminuir / aumentar o pincel |
| Q | Quebra automática do texto selecionado; sem seleção, dos textos novos |
| O | Organizar sozinho, em colunas (liga/desliga; fica guardado no quadro) |
| G | Snapping (grade e alinhamento com outros itens) |
| Shift+G | Grade visível: nenhuma, pontos, linhas (tamanho no menu) |
| Ctrl+Z / Ctrl+Shift+Z | Desfazer / refazer |
| Ctrl+C / Ctrl+V | Copiar o item selecionado / colar no quadro |
| Delete | Apagar o item selecionado |
| Ctrl+Shift+↑ / ↓ | Trazer para frente / enviar para trás |
| Duplo clique | Editar um texto / recortar uma imagem |
| Ctrl+clique | Abrir um link no navegador |
| Espaço + arrastar | Mover o quadro com qualquer ferramenta |
| Ctrl+ / Ctrl− / Ctrl+0 | Aumentar / diminuir o zoom / voltar a 100% |
| L | Prévia de links (liga/desliga) |
| ? | Lista de atalhos |

## Arquivos .board

Salvar (Ctrl+S), salvar como, abrir e novo ficam no menu do clique direito e na barra lateral.
Também dá para abrir um quadro arrastando o arquivo `.board` para a janela. O app não registra
o tipo de arquivo no sistema (nada no registro do Windows); "Abrir com" o app também funciona.

- O arquivo é um zip com `board.json` e as imagens em `media/`. Imagens iguais são guardadas
  uma vez só, e fotos viram WebP quando fica menor.
- O save é atômico: grava num arquivo temporário e troca de uma vez. Se o PC desligar no meio,
  o arquivo antigo continua inteiro, e não fica nenhuma cópia de segurança ao lado.
- O quadro aberto é guardado sozinho na pasta de dados do app: fechar e abrir de novo traz tudo
  de volta, mesmo sem salvar.
- Compatível entre versões: o arquivo tem `formatVersion`. Arquivos antigos passam por
  migrações ao abrir (`src/format.ts`); arquivos de uma versão mais nova abrem com um aviso,
  e o que esta versão não entende é guardado e regravado como veio, nunca apagado.
  Os arquivos de exemplo em `tests/fixtures/` precisam abrir para sempre (`npm test`).

## Por que Tauri

A interface é web (HTML, CSS, TypeScript), como no Electron, mas o app usa o
WebView do sistema em vez de embutir um Chromium inteiro. O app fica na
casa de poucos MB em vez de mais de 100 MB, e o Tauri 2 também gera apps Android e iOS.

## Como baixar a versão de teste

Na aba **Actions** do GitHub, abra a execução mais recente do workflow **Build**
e baixe o artefato `outboard-outthink-windows` ou `outboard-outthink-linux`.

Não há instalador: no Windows é um `.exe` portátil, que roda direto (usa o WebView2, que já vem
no Windows 10 e 11); no Linux é um AppImage (dê permissão de execução e abra). O quadro aberto
fica guardado na pasta de dados do usuário, não ao lado do executável.

## Desenvolvimento

Pré-requisitos: Node.js atual (o CI usa a versão mais recente), Rust estável e as dependências do Tauri para o seu
sistema (https://tauri.app/start/prerequisites/).

```bash
npm install
npm run tauri dev     # abre o app em modo de desenvolvimento
npm run tauri build -- --no-bundle   # gera o executável em src-tauri/target/release
```

### Detalhe importante sobre arrastar e soltar

Em `src-tauri/tauri.conf.json` a janela tem `"dragDropEnabled": false`. Sem isso
o Tauri intercepta o arrasto e só entrega caminhos de arquivo, e perderíamos o
texto, o HTML e os links que vêm junto.

## Prévia de links

Quando um link chega por arrasto ou Ctrl+V, o cartão aparece na hora e depois
ganha título, descrição, imagem e nome do site, lidos da própria página. Para
isso o app acessa o endereço do link. Dá para desligar no menu (tecla L).
Endereços da rede local nunca são acessados.

YouTube, X/Twitter, TikTok, Spotify, Vimeo, Dailymotion e Reddit usam o oEmbed oficial
desses sites, que funciona mesmo quando a página não tem as tags de prévia. Páginas em
ISO-8859-1 mantêm os acentos. Ctrl+clique num link (ou "Abrir link" no menu) abre no
navegador; "Atualizar prévia do link" busca de novo.

Em links do YouTube e do Dailymotion, deixar o mouse 5 segundos na miniatura toca uma
prévia do vídeo, sempre sem som, usando o player oficial embutido. Ao tirar o
mouse o player some. Se o site não deixar embutir o vídeo, fica a miniatura.

GIFs animam sozinhos no quadro. Eles só são carregados quando aparecem na
tela e ficam pausados enquanto estão fora dela.

## Aviso de nova versão

Ao abrir, o app consulta uma vez a última release publicada no GitHub. Se houver
versão mais nova, mostra um aviso discreto no quadro com um botão para copiar o
link. Ele não baixa nada sozinho e não abre navegador nem janelas. O repositório
consultado vem da variável `VITE_UPDATE_REPO`, definida no build do GitHub
Actions; em builds locais sem ela, a verificação fica desligada.

Para lançar uma versão: atualize a versão em `package.json`,
`src-tauri/tauri.conf.json` e `src-tauri/Cargo.toml` e publique uma release no
GitHub (tag `vX.Y.Z`). O workflow roda sozinho e anexa o `.exe` portátil do
Windows e o AppImage do Linux na release em alguns minutos.

## Textos e Markdown

Textos digitados (ferramenta T) e cartões aceitam Markdown simples: títulos,
**negrito**, *itálico*, ~~riscado~~, `código`, links, listas, listas de
tarefas, citações e linha. A formatação que vem do WhatsApp (negrito, itálico,
riscado, listas) é convertida automaticamente. A fonte padrão é a manuscrita,
e dá para trocar no menu (Manuscrita, Normal, Código).

Com a **quebra automática** ligada (tecla Q, menu ou barra lateral), o texto quebra na largura
da caixa. Arraste as alças dos lados para mudar a largura; as dos cantos aumentam a letra.

## Privacidade e assinatura

O app não coleta dados nem envia telemetria; veja [PRIVACY.md](PRIVACY.md) para os acessos à internet
(aviso de versão, prévia de links e vídeo). A assinatura dos executáveis segue a
[política de assinatura de código](CODE_SIGNING_POLICY.md).

Enquanto os executáveis não forem assinados, o Windows e o navegador mostram um aviso de "arquivo
desconhecido". No Chrome: Downloads (Ctrl+J) → Manter → Manter mesmo assim. No SmartScreen:
Mais informações → Executar assim mesmo.

## Licença

GPL-3.0. Veja [LICENSE](LICENSE).

A fonte Excalifont, do projeto Excalidraw, é distribuída sem modificações sob a
SIL Open Font License 1.1 (veja `public/fonts/excalifont/OFL.txt`).
