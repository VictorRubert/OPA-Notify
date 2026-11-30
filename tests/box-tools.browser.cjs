const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/lib/chromium/chromium', headless: true });
  try {
    const page = await browser.newPage();
    await page.route('https://suporte.ixcsoft.com.br/**', route => route.fulfill({ contentType: 'text/html', body: '<html><body></body></html>' }));
    await page.goto('https://suporte.ixcsoft.com.br/');
    await page.evaluate(() => {
      window.opened = [];
      window.open = (...args) => window.opened.push(args);
      document.body.innerHTML = '<div class="dialog_panel"><div class="listagemChavesLogins">' +
        '<a title="Abrir link" href="https://cliente.example.br:8443/portal">https://cliente.example.br:8443/portal</a>' +
        '<a title="Abrir link" href="http://192.0.2.10:8080/">192.0.2.10</a>' +
        '<a title="Outro" href="https://nao-mudar.example/">Outro</a></div></div>';
    });
    await page.addScriptTag({ path: path.resolve(__dirname, '../integrations/box-tools/opa-externo.js') });
    assert.deepEqual(await page.locator('.listagemChavesLogins a').evaluateAll(links => links.map(link => link.href)), [
      'https://cliente.example.br:8443/adm.php', 'http://192.0.2.10:8080/adm.php', 'https://nao-mudar.example/'
    ]);
    await page.evaluate(() => {
      document.body.insertAdjacentHTML('beforeend', '<div class="dialog_panel"><div class="listagemChavesLogins"><a title="Abrir link" href="https://novo.example/">https://novo.example/</a></div></div>');
    });
    await page.waitForFunction(() => document.querySelectorAll('.listagemChavesLogins a')[3].href === 'https://novo.example/adm.php');
    await page.evaluate(() => {
      document.body.insertAdjacentHTML('beforeend', '<div class="flex items-center justify-between"><p>URL</p><button class="group/url"><p>https://painel.example:9443/path</p></button></div>' +
        '<div class="flex items-center justify-between"><p>IP externo</p><button class="group/copy"><p>192.0.2.20</p></button></div>');
    });
    await page.locator('button.group\\/url').click();
    await page.locator('button.group\\/copy').click();
    assert.deepEqual(await page.evaluate(() => window.opened.map(args => args[0])), [
      'https://painel.example:9443/adm.php', 'http://192.0.2.20/adm.php'
    ]);

    const off = await browser.newPage();
    await off.route('https://ixc.example/**', route => route.fulfill({ contentType: 'text/html', body: '<html><body></body></html>' }));
    await off.goto('https://ixc.example/adm.php');
    await off.evaluate(() => { window.chrome = { storage: { local: { get: async () => ({ opaDevToolsEnabled: false }) } } }; });
    await off.addScriptTag({ path: path.resolve(__dirname, '../modules/externo/ixc-dev-tools/content.bundle.js') });
    assert.equal(await off.locator('body').innerHTML(), '');
    console.log('Box Tools integration: redirect and disabled Dev Tools OK');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
