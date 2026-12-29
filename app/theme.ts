import { useState } from 'react';
type Theme = 'light' | 'dark';

export function useRiderTheme() {
  const [theme, setTheme] = useState<Theme>(() => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  function toggleTheme() {
    const next = theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', next === 'dark' ? '#131415' : '#f4f5f5');
    try { localStorage.setItem('rider-theme', next); } catch { /* Storage may be disabled. */ }
    setTheme(next);
  }
  return { theme, toggleTheme };
}
