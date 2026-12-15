import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const read = path => readFileSync(path, 'utf8')
const { name: local, private: isLocal, releaseName: name, scripts, devDependencies, ...manifest } = JSON.parse(read('package.json'))
assert.equal(isLocal, true)
assert.equal(name, '@shen866/dsh-browser-annotate')
assert.equal(manifest.license, 'MIT')
assert.match(manifest.version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
const tag = 'v' + manifest.version
if (process.env.GITHUB_REF_TYPE === 'tag') assert.equal(process.env.GITHUB_REF_NAME, tag)
const notes = read('docs/releases/' + tag + '.md')
const files = [
  'LICENSE', 'README.md', 'THIRD_PARTY_NOTICES.md', 'cordis.patch.yml', 'icon.svg',
  'lib/client.js', 'lib/index.js', 'lib/index.d.ts', 'docs/preview.png',
  ...['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh'].map(lang => 'locale/' + lang + '.json'),
]
const temp = mkdtempSync(join(tmpdir(), 'dsh-annotate-'))
const stage = join(temp, 'bundle')
const npm = (cwd, ...args) => execFileSync('npm', [...args, '--ignore-scripts', '--offline', '--no-audit', '--no-fund'], { cwd, encoding: 'utf8' })
const archive = 'dsh-browser-annotate.tgz'
try {
  // Keep the existing desktop link under its local identity. Only this isolated
  // staging directory gets a public name, matching patch and client loader ID.
  const pkg = { name, ...manifest, publishConfig: { access: 'public', registry: 'https://registry.npmjs.org/' } }
  for (const file of [...files, 'package.json']) {
    const target = join(stage, file)
    mkdirSync(dirname(target), { recursive: true })
    if (file.endsWith('.png')) {
      writeFileSync(target, readFileSync(file))
      continue
    }
    let data = file === 'package.json' ? JSON.stringify(pkg, null, 2) + '\n' : read(file)
    if (file === 'lib/client.js' || file === 'cordis.patch.yml') {
      assert.ok(data.includes(local), 'Expected local package reference in ' + file)
      data = data.replaceAll(local, name)
    }
    const blocked = /@local\/|\/Users\/|\/home\/|\/private\/|[A-Z]:\\Users\\|sourceMappingURL=|_authToken|BEGIN .*PRIVATE KEY|npm_[a-zA-Z0-9]{30,}|gh[pousr]_[a-zA-Z0-9]{30,}|[\w.+-]+@[\w.-]+\.\w{2,}/i
    if (blocked.test(data)) throw Error('Review potentially private content in ' + file)
    writeFileSync(target, data)
  }
  const [pack] = JSON.parse(npm(stage, 'pack', '--json'))
  assert.deepEqual(pack.files.map(f => f.path).sort(), [...files, 'package.json'].sort())
  const tar = join(stage, pack.filename)
  const sandbox = join(temp, 'install')
  mkdirSync(sandbox)
  writeFileSync(join(sandbox, 'package.json'), '{"private":true}')
  npm(sandbox, 'install', tar)
  const root = join(sandbox, 'node_modules', name)
  assert.equal(JSON.parse(read(join(root, 'package.json'))).name, name)
  assert.equal(typeof (await import(pathToFileURL(join(root, manifest.main)))).apply, 'function')
  assert.ok(read(join(root, manifest.dsh.bundle.patch)).includes("name: '" + name + "'"))
  const client = read(join(root, 'lib/client.js'))
  assert.ok(client.includes('id: "' + name + '"'))
  npm(sandbox, 'uninstall', name)
  assert.equal(existsSync(root), false)
  const bytes = readFileSync(tar)
  const digest = createHash('sha256').update(bytes).digest('hex')
  mkdirSync('release', { recursive: true })
  writeFileSync(resolve('release', archive), bytes)
  writeFileSync('release/SHA256SUMS', digest + '  ' + archive + '\n')
  writeFileSync('release/notes.md', notes)
  writeFileSync('release/client.js', client)
  console.log(pack.id, pack.files.length, 'files, install and removal passed, SHA256', digest)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
