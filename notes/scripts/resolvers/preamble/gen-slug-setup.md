# gen-slug-setup

`scripts/resolvers/preamble/gen-slug-setup.ts`

## Purpose

一级、二级前言都有的两句话：启动脚本打印了 `SLUG` 时，说明它已经核对过运行时并设好 `$SLUG`（运行时缺失降级时不打印，这两句不适用）；ParaX 自己按项目保存的状态都放在 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/` 下。

## Flow

```text
固定输出两句话，不分宿主、不分等级
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 任何带前言的 Skill | 输出固定两句，以启动脚本打印了 `SLUG` 为前提，路径跟随状态目录 | `genSlugSetup`（`:12`） | `test/gen-slug-setup.test.ts`：说明以打印了 SLUG 为前提，路径跟随状态目录 |

## Dependencies

启动脚本打印的 `SLUG`。

## Tests

`test/gen-slug-setup.test.ts`。
