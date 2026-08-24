# Design 浏览器与 Pretext 核准记录

> 状态：只读源码审计和临时环境实测完成；结论已写入 `.notes/design-workflow-proposal.md`。尚未修改生产代码。
>
> 日期：2026-08-24。

## 1. 为什么重新核准

早先把 Playwright MCP 当成优先替代方案，又把 Pretext 说成来源不明，均没有先按 gstack 的既有方案读到底。这里补齐三条证据链：

1. gstack 的本机 `$B`、setup、构建和测试；
2. Microsoft 官方 Playwright CLI 的发布源码、实际实现、Skill 和真实运行；
3. gstack vendored Pretext 的引入历史、上游、许可证、API 和版本变化。

判据不是“第三方名字听起来能用”，而是能否覆盖 gstack 已经交付并测试的本机业务合同。

## 2. gstack 本机浏览器的确定方案

### 2.1 安装与构建

gstack `package.json` 声明稳定 Playwright 依赖 `^1.58.2`。

`setup:252-265` 的 `ensure_playwright_browser` 不是检查文件存在，而是真启动 Chromium 再关闭：

- Windows 用 Node `require('playwright')`；
- 其他平台用 Bun import Playwright；
- 任何启动失败都视为浏览器不可用。

`setup:478-507` 在探针失败后显式执行：

```text
bunx playwright install chromium
```

随后再次运行真启动探针；仍失败就明确终止 setup。

`scripts/build.sh:25-30` 生成所有宿主 Skill 后编译 `browse/dist/browse`、`find-browse`、Design 和其他 runtime，并写版本文件。setup 根据 browse 源码、`package.json` 和 lockfile 是否比 binary 新决定是否重建。

### 2.2 运行机制

本机主链是：

```text
Skill
→ $B / browse CLI
→ 本机 daemon
→ Playwright
→ Chromium
```

本机业务合同包括：

- CLI 第一次使用自动启动 daemon；
- Profile、Cookie、localStorage、sessionStorage、IndexedDB、历史和 tabs 隔离；
- headed/headless；
- 本机 Chrome/CDP；
- goto、snapshot、click、fill、JS、links、Console、network、viewport、screenshot；
- Cookie 导入；
- 浏览器/daemon 状态、版本、PID、端口和 profile lock；
- 崩溃、陈旧进程和浏览器断开的处理；
- 多标签页和跨命令状态保持。

这不是远程浏览器产品才有的能力，是 Design 和 QA 依赖的本机底座。

### 2.3 验证体量

本轮重新核对的广义 browser/setup 测试清单包含 134 个文件、2,164 个 `test`/`it` 调用。它包括命令、daemon、browser manager、Cookie、tabs、CDP、权限、路径、安全、构建和 setup，也包括 ParaX 当前不迁移的浏览器产品扩展测试。

Design/QA 审计此前已把 65 个 browse 源码文件按业务分成：

- 24 个当前 Design/QA 必经文件；
- 13 个本机/平台条件基础设施文件；
- 其余服务 Side Panel、pair-agent、terminal agent、browser/domain skills 和远程产品能力。

不能按这个数字机械复制文件，因为 `cli.ts`、`server.ts` 和共享模块存在静态耦合；正式计划必须按调用链改造并用真实行为测试证明保留的本机合同。

## 3. Microsoft Playwright CLI 完整核准

### 3.1 读取范围

核准的发布包是 `@playwright/cli 0.1.18`：

- 发布源码 commit：`ca196c297169a494ee5517584883eada60dc8d0e`；
- 29 个文件；
- 3,580 行；
- 119,530 bytes；
- Apache-2.0。

该仓库的 `playwright-cli.js` 只是启动层，实际命令和 daemon 在 `playwright-core`。对应依赖：

- `playwright 1.63.0-alpha-2026-08-05`；
- `playwright-core 1.63.0-alpha-2026-08-05`；
- Playwright source commit：`5f58876dc84d69008907e75d818baf55b0f78dc1`。

继续读取了该 commit 下 CLI 实现的 16 个直接文件：

- `tools/cli-client/*`；
- `tools/cli-daemon/*`；
- `tools/backend/browserBackend.ts`；
- `tools/backend/tool.ts`。

合计 3,882 行、132,001 bytes。另完整读取官方 `playwright-cli` Skill 和 8 个 references。

### 3.2 它确实提供什么

官方 CLI 和 Skill 已提供：

- open/goto/snapshot/click/fill/type/keyboard；
- screenshot、resize、tabs；
- Console、requests、trace、video；
- named sessions；
- `--persistent` 和 `--profile`；
- cookie/localStorage/sessionStorage 操作；
- `state-save` / `state-load`；
- list、close、close-all、kill-all、delete-data；
- 同一份 Skill 安装到 workspace `.claude/skills/playwright-cli` 或 `.agents/skills/playwright-cli`。

因此“CLI + Skill 薄封装”不是推理，是 Microsoft 已经提供的产品形态。

### 3.3 官方测试真实覆盖

官方仓库只有 3 个 integration tests：

1. 打开 data URL；
2. Skill 被修改后提示过期；
3. 只有换行符不同不提示过期。

在隔离 HOME 和浏览器目录下实际运行：3/3 通过。

这些测试没有证明 Cookie、storage、tabs、Console、network、截图或关闭重开后的状态保持。

### 3.4 本机真实实测

所有实测均使用 `/tmp` 下的临时 HOME、浏览器下载目录、Profile、daemon state、网页和输出；没有读取真实浏览器 Profile 或凭据。

真实 Chromium 版本：`152.0.7977.8`。

最终单场景结果：

| 能力 | 结果 |
|---|---|
| click + fill | 通过 |
| screenshot | 通过 |
| Console | 通过 |
| network requests | 通过 |
| resize | 通过 |
| tabs | 通过 |
| storage state 写盘 | 通过 |
| 显式 `state-save` → 新 session `state-load` | Cookie + localStorage 均恢复 |
| 持久 Profile 关闭重开 | localStorage 恢复 |
| 持久 Profile 关闭重开 | **Cookie 没有恢复** |

为排除 Playwright 本身问题，又用同一依赖直接调用 `launchPersistentContext`；原生 Playwright 的持久 Cookie 能恢复。失败出现在当前 Playwright CLI 关闭/重开路径，不是测试网站或 Chromium 完全不支持。

### 3.5 结论

当前 Playwright CLI 功能面很接近 `$B`，但不能作为 ParaX 的直接替代基线：

- 依赖 alpha Playwright；
- 官方行为测试过少；
- 本轮真实持久 Cookie 合同失败；
- gstack 已经有稳定依赖、setup 真探针和大规模本机测试。

因此不采用“安装官方 CLI 就结束”的方案。ParaX 以 gstack 本机 `$B` 机制为基线迁移；可以参考官方 CLI 的命令和 Skill 设计，但不能拿它替代尚未证明的本机合同。

## 4. Pretext 完整核准

### 4.1 它是什么

Pretext 是浏览器文字布局库。Design HTML 用它根据文字、字体和可用宽度计算换行和高度，使：

- 窗口变化时文字重新换行；
- 卡片高度跟内容变化；
- chat bubble 收缩到内容；
- editorial layout 绕开占位区域；
- 不依赖写死高度维持视觉稿。

它不是服务，不需要账号，也不控制浏览器。

### 4.2 来源与许可证

来源已确定：

- GitHub：`https://github.com/chenglou/pretext`；
- npm：`@chenglou/pretext`；
- 当前核准版本：`0.0.8`；
- 许可证：MIT；
- copyright：`2026 Pretext contributors`。

MIT 要求复制或 substantial portion 携带 copyright 和 permission notice。

gstack 自己的 `docs/skills.md` 已明确写出该上游；早先“来源不明”的结论错误。真正的问题只是 `design-html/vendor/pretext.js` 文件本身没有 banner、copyright 或 license notice。

### 4.3 gstack 如何引入

完整 gstack 历史显示文件由 commit：

```text
8151fcd5895f8438445a3df47432d59e1cd099df
```

引入，对应 PR #653，日期 2026-03-30。PR 明确说它是 vendored Pretext source，用于离线、零依赖 HTML 输出。

vendor 文件事实：

- `design-html/vendor/pretext.js`；
- 30,602 bytes；
- 6 行 minified ESM；
- SHA-256 `c85e755d86d33718e66978d18a2733eb5d11cf44747f58846bd390ed0d6f24e7`；
- 无 banner、license、copyright、source map 或版本串。

文件导出的 API 与 2026-03-29 发布的 `0.0.3` 时代一致。它不是当前 CDN bundle 的逐字副本，因此记录为 `0.0.3` 时代 bundle，而不伪造精确构建命令。

### 4.4 gstack 业务用法

`design-html`：

- vanilla HTML 优先内联 vendored bundle；
- vendor 缺失时退到无版本 `https://esm.sh/@chenglou/pretext`；
- framework 输出建议在业务项目安装 `@chenglou/pretext`；
- 根据布局选择 core、rich layout、streaming 或 editorial API；
- 生成 `finalized.html` 或 framework 文件及 `finalized.json`；
- 浏览器预览并在多个 viewport 截图复核。

当前 gstack 问题：

- CDN fallback 不锁版本，今天会得到 `0.0.8`，不再是引入时的 bundle；
- vendor 文件没有携带 MIT notice；
- `design-html` 没有 dedicated 行为 E2E；
- 没有测试真实文字重排、文件内联和 `finalized.json` 消费。

### 4.5 ParaX 结论

ParaX 使用 `@chenglou/pretext@0.0.8`，原因是它保留 gstack 使用的主要 API，并增加 CJK、标点、soft hyphen、letter spacing 和长文本修复。

实现合同：

- 版本由 `package.json` 和 lockfile固定；
- 构建为离线 runtime asset；
- 分发时包含上游 MIT notice；
- vanilla `finalized.html` 内联 bundle，不走 CDN；
- framework 原型记录依赖，真正装入业务项目由 `implement` 处理；
- `finalized.json` 记录 Pretext 版本和输出类型；
- 真实浏览器测试 375/768/1024/1440 四个宽度的换行、高度、卡片/气泡和编辑后 relayout。

## 5. 最终 Design 浏览器合同

Design 和后续 QA 共用：

```text
ParaX Skill
→ ParaX browser CLI
→ 本机 daemon
→ 稳定 Playwright
→ Chromium
```

对齐 gstack 的本机 Design/QA 业务效果；实现改为 ParaX 命名、路径、resolver、宿主生成、setup 和测试。远程非本机能力不进入当前范围。

安装与构建必须：

1. 依赖稳定 Playwright，不采用本轮 alpha CLI；
2. setup 真启动 Chromium；
3. 缺失时显式安装 Chromium；
4. 安装后复验；
5. 浏览器 runtime 随 npm/setup/doctor/repair/uninstall 交付；
6. Claude/Codex 生成 Skill 调用同一套命令；
7. 不使用 `postinstall`。

这部分不再留作用户拍板项。正式实施计划只需把核准合同拆到具体文件、测试和顺序。
