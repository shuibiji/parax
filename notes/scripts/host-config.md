# host-config

`scripts/host-config.ts`

## Purpose

定义宿主配置的结构 `HostConfig`，并校验配置是否合法。两个宿主的实际配置在 `hosts/claude.ts` 和 `hosts/codex.ts`，由 `hosts/index.ts` 注册。

- 构建入口在生成非 Claude 宿主之前调用 `validateHostConfig`，有错就停（`scripts/gen-skill-docs.ts:453`）。
- 安装、体检、卸载、平台探测也读这些配置（`setup.ts`、`bin/parax-doctor.ts`、`bin/parax-uninstall.ts`、`bin/parax-platform-detect.ts`）。

字段按用途分：

- 身份：`name`、`displayName`、`cliCommand`、`cliAliases`、`defaultModel`
- 路径：`globalRoot`、`localSkillRoot`、`hostSubdir`、`usesEnvVars`
- 生成：`frontmatter`（保留或剥除字段、描述长度上限及超限处理）、`generation`（是否生成元数据、跳过或只生成哪些 Skill）、`pathRewrites`、`toolRewrites`、`suppressedResolvers`
- 运行时：`runtimeRoot`（`globalSymlinks`、`globalFiles`）
- 安装：`install`（`prefixable`、`globalSkillRoot`、`linkingStrategy`、`plugin`）
- 其他：`coAuthorTrailer`、`boundaryInstruction`

`localSkillRoot` 参与路径校验，但不决定生成或安装路径；`usesEnvVars`、`boundaryInstruction` 有宿主设置，没有生产读取。`runtimeRoot.globalFiles`、`install.plugin`、`generation.includeSkills`，以及 `frontmatter` 的 `extraFields`、`renameFields`、`conditionalFields` 有代码读取，但两个宿主都没有设置。

运行时资源声明必须覆盖已安装公共命令的本地依赖，以及生成说明要求读取的资源。问题偏好命令依赖的 `scripts/one-way-doors.ts` 和 `scripts/question-registry.ts` 必须随使用该能力的宿主安装，不能靠源码仓库路径或旧安装目录的残留文件补足。沿现有 `runtimeRoot.globalSymlinks`／`globalFiles` 声明和安装复制流程处理；配置路径合法与安装资源完整分别核对，不要求配置校验器另做依赖扫描。

## Flow

校验单个宿主（`validateHostConfig`，`:129`）：

```text
逐项检查，错误全部收集后一起返回（没有错误就是空数组）
 ├─ name 不是小写字母开头、只含小写字母数字和短横线 ─▶ 记错
 ├─ displayName 为空 ─▶ 记错
 ├─ cliCommand 或任何一个 cliAliases 含非法字符 ─▶ 记错
 ├─ globalRoot、localSkillRoot、hostSubdir、install.globalSkillRoot
 │    ├─ 含字母数字和 _ . / $ { } ~ - 以外的字符 ─▶ 记错
 │    └─ 为空、含 . 或 .. 段、以 / 开头 ─▶ 记错
 ├─ runtimeRoot.globalSymlinks 每一项、globalFiles 的每个目录和文件：为空、含 . 或 .. 段、以 / 开头 ─▶ 记错
 ├─ frontmatter.mode 不是 allowlist 或 denylist ─▶ 记错
 ├─ install.linkingStrategy 不是 real-dir-symlink、symlink-generated、marketplace-plugin ─▶ 记错
 ├─ 是 marketplace-plugin
 │    ├─ 没有 install.plugin ─▶ 记错
 │    └─ plugin 的 name 或 marketplace 不是小写标识 ─▶ 记错
 └─ 不是 marketplace-plugin 却给了 install.plugin ─▶ 记错
```

校验全部宿主（`validateAllConfigs`，`:215`）：

```text
每个配置先单独校验，错误前加 [宿主名]
name、hostSubdir、globalRoot 有重复 ─▶ 记错，写明两个宿主名
运行时资源声明 ─▶ 现有安装器按清单复制 ─▶ 核对公共命令依赖及生成说明引用
  ├─ 全新安装目标包含所需资源 ─▶ 按现有宿主入口运行
  └─ 依赖或引用资源未覆盖 ─▶ 资源声明不完整，不能借源码目录或旧安装残留判定完整
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 两个已注册宿主 | 没有错误 | `validateHostConfig` | `test/host-config.test.ts`：两个宿主都通过 |
| name 格式不对 | 记错 | 同上 | `test/host-config.test.ts`：拒绝非小写标识 |
| displayName 为空 | 记错 | 同上 | `test/host-config.test.ts`：要求显示名 |
| 命令名或别名含非法字符 | 记错，合法的别名不报 | 同上 | `test/host-config.test.ts`：拒绝非法命令名和别名 |
| 路径字段含非法字符 | 记错 | 同上 | `test/host-config.test.ts`：拒绝非法字符 |
| 路径为空、含 `.` 或 `..` 段、以 `/` 开头 | 记错 | `pathTraversalError`（`:116`） | `test/host-config.test.ts`：拒绝上级段、点段、空路径和绝对路径 |
| 运行时资产路径越出运行时根 | 记错，合法项不报 | 同上 | `test/host-config.test.ts`：运行时资产留在运行时根内 |
| 安装资源覆盖公共依赖 | 全新运行时包含公共命令及生成说明要求的资源；缺依赖不判完整 | 既有资源清单和 `copyHostRuntimeAssets`，不借源码目录或旧安装残留 | `test/setup-runtime-assets.test.ts`：两宿主资源包含实际本地依赖，覆盖问题偏好的两个脚本 |
| frontmatter 模式或安装方式不认识 | 记错 | `validateHostConfig` | `test/host-config.test.ts`：拒绝未知模式和安装方式 |
| 插件安装缺插件身份、身份格式不对，或非插件安装却给了插件身份 | 记错 | 同上 | `test/host-config.test.ts`：插件身份只用于插件安装 |
| 全部宿主一起校验 | 没有错误 | `validateAllConfigs` | `test/host-config.test.ts`：已注册宿主一起通过 |
| 名字、输出目录或全局根重复 | 记错，写明两个宿主 | 同上 | `test/host-config.test.ts`：报告三种重复 |
| 单个配置有错 | 错误前加宿主名 | 同上 | `test/host-config.test.ts`：错误带宿主名前缀 |

## Dependencies

`scripts/models.ts` 的 `Model` 类型。

## Tests

`test/host-config.test.ts`；注册表本身另见 `test/host-machinery.test.ts`；安装资源另见 `test/setup-runtime-assets.test.ts`。配置结构检查不能代替全新安装目标中的依赖核对。
