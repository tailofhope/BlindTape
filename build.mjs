import { build, context } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { readFile, writeFile, mkdir } from 'node:fs/promises'

const { values } = parseArgs({ options: { watch: { type: 'boolean' }, cases: { type: 'string' } } })
const customDeck = values.cases ? resolve(values.cases) : null
await mkdir('dist', { recursive: true })
const options = {
  entryPoints: ['src/main.tsx'],
  bundle: true,
  outfile: 'dist/app.js',
  write: false,
  minify: true,
  target: ['safari16.4', 'chrome111'],
  legalComments: 'inline',
  loader: { '.svg': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'offline-html',
      setup(builder) {
        if (customDeck) {
          builder.onLoad({ filter: /[/\\]data[/\\]cases\.json$/ }, async () => {
            execFileSync('python3', ['scripts/extend_cases.py', '--verify', customDeck], { stdio: 'inherit' })
            return { loader: 'json', contents: await readFile(customDeck, 'utf8'), watchFiles: [customDeck] }
          })
        }
        builder.onEnd(async ({ outputFiles, errors }) => {
          if (errors.length) return
          const content = (ext) => outputFiles.find((f) => f.path.endsWith(ext)).text
          const icon = (await readFile('src/icon.svg')).toString('base64')
          const notices = (
            await Promise.all(['LICENSE', 'THIRD_PARTY_NOTICES.txt'].map((path) => readFile(path, 'utf8')))
          ).join('\n')
          const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src https://api.deepseek.com https://open.bigmodel.cn http://127.0.0.1:1234/v1/chat/completions; base-uri 'none'; form-action 'none'">
<title>BlindTape · 盘感训练</title>
<link rel="icon" href="data:image/svg+xml;base64,${icon}">
<style>${content('.css')}</style>
</head>
<body><template id="license-notices">${notices.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</template><div id="root"></div><script>${content('.js').replace(/<\/script/gi, '<\\/script')}</script></body>
</html>`
          await writeFile('dist/index.html', html)
          console.log('Built dist/index.html')
        })
      },
    },
  ],
}
if (values.watch) {
  await (await context(options)).watch()
} else await build(options)
