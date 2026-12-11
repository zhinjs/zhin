import { useEffect, useState } from 'react';
import type { WorkbenchLocale } from './types.js';

export function detectLocale(): WorkbenchLocale {
  if (typeof document !== 'undefined') {
    const lang = document.documentElement.lang?.toLowerCase();
    if (lang?.startsWith('en')) return 'en';
    if (lang?.startsWith('zh')) return 'zh-CN';
  }
  if (typeof navigator !== 'undefined') {
    const navLang = navigator.language?.toLowerCase();
    if (navLang?.startsWith('en')) return 'en';
  }
  return 'zh-CN';
}

export function useWorkbenchLocale(): WorkbenchLocale {
  const [locale, setLocale] = useState<WorkbenchLocale>(detectLocale);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => {
      setLocale(detectLocale());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['lang'],
    });
    return () => observer.disconnect();
  }, []);

  return locale;
}

export function pickText(locale: WorkbenchLocale, zh: string, en: string): string {
  return locale === 'en' ? en : zh;
}

export function pickFieldText(
  locale: WorkbenchLocale,
  fallback: string | undefined,
  i18n?: Readonly<Record<string, string>>,
): string | undefined {
  if (i18n) {
    const direct = i18n[locale] ?? i18n[locale === 'en' ? 'en' : 'zh-CN'];
    if (direct) return direct;
  }
  return fallback;
}
