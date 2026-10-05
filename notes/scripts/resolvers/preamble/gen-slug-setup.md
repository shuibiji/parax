# gen-slug-setup

`scripts/resolvers/preamble/gen-slug-setup.ts`

## Purpose

一级、二级前言都有的两句话：启动脚本已经核对过运行时并设好 `$SLUG`；所有按项目存放的路径都用 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/`。

## Flow

```text
固定输出两句话，不分宿主、不分等级
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 任何 Skill | 输出固定两句，路径跟随状态根目录 | `genSlugSetup`（`:12`） | `test/gen-slug-setup.test.ts`：路径跟随状态根目录 |

## Dependencies

启动脚本打印的 `SLUG`。

## Tests

`test/gen-slug-setup.test.ts`。
