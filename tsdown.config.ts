import { readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { defineConfig } from 'tsdown'
import type { TsdownPlugin } from 'tsdown'

const CSS_PREFIX = '\0dsh-browser-annotate-css:'
const CSS_SUFFIX = '.mjs'
/** Rename class selectors outside quoted strings/attribute values. */
function renameClasses(css: string, classes: Record<string, string>): string {
  let out = ''
  let quote: string | null = null
  for (let index = 0; index < css.length; index += 1) {
    const character = css[index] ?? ''
    if (quote !== null) {
      out += character
      if (character === '\\') {
        index += 1
        out += css[index] ?? ''
      } else if (character === quote) {
        quote = null
      }
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
      out += character
      continue
    }
    if (character === '.' && /[-_a-zA-Z]/u.test(css[index + 1] ?? '')) {
      let end = index + 1
      while (end < css.length && /[\w-]/u.test(css[end] ?? '')) end += 1
      const name = css.slice(index + 1, end)
      classes[name] ??= `dba_${name}`
      out += `.${classes[name]}`
      index = end - 1
      continue
    }
    out += character
  }
  return out
}


/**
 * Minimal CSS-module compiler for this bundle. The forked browser UI only
 * uses one class-mapped stylesheet, so a deterministic local prefix is enough
 * and avoids pulling in a stylesheet toolchain unavailable to profile builds.
 */
function cssModulePlugin(id: string): TsdownPlugin {
  return {
    name: 'browser-annotate-css-modules',
    resolveId: {
      order: 'pre',
      handler(source, importer) {
        if (!source.endsWith('.module.css') || importer === undefined) return null
        const path = relative(import.meta.dirname, resolve(dirname(importer), source)).replaceAll('\\', '/')
        return CSS_PREFIX + path + CSS_SUFFIX
      },
    },
    load(virtualId) {
      if (!virtualId.startsWith(CSS_PREFIX)) return null
      const path = virtualId.slice(CSS_PREFIX.length, -CSS_SUFFIX.length)
      const file = resolve(import.meta.dirname, path)
      this.addWatchFile(file)
      // Comments are not emitted and their apostrophes must not enter the
      // quote tracker that protects attribute values from class renaming.
      const source = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        // CSS Modules' :global(...) wrapper must become its inner selector; the
        // pattern allows one nested pair, which covers :global(html:has(...)).
        .replace(/:global\(((?:[^()]|\([^()]*\))*)\)/g, '$1')
      const classes: Record<string, string> = {}
      const css = renameClasses(source, classes)
      const serialized = JSON.stringify(classes)
      const stylesheet = JSON.stringify(css)
      return [
        `const css = ${stylesheet};`,
        `const tagId = ${JSON.stringify(`${id}/${path}`)};`,
        'if (typeof document !== \'undefined\') {',
        `  const selector = 'style[data-plugin-css=' + JSON.stringify(tagId) + ']';`,
        '  const existing = document.querySelector(selector);',
        '  const tag = existing === null ? document.createElement(\'style\') : existing;',
        `  tag.dataset.plugin = ${JSON.stringify(id)};`,
        '  tag.dataset.pluginCss = tagId;',
        '  tag.textContent = css;',
        '  if (existing === null) document.head.appendChild(tag);',
        '}',
        `export default ${serialized};`,
      ].join('\n')
    },
  }
}

const id = '@local/dsh-browser-annotate'

export default defineConfig({
  entry: { client: 'src/client/index.ts' },
  outDir: 'lib',
  format: 'cjs',
  platform: 'browser',
  target: 'es2024',
  dts: false,
  clean: false,
  sourcemap: false,
  deps: {
    neverBundle: [/^@deepseek-ai\//, 'react', 'react/jsx-runtime', 'react-dom'],
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    'import.meta.env.MODE': JSON.stringify('production'),
    'import.meta.env': JSON.stringify({ MODE: 'production' }),
  },
  plugins: [cssModulePlugin(id)],
  outputOptions: {
    entryFileNames: 'client.js',
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(id)}, factory: (require) => {`,
    footer: 'return module.exports; } });',
    intro: 'var module = { exports: {} }; var exports = module.exports;',
  },
})
