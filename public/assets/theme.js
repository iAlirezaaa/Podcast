try {
  const savedTheme = localStorage.getItem('nemche:theme');
  if (savedTheme === 'light' || savedTheme === 'dark') document.documentElement.dataset.theme = savedTheme;
} catch { /* The default remains usable when storage is unavailable. */ }
