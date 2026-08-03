# 提交前逐项自查

每一条都来自这个仓库里**真犯过**的错，不是通用条目。括号里是那次犯错的位置，
方便判断"这条到底在防什么"。

---

## 一、说"没有"之前

**1. 按机制搜，不按文件名、不按一种拼法。**

- 判过 `/checklists` 的 NEVER_GATE 规则"两边都没测"——假的。
  `test/checklist-stats.test.ts:87-98` 用 12 次零发现调度驱动了真二进制。
  我搜的是散文措辞 `never gated`，而机制名叫 `NEVER_GATE`（`bin/parax-checklist-stats.ts:29`）。
- 判过那段 npm 身份 bash"从没被执行过"——假的。
  `test/tasks-writer-reader-run.test.ts` 的 `describe("npm 身份闸…")` 早就抽出来对真 npm 跑过。
  我搜的是 `NPM_IDENTITY_OK`，而那份测试只断言 `MISMATCH`。
- 判过 `/parax-upgrade`、`/unfreeze`"本轮没判据"——假的。
  它们的判据叫 `test/upgrade-identity-run.test.ts`、`test/freeze-hook.test.ts`，
  文件名里没有技能名。

**2. 占位符要连 `sections/` 一起扫。**
`{{REVIEW_DASHBOARD}}` 三个消费方里两个写在分段模板里，只看 `SKILL.md.tmpl` 一个都找不到。

**3. 跨库对比别死搜品牌字面。** parax↔gstack 对比时按内容/机制搜。

---

## 二、下判断之前

**4. 先跑真东西，不从名字推行为。**

- 断言 `.codegraph/graph.db` ——真名是 `codegraph.db`（`bin/parax-codegraph.ts:30`）。
  夹具造错名字，"新鲜/陈旧"两条永远走不到，却红在别的地方。
- 说 CLI"有三条 exit 0 带 reason"——漏了第四条（`bin/parax-codegraph.ts:129`，语法检测失败）。

**5. 变异之前先断言变异**已经落到磁盘、并且**到达了被测产物**。

- `bun run build` 只生成 claude 那份（`scripts/gen-skill-docs.ts:205` 读 `PARAX_HOST`，默认 claude）。
  改 `hosts/codex.ts` 后不跑 `PARAX_HOST=codex bun run build`，变异到不了 `.agents/skills/`，
  跑出来的"绿"是假的。
- 锚点没唯一命中要报**"跳过"**，不能报"没咬"——两者结论相反。
- shell 转义会让替换静默失效。变异写独立 `.py`，`try/finally` 还原，结尾看 `git status`。

**6. 变异不咬时，先分清"判据漏了"还是"改动不可观测"。**
`bin/parax-codegraph.ts:151-152` 写死 `available: true` 且用 `stale.exitCode`，
两个 helper 算的 `available`/`exitCode` 从没被读过。改它们不可观测，
不是判据的锅——但要在注释里写清这条守不住什么。

**7. 报告数字前先看见输出。** 有一次把后台命令的结果当成已知数报出去了（数字碰巧对，但那是预测）。

---

## 三、判据本身

**8. 子串匹配 = 尾巴可以随便挂。**
表格第三列用 `toMatch` 时，`warn; fallback to Read/grep` 后面挂
`, then stop and ask the user before continuing` 照样绿。短句一律 `toBe`。

**9. 逐字钉死只管"这一段的字没被改"，管不到：**
- 旁边**另起一节**压过去 → 钉小节序列
- 同一节**其它行**加一句反的 → 该节纳入扫描
- 块**后面紧邻**挂一句 → 扫紧后方
- **注册表**包一层 → 断言 `RESOLVERS[token](ctx) === gen函数()`
- **宿主全局改写**（`applyToolRewrites` 是 `split().join()`）→ 宿主产物也要比对

**10. 规则写在哪，判据就得读哪。** 消费方读的常常不是那份文档。
6 个技能读的是 `scripts/resolvers/gen-codegraph-probe.ts`，不是 `/codegraph` 的表。
只改一头就是新造一个分叉——这个错我在同一轮里自己犯了一次。

**11. 取 resolver 的输出要调函数，不要从源码截模板串。**
截源码拿到的是 TS 的表示（反引号写作 `` \` ``），扫描和逐字比对都对着带反斜杠的文本做。

**12. 窗口式启发法（"否定词在附近就放行"）是死胡同。**
放宽则真坏话伪装得逞，收窄则正常话误报。命中数少就**逐条登记**，不猜。

**13. 顺序断言比两次独立存在性强。** 要求 X 在 Y 之前，用 `indexOf` 比位置。

---

## 四、跑与推

**14. 先记基线，报增量。** 说"没有回归"要有一个真跑出来的数去减。

**15. 一条测试在整片绿里翻红：单跑、重跑组、`git stash` 后在干净树上跑，
再定"偶发/回归"并给出理由。**
`test/tasks-writer-reader-run.test.ts` 那 3 条是既有的网络超时，不是我的改动——
是 stash 后在干净树上跑同样红才确认的。

**16. 日常闸里不许有依赖线上服务的测试。** 那 3 条跑真 npm registry，
限时 5 秒而 `npm view` 顺利时也要 2.6 秒，网一慢就把 pre-push 堵死。
改走 `test/helpers/npm-stub.ts` 的 PATH 桩。

**17. 桩必须记 argv 并断言它。** 否则桩对任何参数都吐同一个值，
换成查别的包、别的字段照样过，行为判据成摆设。

**18. `git push` 不许进管道。** `git push … | tail` 的退出码是 `tail` 的，
失败会被读成成功（犯过一次，说了"已推送"其实没推）。推完独立跑
`git rev-parse origin/main` 对一遍。

**19. 只提交这次任务碰过的文件。** 逐个 `git add`，不用 `git add <dir>`。

---

## 五、双声

**20. 两边读**逐字同一份 prompt**（组装成一个变量两边都读）。**

**21. 两边都回来才提交。** 犯过一次：只等到 subagent 就提交，codex 回来后报出散文自相矛盾。
另一次整轮漏掉了一个文件的双声，补做时查出 18 条。

**22. 审查中途别改被审的文件。** 改了就告诉它按磁盘当前内容重审，并列出已修的条目让它别重复报。

**23. 它的发现是假设，不是结论。** 逐条自己核实。
本轮 codex 报"只改渲染产物无人管"——实测不成立，`test/build-idempotency.test.ts:74`
重建后逐字节比对，手改立刻报 drift；它只跑了单个测试文件。
Claude 报 codegraph 那条分支改坏会"6 个技能集体退回 grep"——严重性判错，那是死字段。

**24. codex 超时先看它卡在哪。** 两次各烧 15 分钟没产出，
一次是撞沙箱不许 `rm -f`（它在拷仓库），一次是 prompt 太大。
prompt 砍窄 + 明说别拷仓库别用 rm，就跑完了。

---

## 六、散文

**25. `SKILL.md` / `.tmpl` / resolver 输出里不许有中文。** TS 测试注释可以。
（`test/prose-language.test.ts` 会抓，但改的时候就该记得。）

**26. 一处散文改了，看它在别处有没有副本或对应物。**
改了 `/codegraph` 的表，resolver 那份映射要跟着改；改了 `.tmpl` 要 `bun run build`。

**27. 手写的段落注意换行宽度**——插进去的长句不重排会渲染成一行超长文本。

---

## 附：这份清单自己的规矩

**行号会漂。** 上面凡是引用具体位置的，尽量写**可搜的锚**（函数名、`describe` 标题、
唯一字符串），少写裸行号——这份清单第一版就写了 `tasks-writer-reader-run.test.ts:201`，
而我在同一次会话里给那个文件加了两行 import，行号当场变成 210。

写完之后逐条跑一遍：每个引用的位置要么能 `grep` 到那个锚，要么就是错的。
