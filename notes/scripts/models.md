# models

`scripts/models.ts`

## Purpose

不同模型的做事习惯不一样，同一份技能给不同模型用时，要在技能开头补几条针对它的提醒，这些提醒叫补充规则。这份代码负责判断：一个模型名该用哪一套补充规则。

做法是把行为相近的模型归成一类，叫模型类别，每个类别对应一套补充规则。比如 `gpt-5.4-mini`、`gpt-5.4-turbo` 都属于 `gpt-5.4` 类别，`claude-sonnet-4-5` 属于 `claude` 类别。

认识的模型类别：`claude`、`opus-4-7`、`fable-5`、`opus-4-8`、`sonnet-5`、`gpt`、`gpt-5.4`、`gpt-5.6-sol`、`gemini`、`o-series`。

用到它的地方：

- 生成技能时可以用 `--model` 指定模型；没指定就用宿主的默认值：Claude 默认 `claude`，Codex 默认 `gpt`（`hosts/claude.ts:13`、`hosts/codex.ts:13`）。
- 宿主配置检查默认模型时，用它确认这个名字是认识的模型类别（见[宿主配置](host-config.md)）。
- 安装 Codex 时，用它决定 Codex 技能按哪个模型类别生成（见下文“给 Codex 安装 ParaX 技能时，怎么选模型类别”）。

一级和二级前言都按选好的类别生成[模型补充规则](resolvers/preamble/gen-model-overlay.md#flow)。二级前言在构建时未选 `terse` 的情况下，还按类别选择 [Completeness](resolvers/preamble/gen-completeness.md#flow) 的正文。

### 给 Codex 安装 ParaX 技能时，怎么选模型类别

只要这次安装包括 Codex，就先选好模型类别，再按它生成 Codex 技能。npm 全局安装、npx、Git 三种安装方式，首次安装和修复（Repair）都这样做。

- 安装命令写了 `--model`：只有这次安装包括 Codex 才允许这样写；名字认识就用它；没写值或者不认识，就报错退出。
- 没写 `--model`：`CODEX_HOME` 未设置时，从 `$HOME/.codex/config.toml` 读取；已设置时，只从它指定的绝对目录读取 `config.toml`。只看最外层的 `model` 设置。
- 配置文件不存在，或者里面没写 `model`：按 `gpt` 生成（默认值）。
- 以下情况先提示用户，再按 `gpt` 生成：`CODEX_HOME` 显式为空或为相对路径；配置文件读不出来或格式不对；`model` 写的不是文字；写的模型不认识。
- `model` 写的是 `gpt-5.6-sol` 后面又带了别的字（比如日期）：按 `gpt` 生成，并提示用户 Sol 专用的补充规则只认完整准确的 `gpt-5.6-sol`。
- 提示里引用配置或环境里的文字之前，先去掉控制字符，防止伪造输出。
- 装完告诉用户：用的是哪个模型类别，它来自 `--model`、Codex 配置还是默认值，以及换模型后怎么重新安装 Codex。`--model` 只管这一次安装，想一直生效要写进 Codex 配置。安装过程只读 Codex 配置，不改它。

## Flow

判断模型名属于哪个模型类别（`resolveModel`）：

```text
拿到模型名，先去掉开头和结尾的空白（空格、Tab、换行）
 ├─ 是空的 ─▶ 不认识，返回 null
 ├─ 正好就是某个类别名 ─▶ 直接用（gpt-5.6-sol 只能这样选中）
 ├─ gpt-5.4，或以 gpt-5.4- 开头 ─▶ gpt-5.4
 ├─ gpt，或以 gpt- 开头 ─▶ gpt（gpt-5.6-sol 后面带了别的字也归这里）
 ├─ o 加数字，或以 o 加数字- 开头 ─▶ o-series
 ├─ claude-opus-4-7，或以 claude-opus-4-7- 开头 ─▶ opus-4-7
 ├─ claude-fable-5，或以 claude-fable-5- 开头 ─▶ fable-5
 ├─ claude-opus-4-8，或以 claude-opus-4-8- 开头 ─▶ opus-4-8
 ├─ claude-sonnet-5，或以 claude-sonnet-5- 开头 ─▶ sonnet-5
 ├─ claude，或以 claude- 开头 ─▶ claude
 ├─ gemini，或以 gemini- 开头 ─▶ gemini
 └─ 都不是 ─▶ 不认识，返回 null
```

分得更细的类别先判断：`gpt-5.4` 排在 `gpt` 前面；`opus-4-7`、`fable-5`、`opus-4-8`、`sonnet-5` 排在 `claude` 前面。

给 Codex 安装 ParaX 技能时，怎么选模型类别：

```text
安装命令写了 --model，但这次不装 Codex ─▶ 报错退出
这次装 Codex
 ├─ 写了 --model
 │    ├─ 认识 ─▶ 用它（来自 --model）
 │    └─ 没写值或不认识 ─▶ 报错退出
 └─ 没写 --model ─▶ CODEX_HOME 未设置时用 $HOME/.codex，已设置时用指定目录
      ├─ 指定目录为空或为相对路径 ─▶ 提示后用 gpt（默认值），不读配置
      └─ 从该目录的 config.toml 读取最外层的 model
           ├─ 文件不存在或没写 model ─▶ gpt（默认值）
           ├─ 读不出来、格式不对、model 不是文字或不认识 ─▶ 提示后用 gpt（默认值）
           ├─ gpt-5.6-sol 后面带了别的字 ─▶ gpt（来自 Codex 配置），提示要写完整准确的名字
           └─ 认识 ─▶ 用这个类别（来自 Codex 配置）
 ─▶ 按选好的类别生成 Codex 技能 ─▶ 装完告诉用户类别、它从哪来、怎么换
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 正好是类别名 | 直接用 | `resolveModel`（`:23`） | `test/models.test.ts`：每个类别名原样返回 |
| 开头或结尾有空白 | 去掉后再判断 | 同上 | `test/models.test.ts`：去掉首尾空白 |
| 带版本号的模型名 | 归到对应类别 | 同上 | `test/models.test.ts`：版本号归到对应类别 |
| 既符合细分类别又符合大类别 | 用细分类别 | 同上 | `test/models.test.ts`：先判断更细的类别 |
| `gpt-5.6-sol` | 名字完全一样才归 `gpt-5.6-sol`，后面带别的字归 `gpt` | 同上 | 两种写法分别得到两个结果 |
| 空的、只有空白、不认识的名字 | 返回 null；生成技能时报错退出，安装读配置时先提示再用 `gpt` | 同上及各调用方 | `test/models.test.ts`：拒绝空名和未知名 |
| 写了 `--model` 但这次不装 Codex | 报错退出 | 安装流程 | 不装 Codex 时写 `--model` 以非零状态退出 |
| 写了 `--model` | 认识就用；没写值或不认识就报错退出 | 同上 | 有效值用于生成，缺值和未知值以非零状态退出 |
| 没写 `--model`，配置文件不存在或没写 `model` | 用 `gpt`（默认值） | 同上 | 没有 Codex 配置时生成 `gpt` 版 |
| 配置有问题 | 先提示，再用 `gpt` | 同上 | 每种问题都有提示，并生成 `gpt` 版 |
| 配置文件最外层的 `model` 是带后缀的 `gpt-5.6-sol` | 用 `gpt`，来源仍为 Codex 配置，并提示 Sol 规则只认完整名字 | 同上 | 安装结果显示类别来自配置；显式 `--model` 归类时不发这条提示 |
| 配置里的模型认识 | 用这个类别（来自 Codex 配置） | 同上 | 生成的 Codex 技能用的是这个类别 |
| 生成 Codex 技能（安装和 Repair） | 按选好的类别生成 | 同上 | 生成的 Codex 技能用的是选好的类别 |
| 装完 | 告诉用户类别、它从哪来、怎么换；`--model` 只管这一次；不改 Codex 配置 | 同上 | 输出里有类别和来处，Codex 配置没变 |

## Dependencies

无。安装时只读 Codex 的 `config.toml`。

## Tests

`test/models.test.ts`；安装时选模型类别的各种情况由安装测试覆盖。
