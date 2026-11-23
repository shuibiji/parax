# gen-slug-setup

`scripts/resolvers/preamble/gen-slug-setup.ts`

## Purpose

两级前言都生成相同的两句话。启动脚本打印 `SLUG: <value>` 时，第一句说明脚本已找到 ParaX 的 `bin` 目录并取得项目标识；后续命令需要 `$SLUG` 时，在运行该命令的新 Shell 里使用打印的值。第二句给出项目状态路径 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<目录名>/`，目录名按[启动合同的项目目录规则](gen-preamble-bash.md#purpose)取。目录由相应的存储命令创建。

## Flow

```text
一级、二级前言固定输出两句话，不分宿主
  ├─ 启动时打印了 SLUG: → 后续命令用到 $SLUG 时，在新 Shell 中使用打印值；需要项目状态时，按存储接口规则取目录名
  └─ 启动时未打印 SLUG: → 两句说明不适用
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 启动脚本打印了 `SLUG:` | 后续命令用到 `$SLUG` 时，在新 Shell 中使用打印值；需要项目状态时，按存储接口规则取目录名 | `genSlugSetup()` 生成两句说明 | `test/gen-slug-setup.test.ts` 检查取值条件、新 Shell 赋值和状态路径；`test/preamble-assembly.test.ts` 检查组装位置 |
| 启动脚本未打印 `SLUG:` | 仍生成相同的文字，使用条件未满足 | 启动结果按[启动合同](gen-preamble-bash.md#branches)处理 | `test/gen-slug-setup.test.ts` 检查说明以打印值为前提；`test/preamble-bash-execution.test.ts` 核对启动输出 |

## Dependencies

[启动脚本打印的 `SLUG` 和存储命令使用的项目目录](gen-preamble-bash.md#purpose)。

## Tests

`test/gen-slug-setup.test.ts`、`test/preamble-assembly.test.ts`。
