// v2.23.0: o termômetro considera a FRASE, não a palavra isolada
// - contexto técnico/literal neutraliza a palavra ("relatório da Anatel", "lixo eletrônico")
// - termo ambíguo sozinho não leva ao 😡 ("demora", "outro sistema", "desde ontem")
// - reclamações e ameaças de verdade continuam 😡
const path = require('path');
global.window = global;
require(path.join(__dirname, '..', 'src', 'config.js')); require(path.join(__dirname, '..', 'src', 'humor-regras.js')); require(path.join(__dirname, '..', 'src', 'humor.js'));
const casos = [
  // sentido técnico/literal → não é estresse
  ['Preciso gerar o relatório SICI da Anatel', 'neutro'],
  ['Como envio os dados para a Anatel?', 'neutro'],
  ['O boleto foi para o lixo eletrônico do cliente', 'neutro'],
  ['O pix já caiu na conta', 'neutro'],
  ['O pagamento caiu, pode dar baixa', 'neutro'],
  ['O boleto tem 30 dias para vencimento', 'neutro'],
  ['Qual o prazo de vencimento padrão?', 'neutro'],
  ['Onde vejo a previsão de recebimento?', 'neutro'],
  ['O retorno do banco demora até 2 dias úteis', 'neutro'],
  ['Preciso integrar com outro sistema', 'neutro'],
  ['Os dados vieram de outro sistema', 'neutro'],
  ['Como cadastro outra empresa no sistema?', 'neutro'],
  ['Quero cadastrar outro fornecedor', 'neutro'],
  ['O cliente tem outro fornecedor', 'neutro'],
  ['Toda vez que eu clico aparece erro', 'neutro'],
  ['Já falei com o financeiro e eles pediram pra abrir chamado', 'neutro'],
  ['O robô de cobrança não enviou as mensagens', 'neutro'],
  ['Preciso lançar um prejuízo no plano de contas', 'neutro'],
  ['O cliente é advogado e pediu a nota', 'neutro'],
  ['E aí, tudo bem?', 'neutro'],
  ['Alô, bom dia', 'neutro'],
  ['Aham', 'neutro'],
  // boa notícia
  ['Depois da atualização nunca mais travou', 'satisfeito'],
  ['Nunca mais deu problema, obrigado', 'satisfeito'],
  ['Obrigado novamente!', 'satisfeito'],
  ['Até agora está funcionando', 'satisfeito'],
  ['E agora funcionou', 'satisfeito'],
  // palavra ambígua sozinha → 😐
  ['Demora', 'neutro'],
  ['Desde ontem', 'neutro'],
  ['Muito tempo', 'neutro'],
  ['já falei', 'neutro'],
  // continua 😡
  ['Vou reclamar na Anatel', 'estressado'],
  ['Vou enviar uma reclamação para a Anatel', 'estressado'],
  ['Vou entrar na justiça', 'estressado'],
  ['Vou migrar para outro sistema', 'estressado'],
  ['Vou fechar com outra empresa', 'estressado'],
  ['Estou sem sistema desde ontem', 'estressado'],
  ['Isso é um lixo', 'estressado'],
  ['Até agora nada', 'estressado'],
  ['Até hoje ninguém resolveu', 'estressado'],
  ['Nunca mais tive retorno de vocês', 'estressado'],
  ['o boleto veio com valor errado de novo, que saco', 'estressado'],
  ['já falei isso, quantas vezes vou ter que repetir', 'estressado'],
  ['Nossa, que rapidez, 3 dias pra responder', 'estressado'],
];
let ok = 0;
for (const [t, esp] of casos) {
  const r = IXCOpa.humor.analisarTextos([t]); const pass = esp.split('|').includes(r.categoria); ok += pass;
  console.log(pass ? '✔' : '✘', r.categoria.padEnd(12), r.media.toFixed(2).padStart(5), JSON.stringify(t), r.detalhes[0].sinais.join(' · '));
}
console.log(`${ok}/${casos.length}`);
