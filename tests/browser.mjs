// Run the packaged client in Chromium. A same-origin frame implements the two
// Electron guest methods, so the serialized functions run in a separate DOM.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
try {
  const page = await browser.newPage({ viewport: { width: 420, height: 640 } })
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', error => { errors.push(error.message); console.error(error) })
  await page.setContent(`<style>
    body { margin: 0; font: 12px system-ui; --dsw-alias-bg-base: white; --dsw-alias-bg-layer-1: #f2f4f8;
      --dsw-alias-state-business-primary: #2464cb; --dsw-alias-border-l2: #cdd3df;
      --dsw-alias-label-secondary: #556070; --dsw-alias-state-error-primary: #c33 }
    #host { height: 100vh }
    webview, iframe { display: block; width: 100%; height: 100%; border: none }
  </style><div id="host"></div>`)
  for (const name of ['react', 'react-dom']) {
    await page.addScriptTag({ path: `node_modules/${name}/umd/${name}.production.min.js` })
  }
  await page.evaluate(() => {
    const jsx = (type, props, key) => React.createElement(type, { ...props, key })
    const Button = ({ children, disabled, onClick }) => jsx('button', { children, disabled, onClick })
    const modules = {
      react: React, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: React.Fragment },
      '@deepseek-ai/dsh-client-store': { defineStore: store => store },
      '@deepseek-ai/dsh-client-ui-primitives': new Proxy({ Button, Tooltip: p => p.children }, {
        get: (obj, key) => obj[key] ?? (() => null),
      }),
    }
    window.__ModuleLoader__ = { load: ({ factory }) => { window.plugin = factory(name => modules[name]) } }
  })
  await page.addScriptTag({ path: process.env.CLIENT_PATH ?? 'lib/client.js' })
  await page.evaluate(() => {
    const slots = {}
    const locale = { bind: () => key => window.zh[key], register: (_, d) => { window.zh = d.zh } }
    plugin.apply({
      locale, inject() {}, effect: fn => fn(), sidebarRight: {}, sidebarRightTabs: { register() {} },
      slots: { inject: (_, fn) => fn(), register: ({ name }, component) => { slots[name] = component } },
    })
    const tab = { navigation: {}, actions: { bindCommands() {} } }
    const mount = ({ viewportId }) => {
      const guest = document.createElement('webview')
      const frame = document.createElement('iframe')
      document.getElementById(viewportId).append(guest)
      guest.append(frame)
      const doc = frame.contentDocument
      doc.body.style.margin = '0'
      doc.body.innerHTML = `<div id="pane" style="height:180px;overflow:auto">
        <div id="start" style="height:120px">Scroll here</div>
        <div id="target" style="margin-left:7px!important;width:160px;height:70px;color:red">
          Heading<input value="test-private"><textarea>test-private</textarea>
          <div contenteditable="true">test-private</div>
        </div><div style="height:700px"></div></div>`
      doc.title = 'private-title'
      const extra = doc.createElement('div')
      extra.innerHTML = '<select><option>test-private</option></select><span hidden>test-private</span><span style="display:none">test-private</span>'
      doc.getElementById('target').append(extra)
      window.captures = 0
      window.doc = doc
      window.targetNode = doc.getElementById('target')
      guest.executeJavaScript = async code => structuredClone(frame.contentWindow.eval(code))
      guest.capturePage = async () => {
        window.captures++
        if (window.pendingCapture) await window.pendingCapture
        if (window.failCapture) throw Error('no screenshot')
        const canvas = document.createElement('canvas')
        canvas.width = 420
        canvas.height = 602
        return { getSize: () => canvas, toDataURL: () => canvas.toDataURL() }
      }
    }
    window.staged = []
    ReactDOM.createRoot(document.getElementById('host')).render(React.createElement(slots['sidebar.right.pane.tab'], {
      t: (key, data) => window.zh[key].replace('{count}', data?.count),
      useTabInfo: () => ({ tab }), useStore: () => undefined,
      useBrowserState: () => ({ frame: { target: { url: 'https://example.test' } } }),
      mount, stageAnnotation: async data => { staged.push(data); return { ok: true } },
    }))
  })
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const field = name => page.locator('input').and(page.getByLabel(name, { exact: true }))
  const styles = () => page.getByRole('tab', { name: '样式修改' }).click()
  const pick = () => page.mouse.click(12, 50)
  const markerCount = () => page.evaluate(() => targetNode.getAttributeNames().filter(n => n.startsWith('data-dsh-annotation-')).length)
  await click('标注页面元素')
  await page.mouse.move(12, 50)
  await page.getByText('#start', { exact: true }).waitFor()
  await page.mouse.wheel(0, 120)
  await page.getByText('#target', { exact: true }).waitFor()
  assert.equal(await markerCount(), 0)
  assert.equal(await page.evaluate(() => captures), 0)
  await pick()
  const screenshot = page.getByRole('checkbox', { name: '页面截图' })
  const shotNotice = page.getByText(/截图包含当前可见区域/)
  await shotNotice.waitFor()
  assert.equal(await screenshot.isChecked(), true)
  assert.equal(await page.getByRole('checkbox').count(), 1)
  assert.equal(await page.getByText('元素文本').count(), 0)
  assert.equal(await field('评论').inputValue(), '')
  assert.equal(await page.evaluate(() => captures), 1)
  assert.equal(await field('评论').evaluate(el => el === document.activeElement), true)
  await screenshot.uncheck()
  await screenshot.check()
  await shotNotice.waitFor()
  assert.equal(await page.evaluate(() => captures), 2)

  assert.equal(await markerCount(), 1)
  const add = page.getByRole('button', { name: '加入草稿' })
  await field('评论').fill('   ')
  assert.equal(await add.isDisabled(), true)
  await styles()
  await field('筛选样式属性').fill('WIDTH')
  assert.equal(await field('color').count(), 0)
  await field('width').fill('200px')
  await field('筛选样式属性').fill('')
  await field('color').fill('not-a-color')
  await click('加入草稿')
  await page.getByRole('alert').waitFor()
  assert.equal(await field('color').getAttribute('aria-invalid'), 'true')
  assert.equal(await page.evaluate(() => targetNode.style.width), '160px')
  assert.equal(await page.evaluate(() => staged.length), 0)
  await field('color').fill('blue')
  await field('margin').fill('8px')
  await click('应用')
  await page.waitForFunction(() => targetNode.style.width === '200px')
  assert.equal(await add.isEnabled(), true)
  await click('还原')
  await page.waitForFunction(() => targetNode.style.width === '160px')
  assert.deepEqual(await page.evaluate(() => [
    targetNode.style.marginLeft, targetNode.style.getPropertyPriority('margin-left'), targetNode.style.color,
  ]), ['7px', 'important', 'red'])
  assert.equal(await add.isDisabled(), true)
  await field('width').fill('210px')
  await click('应用')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => targetNode.style.width), '160px')
  assert.equal(await markerCount(), 0)
  await page.setViewportSize({ width: 235, height: 330 })
  // Opting out while the guest is still capturing must discard its late result.
  await page.evaluate(() => { window.pendingCapture = new Promise(resolve => { window.finishCapture = resolve }) })
  await click('标注页面元素')
  await pick()
  await page.getByText('截图中…').waitFor()
  assert.equal(await screenshot.isChecked(), true)
  await screenshot.uncheck()
  await page.evaluate(() => { window.finishCapture(); window.pendingCapture = null })
  await styles()
  await field('width').waitFor()
  const bounds = await page.getByRole('dialog').boundingBox()
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 235 && bounds.y + bounds.height <= 330)
  await field('width').fill('195px')
  await click('加入草稿')
  await page.waitForFunction(() => staged.length === 1)
  const first = await page.evaluate(() => staged[0])
  assert.equal(first.file, undefined)
  assert.equal(first.comment, '')
  assert.equal(first.element.rect.width, 160)
  assert.deepEqual(first.styles, [{ property: 'width', before: '160px', after: '195px' }])
  assert.doesNotMatch(JSON.stringify(first), /test-private|private-title|Heading|data-dsh-annotation/)
  assert.deepEqual(Object.keys(first.element).sort(), ['rect', 'selector', 'tag', 'xpath'])
  assert.equal(await page.evaluate(() => captures), 3)
  assert.equal(await page.evaluate(() => targetNode.style.width), '195px')
  assert.equal(await markerCount(), 0)
  await click('标注页面元素')
  await pick()
  await shotNotice.waitFor()
  assert.equal(await screenshot.isChecked(), true)
  assert.equal(await page.evaluate(() => captures), 4)
  await styles()
  await field('width').fill('215px')
  await click('应用')
  await page.waitForFunction(() => targetNode.style.width === '215px')
  await field('width').fill('')
  assert.equal(await add.isDisabled(), true)
  await field('width').fill('215px')
  await page.getByRole('tab', { name: '评论' }).click()
  await field('评论').press('Enter')
  await page.waitForFunction(() => staged.length === 2)
  assert.equal(await page.evaluate(() => staged[1].file.type), 'image/png')
  await page.evaluate(() => { window.failCapture = true })
  await click('标注页面元素')
  await pick()
  await page.getByText('截图失败，仅添加文字').waitFor()
  assert.equal(await screenshot.isChecked(), false)
  await field('评论').fill('Fallback')
  await click('加入草稿')
  await page.waitForFunction(() => staged.length === 3)
  assert.equal(await page.evaluate(() => staged[2].file), undefined)
  assert.equal(await page.evaluate(() => staged[2].comment), 'Fallback')
  // Mount a second plugin context with a minimal session/input service to
  // exercise the actual stage, reference codec and composer overlay together.
  await page.evaluate(async () => {
    const state = { draftRev: 0, draft: '', occurrences: [], phase: 'plain', attachmentIds: ['ordinary'] }
    window.inputState = state
    const conversation = {
      input: { for: () => ({ state: { getSnapshot: () => state }, focus() {} }) },
      createDrafts: () => [{ id: 'screenshot' }],
      releaseDraftAttachments() {},
    }
    const scope = {
      get: () => conversation,
      emit: (_, { reference }) => { state.occurrences = [{ ...reference, offset: 0 }] },
    }
    const slots = {}
    const ctx = {
      locale: { register() {}, bind: () => key => zh[key] || key },
      inject: ([name], fn) => { if (name === 'inputTriggers') fn(ctx) },
      get: key => key === 'sessions'
        ? { scope: () => scope, binding: () => ({}) }
        : { registerSource: source => { window.source = source } },
      effect: fn => fn(), sidebarRight: {}, sidebarRightTabs: { register() {} },
      slots: { inject: (_, fn) => fn(), register: (config, View) => { slots[config.name] = { ...config, View } } },
    }
    plugin.apply(ctx)
    await slots['sidebar.right.pane.tab'].inject('s', {}).stageAnnotation(staged[1])
    const card = document.createElement('div')
    card.dataset.composerCard = ''
    card.style.position = 'relative'
    card.innerHTML = '<div contenteditable="true">Draft</div><button aria-label="input.send">Send</button><div></div>'
    document.body.append(card)
    const panel = slots['conversation.input.overlay']
    const root = ReactDOM.createRoot(card.lastChild)
    const inputActions = {
      addAttachments(ids) {
        state.attachmentIds = [...state.attachmentIds, ...ids]
        renderPanel()
        return true
      },
      removeAttachment(id) {
        state.attachmentIds = state.attachmentIds.filter(item => item !== id)
        renderPanel()
      },
    }
    function renderPanel() {
      ReactDOM.flushSync(() => root.render(React.createElement(panel.View, {
        ...panel.inject('s'), sessionId: 's', inputActions, t: key => zh[key], useInput: fn => fn({ ...state }),
      })))
    }
    window.setPhase = phase => { state.phase = phase; renderPanel() }
    card.querySelector('button').onclick = () => setPhase('sending')
    card.querySelector('[contenteditable]').onkeydown = event => {
      window.duringKey = state.attachmentIds
      event.preventDefault()
    }
    renderPanel()
  })
  const serialized = await page.evaluate(() => source.codec.serialize('s'))
  assert.match(serialized, /Screenshot: attached.*width: 195px -> 215px/s)
  assert.doesNotMatch(serialized, /Comment:|HTML:|URL:|private-title|test-private|Heading|Selected text:/)
  await page.evaluate(() => source.openReference(null, { ref: 's' }))
  await page.getByRole('list', { name: '样式修改' }).waitFor()
  assert.equal(await page.locator('article p').count(), 0)
  await click('编辑')
  await field('编辑').fill('Optional')
  await field('编辑').press('Enter')
  await page.getByText('Optional').waitFor()
  await click('编辑')
  await field('编辑').fill('')
  await click('保存')
  assert.doesNotMatch(await page.evaluate(() => source.codec.serialize('s')), /Comment:|Optional/)
  await click('关闭')
  await page.locator('[contenteditable]').press('Enter')
  assert.deepEqual(await page.evaluate(() => duringKey), ['ordinary', 'screenshot'])
  await page.waitForFunction(() => inputState.attachmentIds.length === 1)
  await click('input.send')
  assert.deepEqual(await page.evaluate(() => inputState.attachmentIds), ['ordinary', 'screenshot'])
  await page.evaluate(() => setPhase('plain'))
  await page.waitForFunction(() => inputState.attachmentIds.length === 1)
  assert.deepEqual(await page.evaluate(() => inputState.attachmentIds), ['ordinary'])
  assert.deepEqual(errors, [])
  console.log('Chromium annotation workflow passed')
} finally {
  await browser.close()
}
