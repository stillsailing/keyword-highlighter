import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

// https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'Keyword Highlighter',
    description:
      '下划线高亮网页关键字，点击查看术语解释。内置计算机行业默认词库，支持自定义配置并跨浏览器同账号同步。',
    // `storage` 用于持久化与同步配置；高亮发生在所有页面，故请求全站 host 权限。
    permissions: ['storage', 'contextMenus'],
    host_permissions: ['<all_urls>'],
  },
  // 本扩展不收集任何用户数据（仅将配置存入浏览器自带的同步存储）。
  suppressWarnings: {
    firefoxDataCollection: true,
  },
  vite: () => ({
    plugins: [tailwindcss()],
  }),
});
