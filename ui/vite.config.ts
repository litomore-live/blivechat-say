import {readFileSync} from 'node:fs';
import react from '@vitejs/plugin-react';
import {defineConfig, type Plugin} from 'vite';
import {demoMeta} from './src/demo-meta.ts';

function staticDemo(): Plugin {
  const url = 'https://litomore-live.github.io/blivechat-say/';
  const {title, description} = demoMeta.en;
  const preview = 'social-preview.png';
  const image = url + preview;
  const alt = 'blivechat-say · From chat to speech. A pixel art streamer wearing headphones beside an audio player.';
  const app = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: 'blivechat-say',
    url, description, image,
    inLanguage: ['en', 'zh-CN'],
    applicationCategory: 'MultimediaApplication',
    operatingSystem: 'Any',
  };

  return {
    name: 'static-demo',
    generateBundle() {
      const source = readFileSync(new URL('../docs/' + preview, import.meta.url));
      this.emitFile({type: 'asset', fileName: preview, source});
    },
    transformIndexHtml(html) {
      return html.replace('<head>', `<head>
    <meta http-equiv="Content-Security-Policy" content="connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'" />`)
        .replace(/<title>.*?<\/title>/u, `<title>${title}</title>
    <meta name="description" content="${description}" />
    <link rel="canonical" href="${url}" />
    <meta name="robots" content="max-image-preview:large" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="LitoMore Live" />
    <meta property="og:url" content="${url}" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:image" content="${image}" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:width" content="1280" />
    <meta property="og:image:height" content="640" />
    <meta property="og:image:alt" content="${alt}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${title}" />
    <meta name="twitter:description" content="${description}" />
    <meta name="twitter:image" content="${image}" />
    <meta name="twitter:image:alt" content="${alt}" />
    <script type="application/ld+json">${JSON.stringify(app)}</script>`)
        .replace('</body>', `  <noscript>
      <main style="margin: 3rem auto; padding: 1rem; max-width: 44rem; line-height: 1.7">
        <h1>${title}</h1>
        <p>${description}</p>
        <p lang="zh-CN">${demoMeta['zh-CN'].description}</p>
        <p>Enable JavaScript to try the demo or <a href="https://github.com/litomore-live/blivechat-say">read the setup guide on GitHub</a>.</p>
      </main>
    </noscript>
  </body>`);
    },
  };
}

export default defineConfig(({mode}) => {
  const demo = mode === 'demo';
  return {
    plugins: [react(), demo && staticDemo()],
    define: {__STATIC_DEMO__: demo},
    base: demo ? './' : '/',
    build: demo ? {outDir: 'demo-dist', modulePreload: false} : {},
    ...(demo && {envDir: false, publicDir: false}),
  };
});
