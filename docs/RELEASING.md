# 发布维护

仓库根目录是私有的本地开发包，供桌面版目录链接使用。不要直接在根目录运行 `npm publish`。发布脚本会在临时目录生成 `@shen866/dsh-browser-annotate`，同步清单、Cordis 补丁和客户端标识，剔除开发依赖和脚本。成品写入已忽略的 `release/`。

## 发布稳定版

1. 使用 Node.js 24。更新 `package.json`、锁文件版本和对应的 `docs/releases/vX.Y.Z.md`。检查 DSH 版本范围、隐私说明、第三方声明与截图。示例页面只用虚构数据。
2. 执行下列检查。首次运行时先执行 `npx playwright install chromium`。打包脚本会限定文件清单，检查常见敏感内容，在临时目录离线安装、加载宿主入口并卸载。

   ```sh
   npm ci --ignore-scripts
   npm run typecheck
   npm test
   npm run build
   npm run pack:release
   CLIENT_PATH=release/client.js node tests/browser.mjs
   tar -tzf release/dsh-browser-annotate.tgz
   ```
3. 用独立的 DSH profile 验证安装、浏览器替换和卸载。以下命令在新建的临时目录下运行 profile，不涉及日常桌面配置。

   ```sh
   export DSH_HOME="$(mktemp -d)"
   dsh --profile smoke --from-default-profile web --dump-config > "$DSH_HOME/before"
   dsh plugin --profile smoke add "$PWD/release/dsh-browser-annotate.tgz"
   dsh --profile smoke --dump-config
   dsh plugin --profile smoke remove @shen866/dsh-browser-annotate
   dsh --profile smoke --dump-config > "$DSH_HOME/after"
   cmp "$DSH_HOME/before" "$DSH_HOME/after"
   unset DSH_HOME
   ```
4. 提交生成的 `lib/client.js` 和源文件，推送 main，等待 Actions 验证通过。给该提交打与版本一致的标签并推送。只支持稳定版标签。

   ```sh
   tag="v$(node -p "require('./package.json').version")"
   git tag -a "$tag" -m "$tag"
   git push origin "$tag"
   ```

## 自动化与恢复

工作流 `.github/workflows/release.yml` 对拉取请求和 main 只做检查。正式标签会额外创建 GitHub Release、上传压缩包和 SHA-256 摘要，并使用 GitHub 托管运行器的 OIDC 身份发布同一份文件到 npm。只有发布作业可以写入对应平台，测试作业不需要仓库写权限。

npm 包的 [Trusted Publisher](https://docs.npmjs.com/trusted-publishers/) 指向仓库 `shen866/dsh-browser-annotate`、文件 `release.yml`，不指定环境。使用 `--allow-publish` 创建绑定，npm 返回的权限包含发布和暂存。工作流直接发布稳定版。首次配置或重建信任关系后，需在两天内通过该工作流成功发布。无需添加 npm 长期令牌。npm 账号资料可能公开，请在发布前核对邮箱。

发布后，npm 的版本索引和压缩包可能先后可用。工作流会分别等待并校验 SHA-512，再下载注册表的文件与 GitHub 附件逐字节比对。若日志已经显示发布成功，先等待公开源同步，不要手动重发。只有 npm 步骤失败时，在原运行中重试失败的作业。也可在 Actions 选择原版本标签手动运行。已存在的 Release 压缩包必须一致。发现内容冲突时停止，修正后发布新版本，不移动公开标签。
