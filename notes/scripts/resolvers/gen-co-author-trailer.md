# gen-co-author-trailer

`scripts/resolvers/gen-co-author-trailer.ts`

## Purpose

`{{CO_AUTHOR_TRAILER}}`，由 ship 使用：输出当前宿主提交信息里的共同作者署名行，取自宿主配置的 `coAuthorTrailer`（`hosts/claude.ts`、`hosts/codex.ts`）。

## Flow

```text
宿主名（不给时按 claude）─▶ 读宿主配置的 coAuthorTrailer
 ├─ 有 ─▶ 原样输出
 └─ 没有 ─▶ 构建报错：不能用别的宿主的共同作者署名，否则这个宿主的每个提交都署错名
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Claude、Codex | 输出各自的共同作者署名行 | `genCoAuthorTrailer`（`:15`） | `test/gen-co-author-trailer.test.ts`：两个宿主各用自己的署名 |
| 宿主没有配置共同作者署名 | 构建报错 | 同上 | `test/gen-co-author-trailer.test.ts`：没有配置署名的宿主报错 |

## Dependencies

`hosts/index.ts` 的 `getHostConfig`。

## Tests

`test/gen-co-author-trailer.test.ts`。
