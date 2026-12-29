# gen-co-author-trailer

`scripts/resolvers/gen-co-author-trailer.ts`

## Purpose

`{{CO_AUTHOR_TRAILER}}` 无参数。Ship 用它在最后一笔提交的消息末尾加上当前宿主的共同作者署名。提交分组见 [Ship 的提交规则](../../ship-doc.md#version-changelog-and-commits)。署名取自 `hosts/claude.ts`、`hosts/codex.ts` 或 `hosts/agy.ts` 的 `coAuthorTrailer`。

## Flow

```text
按宿主名查配置（未给 hostName 时用 claude）
 ├─ 宿主未登记 ─▶ 传出 getHostConfig 的错误
 └─ 宿主已登记 ─▶ 读 coAuthorTrailer
      ├─ 有值 ─▶ 原样输出
      └─ 缺失或为空字符串 ─▶ 渲染报错，指出缺少的字段和配置文件
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Claude、Codex、AGY；未给 `hostName` 时用 Claude | 输出对应配置的署名行 | `genCoAuthorTrailer` | `test/resolver-sections-contract.test.ts` 核对各宿主及默认宿主的配置；`test/gen-co-author-trailer.test.ts` 核对配置变更后的署名；`test/section-mechanism.test.ts` 核对 Claude、Codex 和 AGY 的提交消息末行署名及 PR 正文无署名 |
| 宿主名未登记 | 传出查找错误 | `getHostConfig` | `test/resolver-sections-contract.test.ts`：未知宿主 |
| 已登记宿主的署名缺失或为空字符串 | 渲染报错，指出宿主、字段和配置文件 | `genCoAuthorTrailer` | `test/gen-co-author-trailer.test.ts`：字段缺失或为空字符串时的诊断 |

## Dependencies

`hosts/index.ts` 的 `getHostConfig` 负责[按名称查找宿主](../host-config.md#flow)。

## Tests

`test/gen-co-author-trailer.test.ts`、`test/resolver-sections-contract.test.ts`、`test/section-mechanism.test.ts`。
