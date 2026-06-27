# Careful skill — adversarial review (Claude)

**Reviewer**: claude-careful | **Date**: 2026-06-28 | **Scope**: skills/careful + bin/parax-hooks.ts

## Gate summary

Ran `bun scripts/skill-check.ts` → all checks pass (typecheck, lint, build, dead commands, preamble wiring, comment bans, orphan exports, generators wiring, declaration order).

However: no unit tests exist for `checkCareful` / `carefulDecision` (tests deleted in 11665d8). All regex assertions below are verified via `ctx_execute` sandbox — the project has no test infrastructure exercising these patterns.

---

## Finding 1: 零测试覆盖 (HIGH)

**确认**：`find -name '*.test.ts' -o -name '*.spec.ts'` 返回空。`codegraph_explore` 对 `checkCareful`/`carefulDecision`/`HookDecision` 三者均报 `⚠️ no covering tests found`。测试在 commit `11665d8` (refactor: restructure bin/lib — delete tests) 被删除后未恢复。

**影响**：任何 regex 改动都可能静默破坏检测而无人察觉。`checkCareful` 85 行纯纯正则逻辑，零覆盖意味着每个新命令模式都是盲加。

**建议**：至少给 `checkCareful` 补参数化测试（输入 command 字符串，断言 PASS/ASK），覆盖白名单/危险命令/边界/误报四类。

---

## Finding 2: 引号内字符串误报 (MEDIUM)

**确认**（sandbox 实测）：

| 命令 | 期望 | 实际 | 问题 |
|------|------|------|------|
| `echo 'rm -rf is dangerous'` | PASS | **ASK** | echo 无害字符串被拦 |
| `cat file \| grep 'DROP TABLE'` | PASS | **ASK** | grep 模式被当成 DROP TABLE |

根因：所有 regex 都是裸匹配命令字符串全文，不区分代码和引号内字面量。`echo` / `grep` / `printf` / `cat <<EOF` 中包含危险关键词时会产生虚警。

**影响**：低。这类误报不阻断工作（用户点 proceed 即可），但积累噪音会削弱 guard 的可信度——用户习惯性点 proceed 后，真危险命令也可能被惯性放行。

**建议**：当前不紧急。如果噪音明显，可以考虑检测命令是否以 `echo`/`grep`/`printf` 开头并跳过。

---

## Finding 3: `git checkout ./dir` 和 `git restore ./dir` 漏网 (MEDIUM)

**确认**（sandbox 实测）：

```
Pattern: /\bgit\s+(checkout|restore)\s+\.(\s|$)/i
"git checkout ."          → ASK ✓
"git checkout ./dir"      → PASS ✗  (discards all changes in ./dir)
"git checkout ../dir"     → PASS ✗  (discards all changes in ../dir)
"git restore ./src/a.ts"  → PASS ✗  (discards single file)
```

根因：`\.(\s|$)` 要求 `.` 后紧跟空格或行尾，`./dir` 中 `/` 不满足。SKILL.md 保护表写的是 `git checkout .` / `git restore .`（只声明了裸 `.`），但 `./dir` 是同等破坏力的变体。

**建议**：将 regex 改为 `\.(/|\s|$)` 以覆盖 `./subdir` 路径。

---

## Finding 4: `docker compose rm -f` / `docker-compose rm -f` 漏网 (LOW)

**确认**（sandbox 实测）：

```
Pattern: /\bdocker\s+(rm\s+-f|container\s+rm|...)/i
"docker rm -f container"       → ASK ✓
"docker-compose rm -f"         → PASS ✗  (v1 compose)
"docker compose rm -f"         → PASS ✗  (v2 compose)
```

根因：regex 的 `docker\s+` 要求 `docker` 后直接跟动作词。`docker-compose` 和 `docker compose` 中间隔了 `-compose` / `compose`，不命中。

SKILL.md 保护表写的是 `docker rm -f` / `docker system prune` / `docker rmi -f`，未声明 compose 变体——所以这算 scope gap 而非实现 bug。但 docker compose `rm -f` 同样会强制删除停止的容器。

**建议**：可选补充 `docker-compose\s+rm\s+-f` 模式。

---

## Finding 5: `git push -ff` 漏网 (LOW)

**确认**：`(^|\s)-f\b` 中 `\b` 要求 `-f` 后是单词边界。`-ff` 两个 `f` 连续，`-f\b` 不命中。

```
"git push -f"   → ASK ✓
"git push -ff"  → PASS ✗  (-ff = --force, same semantics)
```

**影响**：低。`-ff` 使用频率远低于 `-f` / `--force`。

---

## Finding 6: `<!-- tools: -->` 注释指向无关子命令 (LOW)

**确认**：`skills/careful/SKILL.md.tmpl:76`：

```html
<!-- tools: bin/parax-codex.ts detect bin/parax-codex.ts parse -->
```

- `parax-codex.ts detect` — 做 git diff 判断 diff_exists/suggested_mode，与 careful 的 Bash 拦截无关。
- `parax-codex.ts parse` — 解析 Codex JSON 流输出，与 careful 无关。
- 无一 TypeScript 文件消费此 HTML 注释（grep 确认仅 .tmpl/.md 中有 `tools:` 文本）。

这条注释不会导致 `deadCommands` 误判（因为 `bin/parax-codex` 确实存在且被其他 skill 使用），但它是错误文档——读者会以为 careful 依赖这些子命令。

**建议**：删掉或替换为实际依赖：`bin/parax-hooks.ts careful`。

---

## Finding 7: `(^|\s)-f\b` 中 `^` 分支死代码 (LOW)

**确认**：regex `(^|\s)-f\b` 的 `^` 匹配字符串开头，但在完整上下文 `\bgit\s+push\b.*(--force\b|(^|\s)-f\b)` 中，`-f` 不可能出现在字符串开头（前面必有 `git push`）。无功能影响，纯死代码。

---

## Finding 8: plain `rm` 无 flag 时 `rm -i` / `rm -v` 不被拦 (NOTE)

**确认**（sandbox 实测）：

```
"rm -i file" → PASS  (-i 不含 r/f，第一分支不命中；第二分支 \s+[^-] 被 - 挡住)
"rm -v file" → PASS  (同上)
```

`rm -i` 交互式删除，跳过合理。`rm -v` 带 verbose 但不递归，删除显式指定的文件——在 guard 的设计哲学里算 borderline。当前行为一致：不递归的 rm 文件删除不做拦。不是 bug，记录供参考。

---

## Finding 9: `find -exec rm` / `xargs rm` 不拦 (NOTE)

**确认**（sandbox 实测）：

```
"find . -name '*.tmp' -exec rm {} \;" → PASS
"xargs rm -rf"                         → PASS
```

SKILL.md 显式声明："Commands containing `..` or shell operators (`&&`/`||`/`;`) with rm → conservative: warn"。未声明覆盖 `find -exec` 和 `xargs`。这些是迂回删除路径，但检测它们需要理解管道语义（而非常规 regex 匹配），复杂度跃升。当前不拦是合理取舍。

---

## 正确项确认

以下各项经核查无问题：

### `carefulDecision` 设计合理性
5 行薄封装，无过度设计。`checkCareful()` 做纯匹配返回 PASS/ASK，`carefulDecision()` 负责格式化 HookDecision（含 message）。关注点分离正确。如果在 `main()` 里内联这个映射反而会弄脏 dispatch 逻辑。

### fail-open 策略
JSON payload 解析失败 → `{}` (PASS)。与 SKILL.md 文档一致："unparseable command → {} (PASS, fail-open — never block normal work)"。careful 是软守卫（ask 而非 deny），fail-open 防止损坏的 JSON 阻断正常工作——合理。与 freeze 的 fail-closed 不对称是对的：freeze 是硬 deny，误拦代价低（用户 /unfreeze）；careful 是 ask，误拦累积噪音会磨损 guard。

### Hook 注册机制
SKILL.md.tmpl frontmatter `hooks: PreToolUse: - matcher: "Bash" hooks: - type: command command: "bun .../parax-hooks.ts careful"` — Claude Code 原生 PreToolUse hook 格式，安装后全局生效。

### 白名单机制
`RM_WHITELIST` 覆盖 9 个常见构建产物目录。`head` 提取算法正确：`t.replace(/^\.?\//, "").split("/")[0]` 拿目标的顶级目录——`./dist/foo` 解析为 `dist`，`node_modules/.cache` 解析为 `node_modules`，`../outside` 被前面的 `..` 检查挡住。

### 中文触发词
`小心一点` / `安全模式` — 自然中文表达，匹配用户的母语环境。

### `--force-with-lease` 豁免
`git push --force-with-lease` 被正确豁免（安全 git 模式）。`&&` 操作符中的 rm 被保守拦截。

### PREAMBLE 接线
`preamble-tier: 1` → 获得 tier1 底座（bootstrap + voice + completion status + search before building）。`{{PREAMBLE}}` 占位符恰一个，接线检查通过。

---

## 裁决

**整体质量：中上。** 核心逻辑 (`checkCareful`) 覆盖了主要的破坏性命令类别（rm/DROP/git push -f/git reset --hard/git checkout ./kubectl delete/docker rm -f），白名单机制正确，fail-open 策略合理，无过度设计。

**两个需要修的**：① 补测试（HIGH — 零覆盖对纯 regex 函数不可接受）；② `git checkout ./dir` 漏网（MEDIUM — 与已保护的 `git checkout .` 同等破坏力）。

**三个值得修的**：① 引号内字符串误报（降低噪音）；② `docker compose rm -f` 漏网；③ `<!-- tools: -->` 注释指向错误工具。

**其他**：`git push -ff` 漏网、`(^|\s)` 死代码——低优先级，可择机清理。
