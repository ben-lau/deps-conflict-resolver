import { defineConfigWithTheme, type DefaultTheme } from 'vitepress';
import { homepage, name, version } from '../../package.json';

const repo = 'https://github.com/ben-lau/deps-conflict-resolver';
const base = new URL(homepage).pathname;

function locale(english: boolean) {
  const t = (zh: string, en: string) => (english ? en : zh);
  const prefix = english ? '/en/' : '/';
  const item = (path: string, zh: string, en: string) => ({ link: prefix + path, text: t(zh, en) });
  const guide = [
    item('intro', '适用场景', 'When to use it'),
    item('start', '快速开始', 'Quick start'),
    item('workflow', '离线构建与 CI', 'Offline builds & CI'),
    item('integration', '构建器与工作区', 'Bundlers & workspaces'),
  ];
  const practice = [
    item('lab', '解析实验室', 'Resolution lab'),
    item('embedding', '跨版本嵌入', 'Cross-version embedding'),
    item('overrides', '修正声明与范围', 'Overrides & scope'),
  ];
  const reference = [
    item('config', '插件配置', 'Plugin options'),
    item('cli', '命令行', 'CLI'),
    item('api', '编程接口', 'JavaScript API'),
    item('diagnostics', '诊断与排错', 'Diagnostics'),
  ];
  const engineering = [
    item('architecture', '解析原理', 'Architecture'),
    item('history', '迭代与取舍', 'Design decisions'),
    item('benchmarks', '性能实测', 'Benchmarks'),
    item('releases', '版本记录', 'Releases'),
  ];
  const themeConfig: DefaultTheme.Config = {
    nav: [
      {
        text: t('指南', 'Guide'),
        link: prefix + 'start',
        activeMatch: '/(start|intro|workflow|integration)',
      },
      {
        text: t('交互示例', 'Examples'),
        link: prefix + 'lab',
        activeMatch: '/(lab|embedding|overrides)',
      },
      {
        text: t('参考', 'Reference'),
        link: prefix + 'config',
        activeMatch: '/(config|cli|api|diagnostics)',
      },
      {
        text: t('工程笔记', 'Engineering'),
        link: prefix + 'architecture',
        activeMatch: '/(architecture|history|benchmarks|releases)',
      },
    ],
    sidebar: [
      { text: t('使用指南', 'Guide'), items: guide },
      { text: t('动手实践', 'Examples'), items: practice },
      { text: t('参考手册', 'Reference'), items: reference },
      { text: t('工程笔记', 'Engineering'), items: engineering },
    ],
    outline: { label: t('本页目录', 'On this page'), level: 2 },
    docFooter: { prev: t('上一篇', 'Previous'), next: t('下一篇', 'Next') },
    editLink: {
      pattern: repo + '/edit/main/site/:path',
      text: t('在 GitHub 上编辑此页', 'Edit on GitHub'),
    },
    langMenuLabel: t('切换语言', 'Language'),
    returnToTopLabel: t('回到顶部', 'Back to top'),
    sidebarMenuLabel: t('目录', 'Menu'),
    darkModeSwitchLabel: t('夜间模式', 'Appearance'),
    lightModeSwitchTitle: t('切换到白天', 'Switch to day'),
    darkModeSwitchTitle: t('切换到夜晚', 'Switch to night'),
    skipToContentLabel: t('跳到主要内容', 'Skip to content'),
    notFound: {
      title: t('这班车不到这一站', 'This stop is missing'),
      quote: t('请检查链接，或从指南重新出发。', 'Check the URL or return to the guide.'),
      linkText: t('返回首页', 'Back home'),
      linkLabel: t('返回首页', 'Back home'),
    },
  };
  return {
    label: t('简体中文', 'English'),
    lang: t('zh-CN', 'en-US'),
    description: t(
      '在同一个 Vite 或 Webpack 项目中，按导入方为组件和宿主解析不同版本的 peer 依赖。',
      'Resolve peer dependency conflicts by importer in a single Vite or Webpack project.',
    ),
    themeConfig,
  };
}

export default defineConfigWithTheme<DefaultTheme.Config & { version?: string }>({
  title: name,
  base,
  lang: 'zh-CN',
  locales: { root: locale(false), en: locale(true) },
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: base + 'train.svg' }],
    ['meta', { name: 'theme-color', content: '#84cfff' }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:image', content: homepage + 'day.webp' }],
  ],
  sitemap: { hostname: homepage },
  transformHead({ pageData, siteData }) {
    if (pageData.isNotFound) return [];
    const path = pageData.relativePath.replace(/index\.md$/, '').replace(/\.md$/, '.html');
    const slug = path.replace(/^en\//, '');
    return [
      ['link', { rel: 'canonical', href: homepage + path }],
      ['link', { rel: 'alternate', hreflang: 'zh-CN', href: homepage + slug }],
      ['link', { rel: 'alternate', hreflang: 'en', href: homepage + 'en/' + slug }],
      ['meta', { property: 'og:title', content: pageData.title + ' · ' + name }],
      [
        'meta',
        { property: 'og:description', content: pageData.description || siteData.description },
      ],
    ];
  },
  markdown: { theme: { light: 'github-light', dark: 'github-dark' } },
  themeConfig: {
    logo: '/train.svg',
    siteTitle: name,
    version,
    socialLinks: [{ icon: 'github', link: repo }],
    search: {
      provider: 'local',
      options: {
        miniSearch: {
          options: {
            // Keep error codes intact and make Chinese phrases searchable without spaces.
            tokenize: (text: string) => text.match(/[\u3400-\u9fff]|[a-zA-Z0-9_]+/g) ?? [],
          },
          searchOptions: { combineWith: 'AND', prefix: true, fuzzy: false },
        },
        locales: {
          root: {
            translations: {
              button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' },
              modal: {
                noResultsText: '没有找到相关内容',
                resetButtonTitle: '清空搜索',
                displayDetails: '显示详情',
                backButtonTitle: '返回',
                footer: { selectText: '打开', navigateText: '切换', closeText: '关闭' },
              },
            },
          },
        },
      },
    },
  },
});
