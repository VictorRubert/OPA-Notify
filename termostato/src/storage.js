/* =========================================================
   PERSISTÊNCIA (chrome.storage.local)
   - humor:      último humor medido por atendimento (para a lista)
   - bloqueados: atendimentos em que alguém DESMARCOU a pendência
                 (na mão, pelo menu, ou pela aba "Pendências" do popup)
                 → a extensão NUNCA marca de novo, mesmo que a conversa seja
                 recarregada sem a mensagem "desmarcou pendência externa"

   Não guardamos o texto das mensagens, só categoria/nota/horário.
   Mantém um cache em memória para leitura síncrona.
   ========================================================= */

IXCOpa.storage = (function () {
  const KEY = 'ixcOpa';
  let dados = { humor: {}, bloqueados: {}, marcados: {} };
  let carregado = false;
  let salvarTimer = null;

  const temChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;

  function carregar() {
    return new Promise((resolve) => {
      if (!temChrome) { carregado = true; return resolve(); }
      chrome.storage.local.get(KEY, (res) => {
        if (res && res[KEY]) dados = { humor: {}, bloqueados: {}, marcados: {}, ...res[KEY] };
        limparAntigos();
        carregado = true;
        resolve();
      });
    });
  }

  // Junta o que está salvo (outra aba do Opa pode ter gravado) com o que está em memória.
  // Bloqueio nunca se perde: uma aba não apaga o bloqueio gravado por outra.
  const removidosMarcados = new Set(); // ids que ESTA aba viu desmarcados
  function mesclar(salvo) {
    if (!salvo) return;
    dados.bloqueados = { ...(salvo.bloqueados || {}), ...dados.bloqueados };
    const humor = { ...(salvo.humor || {}) };
    for (const [id, v] of Object.entries(dados.humor)) if (!humor[id] || (v.ts || 0) >= (humor[id].ts || 0)) humor[id] = v;
    dados.humor = humor;
    const marcados = { ...(salvo.marcados || {}), ...dados.marcados };
    removidosMarcados.forEach((id) => delete marcados[id]);
    dados.marcados = marcados;
  }

  function gravar() {
    if (!IXCOpa.contextoValido()) return; // extensão recarregada sem F5 na aba
    try {
      chrome.storage.local.get(KEY, (res) => {
        if (!IXCOpa.contextoValido()) return;
        mesclar(res && res[KEY]);
        chrome.storage.local.set({ [KEY]: dados });
      });
    } catch (e) { /* idem */ }
  }

  function salvar(agora = false) {
    if (!temChrome) return;
    clearTimeout(salvarTimer);
    if (agora) gravar();
    else salvarTimer = setTimeout(gravar, 300);
  }

  // Outra aba gravou: traz os bloqueios/marcações dela
  if (temChrome && chrome.storage.onChanged) {
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[KEY] && changes[KEY].newValue) mesclar(changes[KEY].newValue);
      });
    } catch (e) { /* ignora */ }
  }

  function limparAntigos() {
    const limite = Date.now() - IXCOpa.CONFIG.HUMOR_CACHE_DIAS * 86400000;
    for (const grupo of ['humor', 'bloqueados', 'marcados']) {
      if (!dados[grupo]) dados[grupo] = {};
      for (const [id, v] of Object.entries(dados[grupo])) {
        if ((v.ts || 0) < limite) delete dados[grupo][id];
      }
    }
  }

  // ---- humor ----
  function getHumor(id) {
    return dados.humor[id] || null;
  }
  function setHumor(id, resultado) {
    const atual = dados.humor[id];
    const novo = { categoria: resultado.categoria, media: +resultado.media.toFixed(2), n: resultado.detalhes.length, ts: Date.now() };
    if (atual && atual.categoria === novo.categoria && atual.media === novo.media && atual.n === novo.n) return;
    dados.humor[id] = novo;
    salvar();
  }

  // ---- bloqueio de pendência ----
  function isBloqueado(id) {
    return !!dados.bloqueados[id];
  }
  function bloquear(id) {
    if (!id) return;
    dados.bloqueados[id] = { ts: Date.now() };
    salvar(true); // grava na hora: um F5 logo depois não pode perder o bloqueio
  }

  function desbloquear(id) {
    if (!dados.bloqueados[id]) return;
    delete dados.bloqueados[id];
    salvar();
  }

  // ---- pendência que a extensão VIU marcada no menu ("Desmarcar pendência externa" / ✓) ----
  // Evita reabrir menus em atendimentos já marcados cuja mensagem "marcou…" não está carregada.
  function isMarcadoConhecido(id) {
    return !!dados.marcados[id];
  }
  function setMarcadoConhecido(id, sim) {
    if (sim) { removidosMarcados.delete(id); dados.marcados[id] = { ts: Date.now() }; }
    else if (dados.marcados[id]) { removidosMarcados.add(id); delete dados.marcados[id]; }
    else return;
    salvar();
  }

  // Atendimentos que a extensão sabe que estão marcados (para a aba "Pendências" do popup)
  function listarMarcados() {
    return Object.entries(dados.marcados).map(([id, v]) => ({ id, ts: v.ts || 0 }));
  }

  return { carregar, getHumor, setHumor, isBloqueado, bloquear, desbloquear, isMarcadoConhecido, setMarcadoConhecido, listarMarcados, get carregado() { return carregado; } };
})();
