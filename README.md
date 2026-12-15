# DSH 浏览器标注 · Browser Annotate

[English](#english) · [下载最新版本](https://github.com/shen866/dsh-browser-annotate/releases/latest) · [MIT](LICENSE)

在 DeepSeek Harness 桌面版的右侧浏览器里选中元素，预览 CSS，把修改前后的值加入会话草稿。**只改样式也可加入草稿，无需填写评论。页面截图默认勾选，可随时取消。** 这是基于内置 Sidebar Browser 修改的社区插件，由 shen866 独立维护。

![选中示例按钮，将 border-radius 改为 24px，页面截图默认勾选](docs/preview.png)

*Chromium 中的插件界面示例，使用模拟宿主和虚构页面。*

## 安装和卸载

适用范围为 DSH `>=0.3.0-rc.2 <0.4.0`。标注依赖桌面端的 Electron webview。Web 端只支持浏览。插件会替换当前 profile 的内置浏览器，沿用原有标签和导航状态。安装前请停用其他替换该浏览器的组合包，包括已链接的开发版。

在 **插件 → 添加插件** 中粘贴以下安装地址，核对来源后安装并启用组合包。若提示重启，请重启 DSH。

```text
https://github.com/shen866/dsh-browser-annotate/releases/latest/download/dsh-browser-annotate.tgz
```

也可以从 [Releases](https://github.com/shen866/dsh-browser-annotate/releases) 下载压缩包和 `SHA256SUMS`，在下载目录执行 `shasum -a 256 -c SHA256SUMS`，然后安装压缩包的绝对路径。使用 npm 源时，先确认 [作用域包](https://www.npmjs.com/package/@shen866/dsh-browser-annotate) 已有目标版本。在添加插件窗口输入完整包名，或使用 CLI。

```sh
dsh plugin --profile desktop add @shen866/dsh-browser-annotate
```

卸载时，在插件页停用或移除 **整个组合包**，内置浏览器即恢复。只关闭其中的插件行会留下禁用原版浏览器的配置。CLI 用户可以运行 `dsh plugin --profile desktop remove @shen866/dsh-browser-annotate`。如果使用其他 profile，请替换命令中的 `desktop`。

## 使用

1. 在右侧浏览器打开 HTTP(S) 页面，点击准星。滚动到目标位置，点选高亮元素。嵌入的 iframe 只能选中外框。
2. 切到 **样式修改**，可按属性名筛选。修改值后点 **应用** 或按回车预览，清空某项并应用可恢复该项。**还原** 撤销此次预览。也可以在 **评论** 页签只写评论。
3. 如不想附图，取消勾选 **页面截图**，然后点击 **加入草稿**。尚未应用的样式会先校验，无效值会标出。按 Esc 取消会撤销当前预览。已加入草稿的样式保留在页面上，删除注释不会撤销它。刷新页面后预览消失，插件不改写源码。
4. 可重复标注。点会话输入框的注释标签，查看截图、评论和样式差异，编辑评论或删除注释。**加入草稿不会自动发送**，核对后再发送会话消息。

## 隐私与权限

- 标注通过桌面浏览器在当前页面执行脚本，读取元素位置和常用 CSS，写入临时定位属性并按操作修改内联样式。网站脚本可能察觉这些修改。插件不添加独立遥测服务。
- 标注的文字部分包含元素标签、CSS 选择器、XPath、位置尺寸、修改的样式值和你填写的评论。插件不会提取元素正文或将其填入评论，也不附带页面网址、标题或 HTML。**选择器可能含业务 ID，CSS 值也可能含敏感信息。** 浏览器导航历史仍由 DSH 管理。
- **页面截图默认勾选**。每次选中元素时，插件会截取页面的整个可见区域并标出元素，最长边限制为 1400 像素。截图中的文字和其他信息不会自动打码。取消勾选后，本条草稿不附图。此后修改样式不会刷新截图，可取消再勾选以重拍。
- 加入草稿会把所选内容交给 DSH 会话和附件服务。发送后可能由所配置的模型服务处理，保存期限和删除方式取决于宿主及服务商。请只分享有权披露的内容，避免在涉及账号、支付或客户资料的页面截图。网页内容可能带有恶意指令，请先审阅。

## English

Browser Annotate is an independent community extension for DeepSeek Harness Desktop (`>=0.3.0-rc.2 <0.4.0`). It replaces the built-in sidebar browser in the active profile. The web client supports browsing only. The screenshot above uses a mock host and sample data.

In **Plugins → Add plugin**, paste the [latest tarball URL](https://github.com/shen866/dsh-browser-annotate/releases/latest/download/dsh-browser-annotate.tgz) or install a downloaded archive. For npm, use the full scoped name `@shen866/dsh-browser-annotate` once the desired version is listed. Disable any other browser replacement first. To restore the original browser, disable or uninstall the **entire bundle**.

Select an element with the crosshair, edit a CSS property and choose **Add to draft**. Comments are optional. Review the annotations in the composer before sending. Escape cancels a preview. Staged changes affect the live DOM until reload and do not edit source files.

The extension runs scripts in the guest page to inspect elements and preview styles. The text portion of each annotation includes selectors, XPath, tag, geometry, CSS changes and your comments. It omits the page URL, title, HTML and element text. Selectors and styles may still reveal identifiers. Each selection automatically captures the **whole visible viewport** without redaction, including any visible text. Uncheck the screenshot option to exclude the image from that draft. Review all content before sharing. The plugin adds no analytics. DSH handles browser history, drafts and attachments. Your configured provider may receive sent content and apply its retention policies.

## 开发与许可 · Development and license

使用 Node.js 24，执行 `npm ci`、`npm run typecheck`、`npm test` 和 `npm run build`。首次运行 `npm run test:browser` 前执行 `npx playwright install chromium`，或设置 `CHROMIUM_PATH`。浏览器测试使用模拟的 Electron 和会话接口。可在仓库的 [发布指南](https://github.com/shen866/dsh-browser-annotate/blob/main/docs/RELEASING.md) 查看打包和验证步骤。

基于 [DeepSeek Harness Sidebar Browser](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-sidebar-browser) 修改。Distributed under the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for the upstream MIT notice.
