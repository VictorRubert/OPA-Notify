# Termostato integrado

`../termostato/` combina os arquivos que já estavam na versão 2.22.0 com os
scripts e testes alterados no ZIP `Termofy-2.1.0-arquivos-alterados.zip` para
o Termostato 2.23.0. Os arquivos importados foram mantidos byte a byte. O
manifesto interno não faz parte desta cópia: o Chrome utiliza somente o
`manifest.json` da raiz do Termofy.

## Arquivos de integração

- `../manifest.json`: carrega os scripts originais, na ordem do manifest do
  Termostato, com `termostato.js` imediatamente antes de `src/main.js`.
- `termostato.js`: aguarda as preferências antes do bootstrap original, conecta
  os controles da Notify ao objeto CONFIG em memória, limpa os selos ao desligar,
  cancela o cronômetro de pendência e verifica a preferência novamente antes do clique.
  Não modifica arquivos originais nem substitui as regras de humor/pendência.
- `termostato-originals.json`: versão, ordem dos scripts, permissões e SHA-256
  dos arquivos presentes na integração mesclada.
- `../popup/` e `../background.js`: controles e valores iniciais das preferências.

Os três controles começam ligados. `enabled` (Ativar Termofy) também pausa
o módulo. Desativar não desfaz pendências já marcadas nem apaga o cache.
Uma ação já enviada ao Opa pode terminar sua confirmação após desativar.
O Termostato só reconhece os seletores da interface nova, nos dois domínios da
Notify; o monitor original da Notify continua atendendo a interface antiga.

Os comandos internos de status guardam o nível manual na chave `termofyMoodOverrides`, por atendimento. `status read` remove apenas o nível da conversa aberta e recalcula o humor pelas mensagens disponíveis.

O armazenamento original usa a chave `ixcOpa`, sem colisão com as preferências
da Notify. O cache da extensão Termostato separada não migra automaticamente:
o Chrome separa o armazenamento por extensão. Desative a instalação separada e
recarregue o Opa antes de usar a integração.

## Atualizar apenas o Termostato

1. Compare os arquivos alterados do novo ZIP e incorpore os necessários em
   `termostato/`, preservando os bytes dos arquivos importados. Não adicione um
   segundo manifesto dentro da pasta.
2. Compare o manifest novo com o anterior. Revise a ordem de carregamento,
   permissões, seletores e interfaces públicas usadas por `termostato.js`.
3. Atualize `t.VERSAO` no adaptador e a versão exibida no popup.
4. Gere novamente `termostato-originals.json` a partir dos arquivos mesclados.
   Registre versão, ordem dos scripts, permissões e hashes SHA-256.
5. Execute `node termostato/tests/run-all.js`, `node --test tests/*.test.cjs`,
   `node tests/termostato.browser.cjs` e `node tests/pendencias.browser.cjs`,
   além dos testes de regressão da Notify.
6. Para a Chrome Web Store, empacote somente os arquivos de execução com
   `manifest.json` na raiz usando `store/build-store-package.py`.

Teste no Opa real antes de distribuir: os testes de navegador utilizam uma
interface fictícia e APIs Chrome simuladas. Mudanças do fornecedor podem exigir
ajustes no adaptador; substituir a pasta não garante compatibilidade futura.
