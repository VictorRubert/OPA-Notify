// Pendência externa: desmarcada não volta; clique manual em "Desmarcar" é lembrado;
// aba "Pendências" do popup lista e desmarca vários atendimentos.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.join(__dirname, '..');
const manifest = require('../manifest.json');
const card = (id, nome) => `<li itemid="${id}" data-tag-names=""><button><div class="flex-col"><p class="font-medium">${nome}</p><div class="flex-wrap"></div></div></button></li>`;
const html = `<main>
<button data-tutorial="customer-service-queue-in-progress" data-active="true"></button>
<section data-tutorial="customer-service-list"><button data-tutorial="customer-service-view-selector">Meus atendimentos</button>
<div style="height:300px;overflow:auto"><ul>${card('chat1', 'Empresa Um')}${card('chat2', 'Empresa Dois')}${card('chat3', 'Empresa Três')}</ul></div></section>
<div data-customer-service-id="chat1" data-tag-names="">
<div data-tutorial="chat-panel-information"><div><p>Nesta fila</p><p>6 minutos</p></div></div>
<div data-message-id="m1" data-sender-type="contact" data-message-date="2026-11-30T12:00:00Z"><span class="whitespace-pre-wrap">Preciso de ajuda</span></div>
<div data-message-id="s1" data-sender-type="system" data-message-date="2026-11-30T12:01:00Z">Fulano desmarcou pendência externa</div>
</div></main>`;

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/lib/chromium/chromium', headless: true });
  try {
    const origin = 'https://suporte.ixcsoft.com.br';
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.route(origin + '/**', r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
    await page.addInitScript(() => {
      window.saved = { termostatoPendingEnabled: true, termostatoHumorEnabled: false };
      window.changes = []; window.runtimeListeners = [];
      window.chrome = { runtime: { id: 'notify-test', getManifest: () => ({ version: '2.0.11' }), onMessage: { addListener: f => runtimeListeners.push(f) }, sendMessage: async () => ({ success: true }) }, storage: { local: {
        get: (keys, cb) => { const result = typeof keys === 'string' ? (keys in saved ? { [keys]: saved[keys] } : {}) : Array.isArray(keys) ? Object.fromEntries(keys.filter(k => k in saved).map(k => [k, saved[k]])) : { ...saved }; if (cb) { cb(JSON.parse(JSON.stringify(result))); return; } return Promise.resolve(result); },
        set: async values => { const delta = {}; for (const [k, v] of Object.entries(values)) { delta[k] = { newValue: JSON.parse(JSON.stringify(v)) }; saved[k] = JSON.parse(JSON.stringify(v)); } changes.forEach(f => f(delta, 'local')); }
      }, onChanged: { addListener: f => changes.push(f) } } };
      // Estado real da pendência de cada atendimento no "Opa"
      window.pend = { chat1: false, chat2: true, chat3: true };
      window.clicks = [];
      document.addEventListener('contextmenu', e => {
        const li = e.target.closest('li[itemid]'); if (!li) return;
        e.preventDefault();
        document.querySelector('[role="menu"]')?.remove();
        const id = li.getAttribute('itemid');
        const menu = document.createElement('div'); menu.setAttribute('role', 'menu'); menu.dataset.state = 'open';
        menu.style.cssText = 'position:fixed;top:10px;left:10px;width:220px;height:40px;background:#fff';
        const item = document.createElement('button'); item.setAttribute('role', 'menuitem');
        item.textContent = pend[id] ? 'Desmarcar pendência externa' : 'Pendência externa';
        item.onclick = () => { clicks.push(id); pend[id] = !pend[id]; menu.remove(); };
        menu.append(item); document.body.append(menu);
      });
      document.addEventListener('keydown', e => { if (e.key === 'Escape') document.querySelector('[role="menu"]')?.remove(); });
    });
    await page.goto(origin + '/customer-service/in-progress');
    for (const entry of manifest.content_scripts.filter(e => e.run_at === 'document_idle')) {
      for (const css of entry.css || []) await page.addStyleTag({ path: path.join(root, css) });
      for (const js of entry.js) await page.addScriptTag({ path: path.join(root, js) });
    }
    await page.waitForFunction(() => IXCOpa.storage.carregado && IXCOpa.CONFIG.PENDENCIA_ATIVA);

    // 1) "desmarcou" na conversa → grava o bloqueio e não marca
    await page.evaluate(() => IXCOpa.pendencia.check('teste'));
    await page.waitForFunction(() => (saved.ixcOpa?.bloqueados || {}).chat1);
    // 2) Releitura: a conversa recarrega SEM a mensagem "desmarcou" → continua sem marcar
    await page.evaluate(() => { document.querySelector('[data-message-id="s1"]').remove(); IXCOpa.pendencia.check('releitura'); });
    await page.waitForTimeout(1500);
    assert.deepEqual(await page.evaluate(() => clicks), [], 'desmarcada não pode ser remarcada na releitura');
    assert.equal(await page.evaluate(() => pend.chat1), false);
    // ... nem depois de recarregar a página (bloqueio salvo)
    assert.match(await page.evaluate(() => IXCOpa.pendencia.avaliar().motivo), /desmarcada antes/);

    // 3) Atendente desmarca na mão pelo menu do card (cliques reais)
    await page.locator('li[itemid="chat2"]').click({ button: 'right' });
    await page.locator('[role="menuitem"]').click();
    assert.deepEqual(await page.evaluate(() => clicks), ['chat2']);
    await page.waitForFunction(() => (saved.ixcOpa?.bloqueados || {}).chat2);

    // 4) Aba Pendências: lista (fila do Opa informa chat3) e desmarca em lote
    await page.evaluate(() => {
      IXCOpa.storage.setMarcadoConhecido('chat1', true); // extensão viu chat1 marcada
      pend.chat1 = true;
      window.postMessage({ source: 'opa-notify-queue-v1', kind: 'page', view: 'Meus atendimentos', page: 1, hasMore: false, items: [
        { id: 'chat1', protocol: 'OPA1', company: 'Empresa Um', externalPending: null },
        { id: 'chat2', protocol: 'OPA2', company: 'Empresa Dois', externalPending: false },
        { id: 'chat3', protocol: 'OPA3', company: 'Empresa Três', externalPending: true, pendingKeys: ['pendencia_externa'] }] }, location.origin);
    });
    await page.waitForTimeout(100);
    const send = message => page.evaluate(msg => new Promise(resolve => {
      let answered = false;
      for (const listener of runtimeListeners) {
        const keep = listener(msg, {}, r => { if (!answered) { answered = true; resolve(r); } });
        if (answered || keep === true) continue;
      }
      setTimeout(() => { if (!answered) resolve(null); }, 15000);
    }), message);
    const list = await send({ type: 'TERMOSTATO_PENDING_LIST' });
    assert.equal(list.success, true);
    assert.deepEqual(list.items.map(i => i.id).sort(), ['chat1', 'chat3']);
    assert.equal(list.items.find(i => i.id === 'chat3').protocol, 'OPA3');
    const result = await send({ type: 'TERMOSTATO_PENDING_UNMARK', ids: ['chat1', 'chat3'] });
    assert.equal(result.success, true, JSON.stringify(result));
    assert.deepEqual(result.results.map(r => r.ok), [true, true], JSON.stringify(result));
    assert.deepEqual(await page.evaluate(() => pend), { chat1: false, chat2: false, chat3: false });
    assert.equal(await page.locator('[role="menu"]').count(), 0, 'menus fechados');
    const bloq = await page.evaluate(() => Object.keys(saved.ixcOpa.bloqueados).sort());
    assert.deepEqual(bloq, ['chat1', 'chat2', 'chat3']);
    // Depois de desmarcar em lote, a extensão não volta a marcar
    await page.evaluate(() => IXCOpa.pendencia.check('depois-do-lote'));
    await page.waitForTimeout(1000);
    assert.equal(await page.evaluate(() => pend.chat1), false);

    // 5) Nunca clica quando o menu NÃO confirma que está marcada
    const again = await send({ type: 'TERMOSTATO_PENDING_UNMARK', ids: ['chat3'] });
    assert.equal(again.results[0].ok, true);
    assert.equal(again.results[0].jaEstava, true);
    assert.equal(await page.evaluate(() => pend.chat3), false, 'não pode marcar ao tentar desmarcar');
    assert.deepEqual(errors, []);
    await page.close();

    // The popup must send a removal to the tab that supplied its list.
    const popup = await browser.newPage();
    await popup.addInitScript(() => {
      window.pendingCalls = [];
      window.chrome = {
        storage: { local: { get: async () => ({}), set: async () => {} } },
        runtime: { sendMessage: async () => ({ success: true, history: [] }) },
        tabs: {
          query: async () => [{ id: 11, active: true }, { id: 22, active: false }],
          sendMessage: async (tabId, message) => {
            pendingCalls.push({ tabId, type: message.type });
            if (message.type === 'TERMOSTATO_PENDING_LIST') return tabId === 11
              ? { success: false, error: 'Aba sem fila pronta.' }
              : { success: true, items: [{ id: 'chat3', name: 'Empresa Três', protocol: 'OPA3', origins: ['opa'] }], queueReady: true, opaReportsPending: true };
            return tabId === 22
              ? { success: true, results: [{ id: 'chat3', ok: true }] }
              : { success: false, error: 'Aba incorreta.' };
          }
        }
      };
    });
    await popup.route('https://popup.example/**', route => {
      const name = new URL(route.request().url()).pathname.slice(1);
      if (name === 'content/tag-settings.js') return route.fulfill({ path: path.join(root, name) });
      if (!['popup.html', 'popup.css', 'popup.js'].includes(name)) return route.abort();
      return route.fulfill({ path: path.join(root, 'popup', name) });
    });
    await popup.goto('https://popup.example/popup.html');
    await popup.locator('#tab-pendencias').click();
    await popup.locator('#pendingList input[type="checkbox"]').waitFor();
    await popup.locator('#pendingList input[type="checkbox"]').check();
    await popup.locator('#pendingUnmark').click();
    await popup.waitForFunction(() => pendingCalls.some(call => call.type === 'TERMOSTATO_PENDING_UNMARK'));
    assert.deepEqual(await popup.evaluate(() => pendingCalls.filter(call => call.type === 'TERMOSTATO_PENDING_UNMARK').map(call => call.tabId)), [22]);
    await popup.close();
    console.log('PASS: desmarcada não volta na releitura, desmarcação manual pelo menu é lembrada, lista e desmarcação em lote.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
