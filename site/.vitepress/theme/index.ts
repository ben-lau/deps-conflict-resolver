import DefaultTheme from 'vitepress/theme-without-fonts';
import '@fontsource-variable/space-grotesk';
import '@fontsource/ibm-plex-mono/latin-400.css';
import './theme.css';
import Layout from './Layout.vue';

export default { extends: DefaultTheme, Layout };
