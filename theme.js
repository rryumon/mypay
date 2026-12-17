// Тема ставится до первой отрисовки, иначе светлая тема мелькнёт тёмной. Тёмная тема без атрибута.
try {
  const t = JSON.parse(localStorage.getItem('traty.v1'))?.settings?.theme;
  if (t === 'light' || t === 'auto') document.documentElement.dataset.theme = t;
} catch { /* испорченные данные разбирает app.js */ }
