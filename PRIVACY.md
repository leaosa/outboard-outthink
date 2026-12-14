# Privacidade

O Outboard Outthink é um app local. Ele não tem conta, não coleta dados e não envia telemetria.

Seus quadros ficam só no seu computador: nos arquivos `.board` que você salvar e numa cópia da
sessão atual na pasta de dados do app (para o quadro voltar quando você abre o app de novo).

O app só acessa a internet nestes casos:

- **Aviso de nova versão:** ao abrir, consulta a última release deste repositório na API pública do
  GitHub. Nada é baixado nem instalado.
- **Prévia de links** (pode ser desligada com a tecla L): ao colar ou soltar um link, o app baixa a
  página e a imagem de prévia desse link, direto do site dele.
- **Imagens da web:** imagens arrastadas de um site são baixadas desse site para ficarem no quadro.
- **Prévia de vídeo:** ao deixar o mouse 5 segundos sobre a prévia de um vídeo do YouTube ou do
  Dailymotion, o player do site é carregado, sem som. O YouTube é carregado pelo endereço
  youtube-nocookie.com.

Esses sites recebem o pedido como em qualquer navegador (o endereço IP, por exemplo) e seguem as
políticas de privacidade deles.
