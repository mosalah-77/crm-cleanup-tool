// Runs before the page paints so a remembered theme never flashes.
(() => {
  let t; try { t = localStorage.getItem('theme'); } catch { /* storage blocked */ }
  document.documentElement.dataset.theme = t === 'light' ? 'light' : 'dark';
})();
