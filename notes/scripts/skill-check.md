# skill-check

`scripts/skill-check.ts`

## Purpose

`bun run skill:check` 运行它，`bun run test` 开头也会先跑它。它检查生成出来的技能文件是否完整、是否和当前模板一致，以及浏览器调用和宿主调用写法是否符合规定。对源码目录和其中已有的产物只读；Codex 产物在新建的临时目录里生成和检查，结束后删除临时目录。

两种宿主分开检查，按宿主配置的 `install.linkingStrategy` 区分：

- 产物保存在仓库里的宿主（不是 `symlink-generated`，即 Claude）：用构建入口的只读比对（`--dry-run`），看产物和模板是否一致。比对规则见[构建入口](gen-skill-docs.md)。
- 产物不提交的宿主（`symlink-generated`，即 Codex）：生成器按宿主配置选择技能，在临时目录生成整套产物。生成成功后，检查器确认技能根目录存在，再逐个检查实际生成的直属技能目录中的 `SKILL.md`。检查残留调用时，`<名字>` 取自当前 `skills/` 下有主模板的目录名。

另外还做三项检查：

- 浏览器调用：在仓库里所有技能主文件和分段文件（包括手写技能）的 bash 代码块中，找出每一处 `parax-browser.ts <命令>`。命令名必须在浏览器命令清单里；`snapshot` 的参数再按浏览器命令行自己的规则检查（`snapshot` 不接受位置参数）。只拆出命令名和参数，不展开占位说明或变量（如 `"<exact-page-url>"`、`"${DESIGN_AUDIT_WIDTH}"`），也不执行命令。跳过 shell 注释，把反斜杠续行接回原调用；同一行由 shell 分隔符隔开的调用分别检查。作为参数出现的脚本文件名仍是参数，行尾 `|| exit $?` 这类 shell 写法不算浏览器参数。不合格就判失败，并报告文件和行号。
- 没有模板的技能文件：`skills/` 下有 `SKILL.md` 却没有 `SKILL.md.tmpl` 的目录，按构建入口的规则区分：没有生成标记的是手写技能，列出来提醒，不算失败；带生成标记的是模板已删的旧产物，由构建入口的只读比对判失败。
- 源码目录里不能出现 Codex 产物目录 `.agents`：出现就判失败，并留在原处不删。

## Flow

```text
先从 skills/ 找出有主模板的技能，再按注册顺序检查各宿主
 ├─ 产物保存在仓库里 ─▶ 运行 gen-skill-docs.ts --dry-run（PARAX_HOST=<宿主>）
 │    ├─ 退出 0 ─▶ 通过
 │    └─ 非零 ─▶ 记下失败，继续检查其余项，原因看构建入口的输出
 └─ 产物不提交 ─▶ 新建临时目录，运行 gen-skill-docs.ts（PARAX_HOST、PARAX_GENERATED_ROOT=临时目录）
      ├─ 非零 ─▶ 记下失败，跳过该宿主的产物检查
      └─ 退出 0 ─▶ 确认技能根目录存在，逐个检查其中的直属技能目录
           ├─ 技能根目录不存在，或某个技能目录缺 SKILL.md ─▶ 失败
           ├─ 技能根目录列举失败或技能文件读取失败 ─▶ 记下路径和原始错误，继续其余可检查项
           ├─ 还残留 Claude 的调用写法 /parax-<名字> 或 /parax:<名字> ─▶ 失败
           ├─ 还残留 Claude 的技能安装路径 .claude/skills ─▶ 失败
           └─ 都没有 ─▶ 通过
      ─▶ 删除临时目录
检查源码根是否有 .agents ─▶ 有则记下失败，不删除
检查仓库里所有技能文件 bash 代码块中的浏览器调用
 ├─ 分段目录列举失败或文档读取失败 ─▶ 记下路径和原始错误，继续其余文档
 ├─ 命令名不在命令清单里，或 snapshot 带了命令行规则不允许的参数 ─▶ 失败，报告文件和行号
 └─ 都符合 ─▶ 通过
区分 skills/ 下没有模板的技能文件
 ├─ 取得退役路径名单失败 ─▶ 记下原始错误，跳过手写分类，继续汇总
 ├─ 没有生成标记（手写技能）─▶ 列入提醒，不影响结果
 └─ 带生成标记（旧产物）─▶ 由构建入口的只读比对判失败
统计技能目录数和 bin 下的命令脚本数
依次打印宿主结果、浏览器检查、手写技能提醒、源码 .agents 检查和数量
全部通过 ─▶ 打印 HEALTHY，退出 0；否则 ─▶ 打印 FAILED，退出 1
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 产物都和模板一致，Codex 生成和逐个检查都通过，浏览器调用都合格，源码目录里没有 `.agents` | HEALTHY，退出 0 | `checkHostBuild` 和汇总 | `test/skill-check-freshness.test.ts`：当前产物和临时生成都健康 |
| 有人手改了仓库里的产物 | 比对不一致，FAILED | 同上 | `test/skill-check-freshness.test.ts`：手改的文件判为不一致 |
| 产物已按当前模板重新生成但还没提交 | 仍然通过 | 同上 | `test/skill-check-freshness.test.ts`：未提交但有效的重新生成仍然健康 |
| 仓库里的产物缺了 | 比对失败，不自动补回 | 同上 | `test/skill-check-freshness.test.ts`：缺文件判为失败且不被补回 |
| 构建入口因其他原因出错（参数、前言、宿主配置等） | 非零退出，FAILED，原因看构建入口的输出 | 同上 | 出错时结果为 FAILED，并保留构建入口的报错 |
| Codex 临时生成 | 在临时目录生成一整套名称以 `parax-` 开头的技能，不写进源码目录 | 同上 | `test/skill-check-freshness.test.ts`：Codex 在源码目录外生成一套 |
| Codex 生成器退出 0，但技能根目录不存在 | FAILED，报告缺失的根目录 | 临时宿主产物检查 | 生成器成功退出但不创建根目录，检查器报告目录缺失并退出 1 |
| Codex 生成的技能目录缺 `SKILL.md` | FAILED | Codex 逐个检查 | 缺文件时判为失败 |
| 临时技能根目录或源码分段目录列举失败，或已发现的技能文档读取失败 | FAILED，保留路径和原始错误；继续检查其余可读内容 | 临时宿主产物检查、浏览器调用检查 | 一份文件读取失败后，仍报告独立文档中的错误和最终结果 |
| Codex 生成的技能里还残留 `/parax-<名字>` 或 `/parax:<名字>` | FAILED；检查器和 [host-docs](host-docs.md) 的调用改写都检查调用名两侧：前面紧贴字母、数字、下划线或 `./~}+-` 中任一字符，或后面紧跟小写字母、数字或 `._/-` 中任一字符时，均跳过。`~/.codex/skills/parax-plan` 和 `bin/parax-plan.ts` 都是路径 | 同上 | 两种写法的残留都判为失败，文件名不误判 |
| Codex 生成的技能里还残留 `.claude/skills` 路径 | FAILED，报告技能和位置 | 同上 | 残留 Claude 技能安装路径判为失败 |
| 浏览器调用的命令名不在命令清单里，或 `snapshot` 的参数不合规则 | FAILED，报告文件和行号 | 浏览器调用检查 | 写错命令、`snapshot` 带位置参数判为失败；其余命令只检查命令名，参数保留原文 |
| 手写技能（没有模板也没有生成标记） | 列出来提醒，不影响结果；其中的浏览器调用照样检查 | 汇总 | 手写技能出现在提醒里，写错的浏览器调用仍判失败 |
| 模板已删的旧产物（带生成标记） | 由构建入口的只读比对判失败 | 同上 | 结果为 FAILED |
| 取得退役路径名单失败 | FAILED，报告实际错误，跳过依赖该名单的手写分类 | 手写技能提醒和汇总 | 保留宿主和浏览器结果，不用空名单推断哪些文件是手写的 |
| 源码目录里有 `.agents` | FAILED，不删除它 | 汇总 | `test/skill-check-freshness.test.ts`：源码目录里意外的 Codex 产物导致失败且不被删除 |
| 以后新注册的宿主 | 按它的安装方式自动纳入检查，不往源码目录写产物 | 遍历 `ALL_HOST_NAMES` | `test/skill-check-freshness.test.ts`：宿主汇总显示 `mirror` 的临时产物检查成功，生成器报告 `.mirror/skills/` 构建完成；检查结束后，源码副本下没有 `.agents` 和 `.mirror` 目录 |

## Dependencies

`hosts/index.ts` 的宿主注册表；`scripts/gen-llms-txt.ts` 的技能目录发现规则和有主模板的技能名单（`skillDirectories`、`templateDirectories`）；`scripts/gen-skill-docs.ts` 的命令行（`--dry-run`、`PARAX_HOST`、`PARAX_GENERATED_ROOT`）及其 `reconcileClaudeOrphans` 接口：传入技能源目录和有主模板的技能名集合，用返回的退役产物路径排除手写提醒；`bin/parax-browser.ts` 的命令清单和命令行规则（用于检查 `snapshot` 参数）；[host-docs](host-docs.md) 的调用改写规则。

## Tests

`test/skill-check-freshness.test.ts`。
