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
3. Use **Identificar anuncios** para exibir temporariamente um numero sobre cada espaco da pagina.
4. Use **Localizar** para rolar ate um anuncio ou **Isolar** para ocultar temporariamente os demais.
5. Suba um PNG, JPG, GIF ou WebP diretamente no anuncio detectado.
6. Escolha entre substituir somente aquele anuncio ou todos os anuncios do mesmo tamanho.

Se um site usar uma estrutura de anuncio incomum, clique em **Selecionar na pagina** e depois clique diretamente sobre o criativo. A selecao manual funciona inclusive sobre iframes e fica ativa durante a navegacao atual.

Cada anuncio pode manter o tamanho original do slot ou ativar **Usar tamanho real do criativo no site**. Essa opcao permite, por exemplo, usar um criativo `320x480` no lugar de um slot `300x250`. Quando ligada, a extensao tenta substituir o conteiner inteiro do anuncio e ajustar os pais proximos para que o criativo nao fique preso na caixa antiga.

Os identificadores somem automaticamente quando o criativo correspondente e aplicado e tambem expiram depois de dois minutos, evitando que aparecam no print final.

## Exibir somente um anuncio

Em cada card de anuncio existe a opcao **Isolar**. Ela esconde os outros anuncios detectados e deixa visivel apenas aquele slot. A selecao pertence somente a aba atual e nao afeta outros sites.

## Configuracoes por site

Os criativos e a barra mobile ficam separados por dominio. Um criativo configurado em um portal nao e aplicado automaticamente em outro. A ativacao da extensao tambem pode ser controlada individualmente por site.

Os arquivos de imagem ficam em um armazenamento proprio da extensao; a configuracao principal guarda apenas os metadados necessarios.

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

Tambem sao considerados iframes responsivos com proporcao de formatos publicitarios, slots dentro de shadow DOM e nomes comuns como `leaderboard`, `billboard`, `mrec`, `halfpage` e `interstitial`. Candidatos sobrepostos sao consolidados para evitar cards duplicados.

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
- Alguns sites recarregam anuncios de forma agressiva. O content script observa mudancas na pagina e reaplica, mas pode ser necessario clicar em **Atualizar busca**.
- GIFs animados funcionam quando o navegador renderiza o arquivo como imagem comum.
- Cada arquivo pode ter no maximo 15 MB.

## Versao

Versao atual: `0.3.0`
