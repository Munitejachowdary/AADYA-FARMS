(() => {
  const toggle = document.getElementById('mobileMenuToggle');
  const nav = document.getElementById('mainNavigation');
  const backdrop = document.getElementById('mobileMenuBackdrop');
  const close = document.getElementById('mobileMenuClose');
  const mobile = window.matchMedia('(max-width:760px)');
  function setOpen(open, restoreFocus = true) {
    document.body.classList.toggle('mobile-menu-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    backdrop.hidden = !open;
    nav.inert = mobile.matches && !open;
    if (open) close.focus();
    else if (restoreFocus) toggle.focus();
  }
  toggle.addEventListener('click', () => setOpen(true));
  close.addEventListener('click', () => setOpen(false));
  backdrop.addEventListener('click', () => setOpen(false));
  nav.addEventListener('click', event => {
    if (mobile.matches && event.target.closest('[data-view]')) setOpen(false);
  });
  document.addEventListener('keydown', event => {
    if (!document.body.classList.contains('mobile-menu-open')) return;
    if (event.key === 'Escape') setOpen(false);
    if (event.key === 'Tab') {
      const items = [...nav.querySelectorAll('button:not([hidden])')].filter(el => el.getClientRects().length);
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
  mobile.addEventListener('change', () => setOpen(false, false));
  setOpen(false, false);
})();
