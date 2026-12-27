(function () {
  var preference = 'auto';
  try { preference = JSON.parse(localStorage.getItem('watchlist.appearance') || '"auto"'); } catch (_) {}
  document.documentElement.dataset.theme = preference === 'light' || preference === 'dark' ? preference : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}());
