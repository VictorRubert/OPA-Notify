# Publicação da documentação

Esta pasta contém um site estático e independente da extensão. O pacote da
Chrome Web Store não inclui nenhum arquivo de `docs/`.

Para publicar pelo GitHub Pages no repositório `VictorRubert/OPA-Notify`:

1. Abra **Settings → Pages** no GitHub.
2. Em **Build and deployment**, escolha **Deploy from a branch**.
3. Selecione a branch **main** e a pasta **/docs**; salve.

O endereço esperado é `https://victorrubert.github.io/OPA-Notify/`.
O arquivo `.nojekyll` mantém o site estático sem processamento do Jekyll.
Atualize a versão exibida na navegação de `index.html` quando o guia passar a
documentar uma nova versão do Termofy.
