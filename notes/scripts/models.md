# models

`scripts/models.ts`

## Purpose

不同模型的做事习惯不一样，同一份技能给不同模型用时，要在技能开头补几条针对它的提醒，这些提醒叫补充规则。这份代码负责判断：一个模型名该用哪一套补充规则。

做法是把行为相近的模型归成一类，叫模型类别，每个类别对应一套补充规则。比如 `gpt-5.4-mini`、`gpt-5.4-turbo` 都属于 `gpt-5.4` 类别，`claude-sonnet-4-5` 属于 `claude` 类别。

认识的模型类别：`claude`、`opus-4-7`、`fable-5`、`opus-4-8`、`sonnet-5`、`gpt`、`gpt-5.4`、`gpt-5.6-sol`、`gpt-6-astra`、`gemini`、`o-series`。

用到它的地方：

- 生成技能时可以用 `--model` 指定模型。显式传入的模型名为空或不认识时，生成命令报错退出。没指定就用宿主的默认值：[Claude](../../hosts/claude.ts#L13) 默认 `claude`，[Codex](../../hosts/codex.ts#L16) 默认 `gpt`，[AGY](../../hosts/agy.ts#L16) 默认 `gemini`。
- 宿主配置检查默认模型时，用它确认这个名字是认识的模型类别（见[宿主配置](host-config.md#flow)）。
- 安装 Codex 技能时，安装程序取得模型名后，用 `resolveModel` 判断类别，再按选定的类别生成技能。参数、配置和默认值的选择见下文。

一级和二级前言都按选好的类别生成[模型补充规则](resolvers/preamble/gen-model-overlay.md#flow)。二级还包含各模型共用的[完整度说明](resolvers/preamble/gen-completeness.md#flow)。

### 给 Codex 安装 ParaX 技能时，怎么选模型类别

只要这次安装包括 Codex，就先选好模型类别，再按它生成 Codex 技能。[release 与 Git 两种安装方式](../install-doc.md#ownership-and-commands)，首次安装和修复（Repair）都这样做。

- 安装命令写了 `--model`：这次不装 Codex、参数缺值或模型名不认识时，安装命令报错并以非零状态退出。安装包括 Codex 且模型名认识时，使用对应类别，来源记为 `--model`。
- 没写 `--model`：`CODEX_HOME` 未设置时，从 `$HOME/.codex/config.toml` 读取；已设置时，只从它指定的绝对目录读取 `config.toml`。只看最外层的 `model` 设置；能归类时使用对应类别，来源记为 Codex 配置。
- 配置文件缺失或顶层没有 `model` 时，静默使用默认类别 `gpt`。
- 没写 `--model` 且 `CODEX_HOME` 显式为空或为相对路径时，选模阶段不读配置，提示后用默认值 `gpt`。配置文件读取失败或 TOML 解析出错，提示文件路径和实际原因，再按 `gpt` 生成。`model` 类型有误或模型名不认识时，同样报告原因并用 `gpt`。
- 安装和修复另行解析写入目录，即使指定了 `--model` 也要检查。`CODEX_HOME` 未设置、为空或全是空白时使用 `$HOME/.codex`；非空相对路径会在加锁前报错退出。
- 配置中的 `gpt-5.6-sol` 带后缀（比如日期）时，按 `gpt` 生成，来源仍记为 Codex 配置，并提示 Sol 专用的补充规则只认完整的 `gpt-5.6-sol`。通过 `--model` 显式传入同一个带后缀的名字时，也归到 `gpt`，不发这条配置提示。
- 提示里引用配置或环境里的文字之前，先去掉控制字符，防止伪造输出。
- 装完告诉用户：用的是哪个模型类别，它来自 `--model`、Codex 配置还是默认值，以及换模型后怎么重新安装 Codex。`--model` 只管这一次安装，想一直生效要写进 Codex 配置。安装过程只读 Codex 配置，不改它。

## Flow

判断模型名属于哪个模型类别（`resolveModel`）：

```text
拿到模型名，先去掉开头和结尾的空白（空格、Tab、换行）
 ├─ 正好就是某个类别名 ─▶ 直接用（gpt-5.6-sol 只能这样选中）
 ├─ gpt-5.4，或以 gpt-5.4- 开头 ─▶ gpt-5.4
 ├─ gpt-6-astra（6 后可加小数点和一串数字，astra 后可接连字符后缀）─▶ gpt-6-astra
 ├─ gpt，或以 gpt- 开头 ─▶ gpt（gpt-5.6-sol 后面带了别的字也归这里）
 ├─ o 加数字，或以 o 加数字- 开头 ─▶ o-series
 ├─ claude-opus-4-7，或以 claude-opus-4-7- 开头 ─▶ opus-4-7
 ├─ claude-fable-5，或以 claude-fable-5- 开头 ─▶ fable-5
 ├─ claude-opus-4-8，或以 claude-opus-4-8- 开头 ─▶ opus-4-8
 ├─ claude-sonnet-5，或以 claude-sonnet-5- 开头 ─▶ sonnet-5
 ├─ claude，或以 claude- 开头 ─▶ claude
 ├─ gemini，或以 gemini- 开头 ─▶ gemini
 └─ 空串或其他名字 ─▶ 不认识，返回 null
```

分得更细的类别先判断：`gpt-5.4`、`gpt-6-astra` 排在 `gpt` 前面；`opus-4-7`、`fable-5`、`opus-4-8`、`sonnet-5` 排在 `claude` 前面。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 正好是类别名 | 直接用 | [`resolveModel`](../../scripts/models.ts#L42) | `test/models.test.ts`：每个类别名原样返回 |
| 开头或结尾有空白 | 去掉后再判断 | 同上 | `test/models.test.ts`：去掉首尾空白 |
| 带版本号的模型名 | 归到对应类别 | 同上 | `test/models.test.ts`：版本号归到对应类别 |
| 既符合细分类别又符合大类别 | 用细分类别 | 同上 | `test/models.test.ts`：先判断更细的类别 |
| `gpt-5.6-sol` | 名字完全一样才归 `gpt-5.6-sol`，后面带别的字归 `gpt` | 同上 | 两种写法分别得到两个结果 |
| GPT-6 Astra | `gpt-6-astra`、`gpt-6-astra-preview`、`gpt-6.3-astra` 和 `gpt-6.3-astra-preview` 都归 `gpt-6-astra` | 同上 | `test/models.test.ts`：覆盖原名、小版本和后缀，`gpt-6.3-astral` 归 `gpt` |
| 空的、只有空白、不认识的名字 | 返回 `null` | `resolveModel` | `test/models.test.ts`：空名、纯空白和未知名均返回 `null` |

## Dependencies

归类模块没有外部依赖，不读配置文件。

## Tests

`test/models.test.ts` 直接检查类别清单和 `resolveModel` 的返回值。
