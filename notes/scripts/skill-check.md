# skill-check

`scripts/skill-check.ts`

## Purpose

`bun run skill:check` 的第二步（第一步是 `bun scripts/build-pretext.ts --check`）：检查每个已注册宿主的生成产物是否健康，并确认源码目录里没有留下 Codex 的临时产物。`bun run test` 开头也会先跑它。

两种宿主分开处理，依据是宿主配置的 `install.linkingStrategy`：

- 不是 `symlink-generated`（Claude）：产物提交在仓库里，用构建入口的 `--dry-run` 核对是否和模板一致，只读不写。
- 是 `symlink-generated`（Codex）：产物不提交，在系统临时目录里完整生成一次，结束后删掉临时目录。

## Flow

```text
对每个已注册宿主
 ├─ 产物提交在仓库里 ─▶ 运行 gen-skill-docs.ts --dry-run（PARAX_HOST=<宿主>）
 └─ 产物不提交 ─▶ 在临时目录运行 gen-skill-docs.ts（PARAX_HOST、PARAX_GENERATED_ROOT=临时目录），结束删除临时目录
 │
汇总
 ├─ 构建能跑起来：提交型宿主退出 0 或 1（1 表示有过期文件），临时型宿主退出 0
 ├─ 提交型产物都是最新：提交型宿主都退出 0
 ├─ 临时型产物都生成成功：临时型宿主都退出 0
 └─ 源码目录没有 .agents
 │
打印每一项的勾或叉、Skill 目录数和 bin 下的命令数
四项都满足 ─▶ 打印 HEALTHY，退出 0；否则 ─▶ 打印 FAILED，退出 1
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 产物都最新，Codex 临时生成成功，源码目录干净 | HEALTHY，退出 0 | `checkHostBuild`（`:46`）和汇总 | `test/skill-check-freshness.test.ts`：当前产物和临时生成都健康 |
| 有人手改了提交的产物 | 判为过期，FAILED | 同上 | `test/skill-check-freshness.test.ts`：手改的文件判为过期 |
| 产物已按当前模板重新生成但还没提交 | 仍然健康 | 同上 | `test/skill-check-freshness.test.ts`：未提交但有效的重新生成仍然健康 |
| 提交的产物缺了 | 判为过期，不自动补回 | 同上 | `test/skill-check-freshness.test.ts`：缺文件判为过期且不被补回 |
| Codex 临时生成 | 在临时目录生成一整套带前缀的 Skill，不写进源码目录 | 同上 | `test/skill-check-freshness.test.ts`：Codex 在源码目录外生成一套 |
| 源码目录里有 `.agents` | FAILED，不删除它 | 汇总 | `test/skill-check-freshness.test.ts`：源码目录里意外的临时产物导致失败且不被删除 |
| 以后新注册的宿主 | 按它的安装方式自动纳入检查，不往源码目录写产物 | 遍历 `ALL_HOST_NAMES` | `test/skill-check-freshness.test.ts`：新注册的宿主被检查且不写进源码目录 |

## Dependencies

`hosts/index.ts` 的宿主注册表；`scripts/gen-skill-docs.ts` 的命令行（`--dry-run`、`PARAX_HOST`、`PARAX_GENERATED_ROOT`）。

## Tests

`test/skill-check-freshness.test.ts`。
