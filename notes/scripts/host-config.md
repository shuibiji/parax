# host-config

`scripts/host-config.ts`

## Purpose

定义宿主配置的结构 `HostConfig`，并校验配置是否合法。三家宿主的实际配置在 `hosts/claude.ts`、`hosts/codex.ts` 和 `hosts/agy.ts`，由 `hosts/index.ts` 注册；宿主名单和按名称查找的映射都从这一份登记表得出。

- 按名称取配置时只认登记表中的宿主名，命令行指定单个宿主也用这份登记表。名称未登记时，报错并列出合法宿主。
- [构建入口](gen-skill-docs.md#flow)在检查输出目录前调用 `validateHostConfig` 校验非 Claude 宿主配置；有错就逐条打印 `host-config [<宿主名>]: <错误>` 并以 1 退出，不检查输出目录或写文件。
- 安装入口处理帮助请求、检查技能目录后再调用 `validateAllConfigs`；卸载在实际操作前调用它。两个入口有错就逐条打印 `host-config: <错误>` 并以 1 结束，不再往下执行（`setup.ts`、`bin/parax-uninstall.ts`）；体检只读配置（`bin/parax-doctor.ts`）。

共享常量包括安装和构建使用的环境变量名 `BUILD_ENV`、Codex 元数据文件名 `CODEX_METADATA_FILE` 和三家共用的运行时资源清单 `RUNTIME_ASSETS`。

字段按用途分：

- 身份：`name`、`displayName`、`cliCommand`、`defaultModel`、`skillPrefix`（Claude `/parax:`、Codex `$parax-`、AGY `/parax-`）
- 路径：`globalRoot` 相对用户主目录，Claude、Codex 和 AGY 分别用 `.parax/runtimes/claude`、`.parax/runtimes/codex` 和 `.parax/runtimes/agy`；生成 Skill 时，`hostSubdir` 相对输出根目录
- 生成：`frontmatter`（Claude 按 `stripFields` 删除字段，外部宿主只写 `name` 和 `description`，Codex 简介超过 `descriptionLimit` 时报错）、`generation`（`generateMetadata` 决定是否写出 `agents/openai.yaml`；`metadataFormat` 供体检查找元数据文件）、`pathRewrites`
- 运行时：`runtimeRoot`（`globalSymlinks`）
- 安装：`install`（相对用户主目录的 `globalSkillRoot`、供巡检区分仓内与临时产物的 `linkingStrategy`）
- 其他：`coAuthorTrailer`

生成文字中的 `${PARAX_ROOT}`、路径改写、调用改写和元数据生成见[宿主文档改写](host-docs.md#flow)；三家均生成含 `codex` 在内的全部 29 个 Skill，文件写出见[构建入口](gen-skill-docs.md#flow)。

运行时资源声明要覆盖已安装公共命令的本地依赖，以及生成说明要求读取的资源。安装流程按 `runtimeRoot.globalSymlinks` 复制这些资源，是否完整以全新安装目标中的实际文件为准。

## Flow

按名称取配置（`getHostConfig`）：

```text
按名称取配置（claude、codex、agy）
 ├─ 是登记表里登记的宿主名 ─▶ 返回该配置
 └─ 其他名字，包括原型链上的名字 ─▶ 报错，列出合法宿主
```

校验单个宿主（`validateHostConfig`）：

```text
逐项检查，错误全部收集后一起返回（没有错误就是空数组）
 ├─ name 未以小写字母开头，或含小写字母、数字、短横线以外的字符 ─▶ 记错
 ├─ displayName 为空 ─▶ 记错
 ├─ cliCommand 未以小写字母开头，或含小写字母、数字、下划线、短横线以外的字符 ─▶ 记错
 ├─ defaultModel 未在已知模型类别内 ─▶ 记错
 ├─ install.globalSkillRoot 没提供 ─▶ 跳过这一项
 ├─ globalRoot、hostSubdir，以及提供了的 install.globalSkillRoot（包括空字符串）：为空或含字母数字与 _ . / $ { } ~ - 以外的字符 ─▶ 记错
 ├─ frontmatter.mode 超出 allowlist 或 denylist ─▶ 记错
 └─ install.linkingStrategy 超出 real-dir-symlink 或 symlink-generated ─▶ 记错
构建入口在生成非 Claude 宿主前拿到结果（见[构建入口](gen-skill-docs.md#flow)）
 ├─ 没有错误 ─▶ 继续生成
 └─ 有错误 ─▶ 逐条打印 host-config [<宿主名>]: <错误>，以 1 结束
```

校验全部宿主（`validateAllConfigs`）：

```text
每个配置先单独校验，错误前加 [宿主名]
继续检查 name、hostSubdir、globalRoot，有重复就记错
安装和卸载入口拿到结果
 ├─ 没有错误 ─▶ 继续执行
 └─ 有错误 ─▶ 逐条打印 host-config: <错误>，以 1 结束
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 按名称取配置，名字已登记 | 返回该配置 | `getHostConfig` | 已登记宿主名返回对应配置 |
| 名字或参数未登记，包括原型链上的名字 | 报错，列出合法宿主 | `getHostConfig` | `test/host-machinery.test.ts`：拒绝未知宿主和原型链上的名字 |
| 三家已注册宿主 | 没有错误 | `validateHostConfig` | `test/host-config.test.ts`：三家宿主都通过 |
| name 格式不对 | 记错 | 同上 | `test/host-config.test.ts`：拒绝非小写标识 |
| displayName 为空 | 记错 | 同上 | `test/host-config.test.ts`：要求显示名 |
| 命令名未以小写字母开头，或含小写字母、数字、下划线、短横线以外的字符 | 记错 | 同上 | `test/host-config.test.ts`：拒绝非法命令名 |
| 默认模型未在已知模型类别内 | 记错 | 同上 | `test/host-config.test.ts`：未知模型类别返回错误 |
| `install.globalSkillRoot` 没提供 | 跳过这一项 | 同上 | Claude 配置不带该字段也通过 |
| 路径字段为空（包括提供了空的 `install.globalSkillRoot`）或含非法字符 | 记错 | 同上 | `test/host-config.test.ts`：拒绝空路径和非法字符 |
| frontmatter 模式超出 `allowlist` 或 `denylist`，或安装方式超出 `real-dir-symlink` 或 `symlink-generated` | 记错 | `validateHostConfig` | `test/host-config.test.ts`：拒绝未知模式和安装方式 |
| AGY | 运行时 `.parax/runtimes/agy`，插件 `.gemini/config/plugins/parax`，默认 `gemini`，使用独立合著者署名 | `hosts/agy.ts` | `test/host-docs.test.ts`、`test/gen-co-author-trailer.test.ts`、`test/agy-generation.test.ts` |
| 构建入口生成非 Claude 宿主前配置有错 | 逐条打印 `host-config [<宿主名>]: <错误>`，以 1 结束 | `scripts/gen-skill-docs.ts`，见[构建入口](gen-skill-docs.md#flow) | `test/host-config.test.ts` 核对错误数组；`test/gen-skill-docs.test.ts` 核对打印和退出 |
| 全部宿主一起校验 | 没有错误 | `validateAllConfigs` | `test/host-config.test.ts`：已注册宿主一起通过 |
| `name`、`hostSubdir` 或 `globalRoot` 重复 | 记错，写明两个宿主 | 同上 | `test/host-config.test.ts`：报告三种重复 |
| 单个配置有错 | 错误前加宿主名 | 同上 | `test/host-config.test.ts`：错误带宿主名前缀 |
| `validateAllConfigs` 返回错误 | 逐条打印 `host-config: <错误>`，以 1 结束，不再继续 | `setup.ts` 先处理帮助请求，继续安装时检查技能目录，再校验配置；`bin/parax-uninstall.ts` 在实际操作前校验 | 两个入口各自在校验报错后以 1 结束，安装目录不变 |

## Dependencies

`scripts/models.ts` 的 `Model` 类型和已知模型类别。

## Tests

`test/host-config.test.ts`；注册表本身另见 `test/host-machinery.test.ts`；安装资源另见 `test/release-install-setup.test.ts`、`test/release-install-codex.test.ts`、`test/release-install-doctor.test.ts`、`test/agy-lifecycle.test.ts`、`test/source-install-setup.test.ts`，以全新安装目标中的实际文件为准。
