// Bundle the same entry point, Three.js and all visual assets into a file:// viewer.
import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const out = resolve(process.argv[2] || 'downloads/哪吒/浴火/哪吒·浴火.html');
const [page, style, script, license] = await Promise.all([
  readFile('nezha.html', 'utf8'),
  readFile('src/nezha/stage.css', 'utf8'),
  build({
    bundle: true,
    entryPoints: ['src/nezha/main.ts'],
    format: 'iife',
    tsconfigRaw: { compilerOptions: { alwaysStrict: true, useDefineForClassFields: true } },
    loader: { '.jpg': 'dataurl' },
    minify: true,
    plugins: [
      {
        name: 'inline-stance-worker',
        setup(bundler) {
          bundler.onResolve({ filter: /\.worker\.ts\?worker&inline$/ }, (args) => ({
            path: resolve(args.resolveDir, args.path.split('?')[0]),
            namespace: 'inline-worker',
          }));
          bundler.onLoad({ filter: /.*/, namespace: 'inline-worker' }, async ({ path }) => {
            const source = await build({
              entryPoints: [path],
              bundle: true,
              minify: true,
              format: 'iife',
              target: 'es2022',
              write: false,
              tsconfigRaw: { compilerOptions: { alwaysStrict: true, useDefineForClassFields: true } },
            });
            const js = JSON.stringify(source.outputFiles[0].text);
            return {
              contents: `export default class extends Worker {
            constructor(){
              const url=URL.createObjectURL(new Blob([${js}],{type:'text/javascript'}));
              try{super(url)}finally{URL.revokeObjectURL(url)}
            }
          }`,
              loader: 'js',
            };
          });
        },
      },
    ],
    target: 'es2022',
    write: false,
  }),
  readFile(new URL('../LICENSE', import.meta.resolve('three')), 'utf8'),
]);
const html = page
  .replace('<html lang="zh-CN">', (tag) =>
    process.argv.includes('--profile')
      ? '<html lang="zh-CN" data-start="view=right&amp;mode=shape&amp;still=1&amp;closeup=1">'
      : process.argv.includes('--face')
        ? '<html lang="zh-CN" data-start="view=face&amp;still=1&amp;closeup=1">'
        : tag,
  )
  .replace(/<link rel="stylesheet" href="\/src\/nezha\/stage\.css"\s*\/?>/, () => `<style>${style}</style>`)
  .replace(
    '<script type="module" src="/src/nezha/main.ts"></script>',
    () => `<!-- Three.js\n${license}-->\n<script>${script.outputFiles[0].text}</script>`,
  );
if (!html.includes('<style>') || !html.includes('<!-- Three.js') || html.includes('src="/src/nezha/')) {
  throw new Error('无法内联样式或三维脚本，请检查 nezha.html 的入口。');
}
await mkdir(dirname(out), { recursive: true });
await writeFile(out, html);
console.log(out);
