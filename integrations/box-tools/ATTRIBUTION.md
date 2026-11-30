# Integração Box Tools Network

Os arquivos de redirecionamento de links do Opa e do IXC Dev Tools foram
adaptados de [SamErtex/Box-Tools-Network](https://github.com/SamErtex/Box-Tools-Network),
commit `85fa50d` (versão 7.0.3). Esta integração usa somente esses dois módulos.

Arquivos derivados: `integrations/box-tools/opa-externo.js`,
`modules/externo/ixc-dev-tools/*`, `devtools.html`, `panel.html`,
`panel.bundle.js` e `e99cb3e708e397f3d230.svg`.

O Termofy controla o IXC Dev Tools pela preferência local `opaDevToolsEnabled`,
inicialmente desligada. O redirecionamento de links do cliente funciona nas duas
interfaces do Opa e mantém o host e o esquema HTTP(S) da URL/IP de origem.
