# host-config

`scripts/host-config.ts`

## Purpose

定义宿主配置的结构 `HostConfig`，并校验配置是否合法。两个宿主的实际配置在 `hosts/claude.ts` 和 `hosts/codex.ts`，由 `hosts/index.ts` 注册；宿主名单和按名称查找的映射都从这一份登记表得出。

- 按名称取配置时只认登记表里登记的宿主名；命令行参数先按宿主名、再按别名解析；都对不上就报错并列出合法宿主。
- [构建入口](gen-skill-docs.md#flow)在检查输出目录前调用 `validateHostConfig` 校验非 Claude 宿主配置；有错就逐条打印并退出，不检查输出目录或写文件。
- 安装入口处理帮助请求、检查技能目录后再调用 `validateAllConfigs`；卸载和平台探测在实际操作前调用它。三个入口有错就逐条打印 `host-config: <错误>` 并以 1 结束，不再往下执行（`setup.ts`、`bin/parax-uninstall.ts`、`bin/parax-platform-detect.ts`）；体检只读配置（`bin/parax-doctor.ts`）。

字段按用途分：

- 身份：`name`、`displayName`、`cliCommand`、`cliAliases`、`defaultModel`
- 路径：`globalRoot` 相对用户主目录；生成 Skill 时，`hostSubdir` 相对输出根目录
- 生成：`frontmatter`（保留或删除字段、描述长度上限及超限处理）、`generation`（是否生成元数据、体检用的文件名 `metadataFormat`、跳过或只生成哪些 Skill）、`pathRewrites`、`toolRewrites`、`suppressedResolvers`
- 运行时：`runtimeRoot`（`globalSymlinks`、`globalFiles`）
- 安装：`install`（`prefixable`、相对用户主目录的 `globalSkillRoot`、`linkingStrategy`）
- 其他：`coAuthorTrailer`

生成文字中的 `${PARAX_ROOT}` 由 Claude 安装时替换，或由 Codex 按 `pathRewrites` 替换。路径改写和元数据生成见[宿主文档改写](host-docs.md#flow)。可选字段：`runtimeRoot.globalFiles` 按目录列出需要单独复制到运行时目录的文件；`frontmatter.extraFields` 给生成的 frontmatter 追加固定字段；`conditionalFields` 在模板 frontmatter 满足条件时追加字段；`renameFields` 把模板字段换成新名字输出。

生成名单：`generation.includeSkills` 不为空时只取名单里的 Skill，为空或没设时取全部 Skill；然后去掉 `generation.skipSkills` 里的。构建入口在生成技能之前按这份名单确定本次要生成的 Skill（见[构建入口](gen-skill-docs.md)）。

运行时资源声明要覆盖已安装公共命令的本地依赖，以及生成说明要求读取的资源；问题偏好命令依赖的 `scripts/one-way-doors.ts` 和 `scripts/question-registry.ts` 随使用该能力的宿主一起安装。安装流程按 `runtimeRoot.globalSymlinks`／`globalFiles` 复制这些资源，是否完整以全新安装目标中的实际文件为准；配置校验只检查这些声明的路径。

## Flow

按名称取配置（`getHostConfig`）和解析命令行参数（`resolveHostArg`）：

```text
按名称取配置
 ├─ 是登记表里登记的宿主名 ─▶ 返回该配置
 └─ 其他名字，包括原型链上的名字 ─▶ 报错，列出合法宿主
解析命令行参数
 ├─ 是宿主名 ─▶ 返回该名字
 ├─ 是某个宿主的别名 ─▶ 返回该宿主名
 └─ 都不是，包括原型链上的名字 ─▶ 报错，列出合法宿主
```

校验单个宿主（`validateHostConfig`，`:129`）：

```text
逐项检查，错误全部收集后一起返回（没有错误就是空数组）
 ├─ name 不是小写字母开头，或含小写字母、数字、短横线以外的字符 ─▶ 记错
 ├─ displayName 为空 ─▶ 记错
 ├─ cliCommand 或任何一个 cliAliases 不是小写字母开头，或含小写字母、数字、下划线、短横线以外的字符 ─▶ 记错
 ├─ defaultModel 不是已知模型类别 ─▶ 记错
 ├─ install.globalSkillRoot 没提供 ─▶ 跳过这一项
 ├─ globalRoot、hostSubdir，以及提供了的 install.globalSkillRoot（包括空字符串）
 │    ├─ 含字母数字和 _ . / $ { } ~ - 以外的字符 ─▶ 记错
 │    └─ 为空、含 . 或 .. 段、以 / 开头 ─▶ 记相对路径错误；空串只报这一项
 ├─ runtimeRoot.globalSymlinks 每一项、globalFiles 的每个目录和文件：为空、含 . 或 .. 段、以 / 开头 ─▶ 记错
 ├─ frontmatter.mode 不是 allowlist 或 denylist ─▶ 记错
 ├─ install.linkingStrategy 不是 real-dir-symlink 或 symlink-generated ─▶ 记错
 └─ suppressedResolvers 里有不在占位注册表中的名字 ─▶ 记错
构建入口在生成非 Claude 宿主前拿到结果（见[构建入口](gen-skill-docs.md)）
 ├─ 没有错误 ─▶ 继续生成
 └─ 有错误 ─▶ 逐条打印，以 1 结束
```

校验全部宿主（`validateAllConfigs`，`:215`）：

```text
每个配置先单独校验，错误前加 [宿主名]
继续检查 name、hostSubdir、globalRoot，有重复就记错；先出现的宿主名为空也照常报告
安装、卸载、平台探测拿到结果
 ├─ 没有错误 ─▶ 继续执行
 └─ 有错误 ─▶ 逐条打印，以 1 结束
```

运行时目录：

```text
运行时目录 ─▶ 用户主目录下的 globalRoot
生成内容里的 ${PARAX_ROOT}
 ├─ Claude ─▶ 安装时换成运行时目录的绝对路径
 └─ Codex ─▶ pathRewrites 换成 ${PARAX_ROOT:-$HOME/.codex/parax}
```

生成名单（构建入口在生成技能之前取用）：

```text
generation.includeSkills 不为空？
 ├─ 是 ─▶ 只取名单里的 Skill
 └─ 否（为空或没设）─▶ 取全部 Skill
 ─▶ 去掉 generation.skipSkills 里的 ─▶ 交给构建入口生成
```

安装资源覆盖（由安装流程完成）：

```text
runtimeRoot.globalSymlinks／globalFiles ─▶ 安装流程复制到运行时目录
 ├─ 全新安装目标包含公共命令依赖和生成说明要求的资源 ─▶ 宿主入口按安装结果运行
 └─ 缺少其中任何一项 ─▶ 资源声明不完整
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 按名称取配置，名字已登记 | 返回该配置 | `getHostConfig` | 已登记宿主名返回对应配置 |
| 命令行参数是宿主名或别名 | 返回对应宿主名 | `resolveHostArg` | 宿主名解析为自身，别名解析为对应宿主 |
| 名字或参数未登记，包括原型链上的名字 | 报错，列出合法宿主 | `getHostConfig`、`resolveHostArg` | `test/host-machinery.test.ts`：拒绝未知宿主和原型链上的名字 |
| 两个已注册宿主 | 没有错误 | `validateHostConfig` | `test/host-config.test.ts`：两个宿主都通过 |
| name 格式不对 | 记错 | 同上 | `test/host-config.test.ts`：拒绝非小写标识 |
| displayName 为空 | 记错 | 同上 | `test/host-config.test.ts`：要求显示名 |
| 命令名或别名不是小写字母开头，或含小写字母、数字、下划线、短横线以外的字符 | 记错，合法的别名不报 | 同上 | `test/host-config.test.ts`：拒绝非法命令名和别名 |
| 默认模型不是已知模型类别 | 记错 | 同上 | 未知模型类别返回错误 |
| `install.globalSkillRoot` 没提供 | 跳过这一项 | 同上 | Claude 配置不带该字段也通过 |
| 路径字段含非法字符 | 记错 | 同上 | `test/host-config.test.ts`：拒绝非法字符 |
| 路径为空（包括提供了空的 `install.globalSkillRoot`）、含 `.` 或 `..` 段、以 `/` 开头 | 记错 | `pathTraversalError`（`:116`） | `test/host-config.test.ts`：拒绝上级段、点段、空路径和绝对路径；空的 `install.globalSkillRoot` 同样报错 |
| `runtimeRoot.globalSymlinks` 的条目或 `globalFiles` 的目录、文件路径为空，含 `.` 或 `..` 段，或以 `/` 开头 | 记错，合法项不报 | 同上 | `test/host-config.test.ts`：检查资源条目、目录和文件的非法路径，接受合法条目 |
| frontmatter 模式或安装方式不认识 | 记错 | `validateHostConfig` | `test/host-config.test.ts`：拒绝未知模式和安装方式 |
| 屏蔽的占位名不在占位注册表中 | 记错 | 同上 | 拼错的屏蔽名返回错误，已登记的不报 |
| 构建入口生成非 Claude 宿主前配置有错 | 逐条打印，以 1 结束 | `scripts/gen-skill-docs.ts`，见[构建入口](gen-skill-docs.md) | `test/host-config.test.ts` 核对错误数组；打印和退出见构建入口的错误分支 |
| 全部宿主一起校验 | 没有错误 | `validateAllConfigs` | `test/host-config.test.ts`：已注册宿主一起通过 |
| `name`、`hostSubdir` 或 `globalRoot` 重复 | 记错，写明两个宿主 | 同上 | `test/host-config.test.ts`：报告三种重复 |
| 单个配置有错 | 错误前加宿主名 | 同上 | `test/host-config.test.ts`：错误带宿主名前缀 |
| `validateAllConfigs` 返回错误 | 逐条打印 `host-config: <错误>`，以 1 结束，不再继续 | `setup.ts` 先处理帮助请求，继续安装时检查技能目录，再校验配置；`bin/parax-uninstall.ts` 和 `bin/parax-platform-detect.ts` 在实际操作前校验 | 三个入口各自在校验报错后以 1 结束，安装目录不变 |
| Claude 安装 Skill | `${PARAX_ROOT}` 换成运行时目录（用户主目录下的 `globalRoot`）的绝对路径 | 安装流程的 `rewriteClaudeSkill` | 安装后的 Claude Skill 不再含 `${PARAX_ROOT}`，路径指向运行时目录 |
| 生成 Codex Skill | `${PARAX_ROOT}` 换成 `${PARAX_ROOT:-$HOME/.codex/parax}` | `pathRewrites`，见 [host-docs](host-docs.md) | `test/host-docs.test.ts`：Codex 路径改写带默认运行时目录 |
| `generation.includeSkills` 不为空 | 只取名单里的 Skill，再去掉 `skipSkills` 里的 | 构建入口在生成技能之前，见[构建入口](gen-skill-docs.md) | 名单外和被排除的 Skill 不生成 |
| `generation.includeSkills` 为空或没设 | 取全部 Skill，再去掉 `skipSkills` 里的 | 同上 | Codex 不生成 codex Skill，其余照常生成 |
| 安装资源覆盖公共依赖 | 全新安装的运行时目录包含公共命令及生成说明要求的资源；缺任何一项即判声明不完整 | 安装流程按声明复制（`copyHostRuntimeAssets`） | `test/setup-runtime-assets.test.ts`：在临时目录按两宿主的声明复制资源，检查两个脚本并运行问题偏好读取命令 |

## Dependencies

`scripts/models.ts` 的 `Model` 类型和已知模型类别；`scripts/resolvers/index.ts` 的占位注册表名单。

## Tests

`test/host-config.test.ts`；注册表本身另见 `test/host-machinery.test.ts`；安装资源另见 `test/setup-runtime-assets.test.ts`，以全新安装目标中的实际文件为准。
