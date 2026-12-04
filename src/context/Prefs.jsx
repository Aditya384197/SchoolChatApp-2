import React, { createContext, useContext, useEffect, useState } from 'react';
import { translations } from '../i18n';

const PrefsContext = createContext(null);

// Languages shown in Settings (each name is written in its own script).
export const LANGUAGES = [
  { code: 'hi', label: 'हिंदी', locale: 'hi-IN' },
  { code: 'en', label: 'English', locale: 'en-IN' },
  { code: 'te', label: 'తెలుగు', locale: 'te-IN' },
  { code: 'mr', label: 'मराठी', locale: 'mr-IN' },
  { code: 'pa', label: 'ਪੰਜਾਬੀ', locale: 'pa-IN' },
];

export const THEME_OPTIONS = [
  { value: 'light', label: 'लाइट', labelEn: 'Light', accent: '#1769e8', soft: '#eaf2ff', dark: false },
  { value: 'dark', label: 'डार्क', labelEn: 'Dark', accent: '#4c91ff', soft: '#20385c', dark: true },
  { value: 'ocean', label: 'ओशन', labelEn: 'Ocean', accent: '#0e929d', soft: '#dff7f7', dark: false },
  { value: 'violet', label: 'वायलेट', labelEn: 'Violet', accent: '#8054d7', soft: '#f0eaff', dark: false },
  { value: 'emerald', label: 'एमराल्ड', labelEn: 'Emerald', accent: '#15966a', soft: '#e0f7ed', dark: false },
  { value: 'rose', label: 'रोज़', labelEn: 'Rose', accent: '#d44778', soft: '#ffedf3', dark: false },
  { value: 'sunset', label: 'सनसेट', labelEn: 'Sunset', accent: '#d97728', soft: '#fff1df', dark: false },
  { value: 'midnight', label: 'मिडनाइट', labelEn: 'Midnight', accent: '#6795d8', soft: '#233b61', dark: true },
  { value: 'system', label: 'सिस्टम', labelEn: 'System', accent: '#64748b', soft: '#e9eef5', dark: null },
];

export function localeFor(lang) {
  return LANGUAGES.find(l => l.code === lang)?.locale || 'hi-IN';
}

// Shared chat-background pattern styles -- used on the home (contacts) screen,
// inside an open chat's message area, and as the small preview swatch in
// Settings -> Background, so all three always show exactly the same pattern.
export function backgroundPatternStyle(name) {
  switch (name) {
    case 'dots':
      return { backgroundImage: 'radial-gradient(circle, rgba(100,116,139,.20) 1px, transparent 1.4px)', backgroundSize: '18px 18px' };
    case 'grid':
      return { backgroundImage: 'linear-gradient(rgba(100,116,139,.12) 1px, transparent 1px), linear-gradient(90deg, rgba(100,116,139,.12) 1px, transparent 1px)', backgroundSize: '26px 26px' };
    case 'waves':
      return { backgroundImage: 'radial-gradient(ellipse at 15% 15%, rgba(59,130,246,.10) 0 18%, transparent 19%), radial-gradient(ellipse at 85% 75%, rgba(34,197,94,.08) 0 16%, transparent 17%)' };
    case 'diagonal':
      return { backgroundImage: 'repeating-linear-gradient(135deg, rgba(100,116,139,.10) 0 1px, transparent 1px 18px)' };
    default:
      return undefined;
  }
}

function systemPrefersDark() {
  try { return window.matchMedia('(prefers-color-scheme: dark)').matches; } catch { return false; }
}

// The app theme is fully independent from the phone's theme: whatever the
// user picks here (Light / Dark) always wins. Only "System default" follows
// the phone. We always write an explicit data-theme + color-scheme, so the
// WebView can never force-darken a page the user set to Light.
function applyTheme(theme) {
  const option = THEME_OPTIONS.find(item => item.value === theme) || THEME_OPTIONS[0];
  const effective = option.dark === null ? (systemPrefersDark() ? 'dark' : 'light') : (option.dark ? 'dark' : 'light');
  const root = document.documentElement;
  root.setAttribute('data-theme', effective);
  root.setAttribute('data-palette', option.value);
  root.style.setProperty('--app-accent', option.accent);
  root.style.setProperty('--app-accent-soft', option.soft);
  root.style.colorScheme = effective === 'dark' ? 'dark' : 'only light';
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.setAttribute('content', effective === 'dark' ? 'dark' : 'only light');
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute('content', option.dark ? '#101827' : option.accent));
}

export function PrefsProvider({ children }) {
  const [lang, setLangState] = useState(() => {
    const saved = localStorage.getItem('schoolChatLang') || 'en';
    return translations[saved] ? saved : 'en';
  });
  const [theme, setThemeState] = useState(() => { const saved = localStorage.getItem('schoolChatTheme') || 'system'; return THEME_OPTIONS.some(item => item.value === saved) ? saved : 'system'; });
  const [background, setBackgroundState] = useState(() => localStorage.getItem('schoolChatBackground') || 'none');

  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system') return undefined;
    let mq;
    try { mq = window.matchMedia('(prefers-color-scheme: dark)'); } catch { return undefined; }
    const onChange = () => applyTheme('system');
    if (mq.addEventListener) mq.addEventListener('change', onChange); else mq.addListener?.(onChange);
    return () => { if (mq.removeEventListener) mq.removeEventListener('change', onChange); else mq.removeListener?.(onChange); };
  }, [theme]);

  useEffect(() => { document.documentElement.setAttribute('lang', lang); }, [lang]);

  function setLang(next) { setLangState(next); localStorage.setItem('schoolChatLang', next); }
  function setTheme(next) { setThemeState(next); localStorage.setItem('schoolChatTheme', next); }
  function setBackground(next) { setBackgroundState(next); localStorage.setItem('schoolChatBackground', next); }

  const dict = translations[lang] || translations.en;
  const t = (key) => dict[key] || translations.en[key] || translations.hi[key] || key;

  return (
    <PrefsContext.Provider value={{ lang, setLang, theme, setTheme, background, setBackground, t }}>
      {children}
    </PrefsContext.Provider>
  );
}

export function usePrefs() {
  const ctx = useContext(PrefsContext);
  if (!ctx) throw new Error('usePrefs must be used inside PrefsProvider');
  return ctx;
}
