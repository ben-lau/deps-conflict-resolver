import { useData, withBase } from 'vitepress';

export function useLocale() {
  const { lang, theme } = useData();
  const t = (zh: string, en: string) => (lang.value.startsWith('en') ? en : zh);
  const link = (page: string) => withBase(t('/', '/en/') + page + '.html');
  return { t, link, version: theme.value.version as string };
}
