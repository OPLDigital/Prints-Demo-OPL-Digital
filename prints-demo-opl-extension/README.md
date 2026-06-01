# Prints Demo - OPL Digital

Extensao Chromium para substituir visualmente criativos de anuncios por imagens locais durante a producao de prints demo.

## Como instalar no Brave, Opera ou Chrome

1. Abra a pagina de extensoes do navegador.
   - Brave: `brave://extensions`
   - Opera: `opera://extensions`
   - Chrome: `chrome://extensions`
2. Ative o modo de desenvolvedor.
3. Clique em **Carregar sem compactacao**.
4. Selecione a pasta `prints-demo-opl-extension`.

## Como enviar para outro PC

Use o arquivo `Prints-Demo-OPL-Digital-extension.zip` gerado na pasta principal do projeto. No outro computador:

1. Extraia o ZIP em uma pasta fixa.
2. Abra `brave://extensions`, `opera://extensions` ou `chrome://extensions`.
3. Ative o modo de desenvolvedor.
4. Clique em **Carregar sem compactacao**.
5. Selecione a pasta extraida.

Nao apague nem mova essa pasta depois de carregar, porque o navegador usa os arquivos diretamente dali.

## Publicar na Chrome Web Store

Para publicar oficialmente, e preciso criar uma conta de desenvolvedor da Chrome Web Store e pagar a taxa unica de cadastro exigida pelo Google. Depois disso, o pacote enviado deve ser um ZIP da extensao.

## Como usar

1. Abra o site onde o print sera feito.
2. Clique no icone da extensao **Prints Demo - OPL Digital**.
3. Veja a area **Anuncios encontrados** para conferir os slots, suas dimensoes e o preview do criativo original quando o navegador permitir.
4. Suba um PNG, JPG ou GIF diretamente no anuncio detectado.
5. Deixe **Modo de edicao** ligado.
6. Clique em **Aplicar agora** se o anuncio carregar depois.

Cada anuncio pode manter o tamanho original do slot ou ativar **Usar tamanho real do criativo no site**. Essa opcao permite, por exemplo, usar um criativo `320x480` no lugar de um slot `300x250`. Quando ligada, a extensao tenta substituir o conteiner inteiro do anuncio e ajustar os pais proximos para que o criativo nao fique preso na caixa antiga.

## Painel fixo

Popups de extensao Chromium fecham automaticamente quando perdem foco. Para trabalhar com o painel aberto, use o botao **Painel fixo**. Ele abre a mesma interface em uma janela separada, que permanece aberta enquanto voce clica no site ou usa o DevTools. A janela fixa fica vinculada a aba do site que estava ativa quando voce clicou no botao.

## Exibir somente um anuncio

Em cada card de anuncio existe a opcao **Exibir somente este anuncio no site**. Ao marcar, a extensao esconde os outros anuncios detectados e deixa visivel apenas aquele slot. Desmarque para voltar a exibir todos.

## Barra mobile

Use a area **Barra mobile** para inserir uma barra inferior no site, simulando a barra de endereco exibida em prints mobile.

- **Cinza + branco**: fundo cinza escuro com texto branco.
- **Branco + preto**: fundo branco com texto preto.
- O texto pode ser editado manualmente. Se ficar vazio, a extensao usa o dominio atual do site.

A barra e inserida dentro da pagina com `position: fixed`, entao deve aparecer quando voce usa o screenshot do DevTools.

## Backup

A versao anterior aos ajustes atuais foi salva em `prints-demo-opl-extension-backup-2026-05-07-antes-ajustes`.

## O que a extensao detecta

A extensao procura elementos com dimensoes iguais ou muito proximas dos formatos configurados e sinais reais de anuncio no elemento ou nos pais, como `adsbygoogle`, `gpt`, `ad-slot`, `doubleclick`, `publicidade`, `anuncio`, `sponsored` ou redes de midia programatica. Isso evita listar imagens comuns do site como se fossem anuncios.

- `300x250`
- `320x480`
- `320x50`
- `336x280`
- `300x600`
- `160x600`
- `728x90`
- `970x250`
- `250x250`
- `320x100`

Tambem aceita dimensoes personalizadas pelo popup.

## Limites importantes

- Se o anuncio estiver dentro de um iframe de terceiro, a extensao nao consegue alterar o conteudo interno por seguranca do navegador. Nesse caso ela substitui visualmente o proprio iframe quando o tamanho bate.
- Alguns sites recarregam anuncios de forma agressiva. O content script observa mudancas na pagina e reaplica, mas pode ser necessario clicar em **Aplicar agora**.
- GIFs animados funcionam quando o navegador renderiza o arquivo como imagem comum.
