import * as esbuild from 'esbuild';
import { mkdir, copyFile, cp } from 'node:fs/promises';

const watch = process.argv.includes('--watch');
const OUT_DIR = 'dist';

/** @type {esbuild.BuildOptions} */
const shared = {
  bundle: true,
  minify: !watch,
  sourcemap: watch ? 'inline' : false,
  logLevel: 'info',
  legalComments: 'none'
};

/** @type {esbuild.BuildOptions} */
const extensionOptions = {
  ...shared,
  entryPoints: ['src/extension.ts'],
  outfile: `${OUT_DIR}/extension.js`,
  platform: 'node',
  format: 'cjs',
  target: 'node16',
  external: ['vscode']
};

/** @type {esbuild.BuildOptions} */
const webviewOptions = {
  ...shared,
  entryPoints: ['media-src/webview.ts'],
  outfile: `${OUT_DIR}/media/webview.bundle.js`,
  platform: 'browser',
  format: 'iife',
  target: 'es2020',
  loader: {
    '.woff': 'dataurl',
    '.woff2': 'dataurl',
    '.ttf': 'dataurl',
    '.eot': 'dataurl',
    '.pfb': 'dataurl'
  }
};

async function copyAssets() {
  await mkdir(`${OUT_DIR}/media`, { recursive: true });
  await copyFile('media-src/preview.css', `${OUT_DIR}/media/preview.css`);
  await copyFile(
    'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.js',
    `${OUT_DIR}/media/pdf.worker.min.js`
  );
  await cp('node_modules/pdfjs-dist/standard_fonts', `${OUT_DIR}/media/standard_fonts`, {
    recursive: true
  });
}

async function main() {
  await copyAssets();

  if (watch) {
    const extensionCtx = await esbuild.context(extensionOptions);
    const webviewCtx = await esbuild.context(webviewOptions);
    await Promise.all([extensionCtx.watch(), webviewCtx.watch()]);
    console.log('[watch] 监听中，修改源码后自动重建…');
    return;
  }

  await Promise.all([esbuild.build(extensionOptions), esbuild.build(webviewOptions)]);
  console.log(`[build] 完成：${OUT_DIR}/extension.js + ${OUT_DIR}/media/`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
