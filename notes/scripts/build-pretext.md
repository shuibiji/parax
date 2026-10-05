# build-pretext

`scripts/build-pretext.ts`

## Purpose

把已安装的 `@chenglou/pretext` 打包成浏览器能直接用的脚本，写到 `assets/pretext/pretext.js`，许可证原文写到 `assets/pretext/LICENSE`。HTML 原型用这个脚本做文字排版测量。

它是 `bun run build` 的第一步；`bun run skill:check` 的第一步用 `--check` 只核对、不写盘。

固定值写在 `lib/pretext-contract.ts`：版本 `0.0.8`、npm 包完整性、许可证内容的 sha256、打包结果的 sha256。这里的 sha256 用来核对安装的包和打包结果是否与审核过的版本逐字节一致，不一致就不发布。

## Flow

```text
读 node_modules/@chenglou/pretext/package.json
 ├─ 名字不是 @chenglou/pretext、版本不是 0.0.8、许可证不是 MIT ─▶ 报错
 │
读 LICENSE，算 sha256
 ├─ 和审核值不同 ─▶ 报错
 │
用 esbuild 打包 dist/layout.js：一个文件、压缩、立即执行函数、全局名 Pretext、开头附许可证原文
 ├─ 打包结果的 sha256 和审核值不同 ─▶ 报错
 │
--check？
 ├─ 是 ─▶ 磁盘上的 pretext.js 和 LICENSE 与本次结果逐字节相同 ─▶ 通过；否则报错，不修复
 └─ 否 ─▶ 原子写入 pretext.js 和 LICENSE
命令行：成功打印 built 或 checked 和文件路径；失败打印错误，退出 1
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 固定值 | 版本、npm 完整性、两个 sha256 和发布目录固定 | `lib/pretext-contract.ts` | `test/pretext-build.test.ts`：固定审核过的包、打包器、完整性和发布目录 |
| 正常打包 | 两次打包逐字节相同，开头带许可证 | `buildPretextAssets`（`:69`） | `test/pretext-build.test.ts`：重新打包逐字节相同 |
| 安装的包名字、版本或许可证类型不对 | 报错 | 同上 | `test/pretext-build.test.ts`：拒绝和审核版本不同的包 |
| 许可证内容和审核值不同 | 报错 | 同上 | 同上 |
| 打包结果和审核值不同 | 报错 | 同上 | 同上 |
| `--check` 且磁盘上的文件被改过 | 报错，不修复 | 同上 | `test/pretext-build.test.ts`：只检查时发现改动且不修复 |
| `--check` 且一致 | 通过 | 同上 | `test/pretext-build.test.ts`：重新打包后只检查通过 |

## Dependencies

`esbuild`；`lib/pretext-contract.ts`；`lib/file-transaction.ts` 的 `writeFileAtomic`。

## Tests

`test/pretext-build.test.ts`。
