import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

export default defineConfig(({mode}) => {
  const demo = mode === 'demo';
  return {
    plugins: [react(), demo && {
      name: 'static-demo',
      transformIndexHtml(html: string) {
        return html.replace('<head>', `<head>
    <meta http-equiv="Content-Security-Policy" content="connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'" />`)
          .replace('blivechat-say · Speech console', 'blivechat-say · Interactive demo');
      },
    }],
    define: {__STATIC_DEMO__: demo},
    base: demo ? './' : '/',
    build: demo ? {outDir: 'demo-dist', modulePreload: false} : {},
    ...(demo && {envDir: false, publicDir: false}),
  };
});
