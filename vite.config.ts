import { defineConfig, type Plugin } from 'vite'

/** 公開用に、スクリプトと見た目を1つのHTMLに埋め込む */
function singleFile(): Plugin {
  return {
    name: 'single-file',
    enforce: 'post',
    generateBundle(_o, bundle) {
      const html = bundle['index.html']
      if (!html || html.type !== 'asset') return
      let page = String(html.source)
      for (const [name, f] of Object.entries(bundle)) {
        if (f.type === 'chunk') {
          const code = f.code.replace(/<\/script/gi, '<\\/script')
          page = page.replace(/<script type="module"[^>]*><\/script>/, '').replace('</body>', () => `<script type="module">${code}</script>\n</body>`)
          delete bundle[name]
        } else if (name.endsWith('.css')) {
          page = page.replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${String(f.source)}</style>`)
          delete bundle[name]
        }
      }
      html.source = page
    },
  }
}

export default defineConfig({
  base: './',
  build: { target: 'safari16', cssCodeSplit: false, modulePreload: false, chunkSizeWarningLimit: 1200 },
  plugins: [singleFile()],
})
