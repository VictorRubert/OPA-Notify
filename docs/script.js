(() => {
  const menu = document.getElementById('menuButton');
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  const search = document.getElementById('docSearch');
  const links = [...document.querySelectorAll('#docNav a')];
  const sections = [...document.querySelectorAll('.doc-section')];
  const themeSwitch = document.getElementById('themeSwitch');

  function updateThemeSwitch() {
    const dark = document.documentElement.dataset.theme !== 'light';
    themeSwitch.setAttribute('aria-checked', String(dark));
    themeSwitch.title = dark ? 'Alternar para tema claro' : 'Alternar para tema escuro';
    document.querySelector('meta[name="theme-color"]').content = dark ? '#111b28' : '#ffffff';
  }
  updateThemeSwitch();
  themeSwitch.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('termofy-docs-theme', next); } catch (_) {}
    updateThemeSwitch();
  });

  function closeMenu() {
    sidebar.classList.remove('open');
    backdrop.hidden = true;
    menu.setAttribute('aria-expanded', 'false');
    menu.setAttribute('aria-label', 'Abrir menu');
  }
  menu.addEventListener('click', () => {
    const open = !sidebar.classList.contains('open');
    sidebar.classList.toggle('open', open);
    backdrop.hidden = !open;
    menu.setAttribute('aria-expanded', String(open));
    menu.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
  });
  backdrop.addEventListener('click', closeMenu);
  links.forEach(link => link.addEventListener('click', closeMenu));

  function normalize(value) {
    return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }
  const searchable = links.map(link => ({
    link,
    text: normalize(link.textContent + ' ' + (document.getElementById(link.hash.slice(1))?.textContent || ''))
  }));
  search.addEventListener('input', () => {
    const query = normalize(search.value.trim());
    let visible = 0;
    searchable.forEach(item => {
      item.link.hidden = Boolean(query) && !item.text.includes(query);
      if (!item.link.hidden) visible++;
    });
    document.querySelectorAll('#docNav .nav-heading').forEach(heading => {
      let next = heading.nextElementSibling;
      let groupVisible = false;
      while (next && !next.classList.contains('nav-heading')) {
        if (next.tagName === 'A' && !next.hidden) groupVisible = true;
        next = next.nextElementSibling;
      }
      heading.hidden = !groupVisible;
    });
    document.getElementById('noResults').hidden = visible !== 0;
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      closeMenu();
      if (document.activeElement === search) search.blur();
    }
    if (event.key === '/' && !event.altKey && !event.ctrlKey && !event.metaKey && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
      event.preventDefault();
      if (matchMedia('(max-width: 800px)').matches && !sidebar.classList.contains('open')) menu.click();
      search.focus();
    }
  });
  const byId = new Map(links.map(link => [link.hash.slice(1), link]));
  const observer = new IntersectionObserver(entries => {
    const first = entries.filter(entry => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
    if (!first) return;
    links.forEach(link => { link.classList.remove('active'); link.removeAttribute('aria-current'); });
    const link = byId.get(first.target.id);
    if (link) { link.classList.add('active'); link.setAttribute('aria-current', 'location'); }
  }, { rootMargin: '-100px 0px -65% 0px' });
  sections.forEach(section => observer.observe(section));
})();
