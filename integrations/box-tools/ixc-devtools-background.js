// Supports the bundled IXC Dev Tools content script on adm.php pages.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.action !== 'getDomain') return false;

  (async () => {
    const url = sender.tab?.url || (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.url;
    if (!url) throw new Error('Nenhuma aba com endereço disponível.');
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Endereço inválido.');
    return { domain: parsed.hostname };
  })().then(sendResponse).catch(error => {
    console.warn('IXC Dev Tools: domínio indisponível:', error);
    sendResponse({ status: 'error', message: 'Não foi possível obter o domínio da aba.' });
  });
  return true;
});
