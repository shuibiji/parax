# Freeze Skill — Adversarial Challenge Report

**Date:** 2026-06-28
**Scope:** freeze + unfreeze skills, `bin/parax-hooks.ts` hook implementation
**Verdict:** PASS with 2 doc issues, 1 untested mechanism, 1 design note

---

## Challenge 1: readFreezeState — 三种异常状态兜底行为

**Code:** `bin/parax-hooks.ts:154-160`

```ts
function readFreezeState(): { frozen: boolean; boundary: string | null } {
  if (!existsSync(FREEZE_STATE)) {
    return { frozen: false, boundary: null };
  }
  const b = readFileSync(FREEZE_STATE, "utf8").trim();
  return { frozen: true, boundary: b.length > 0 ? b : null };
}
```

### (a) 状态文件不存在 → `{ frozen: false, boundary: null }`

路径：main() line 176 `if (!frozen)` → 输出 `{}`（PASS）。
**结论：正确。** 无冻结状态 = 不拦任何写操作。

### (b) 状态文件存在但为空/纯空白 → `{ frozen: true, boundary: null }`

路径：main() line 180 `if (boundary === null)` → DENY，message 为 "freeze state file exists but is empty (corrupted)"。
**结论：正确，fail-closed。** 状态文件存在意味着用户意图是冻结，但边界丢失 = 无法判定范围 → 硬拦。

### (c) "Corrupted" 的边界定义

代码中"corrupted"涵盖以下情况，均导致 DENY：

| 状态文件内容 | readFreezeState 返回值 | 判决路径 | 结果 |
|---|---|---|---|
| 空 / 纯空白 | `{true, null}` | main():180 null check | DENY |
| 相对路径 `"relative/path"` | `{true, "relative/path"}` | checkFreeze():53 `!isAbsolute` | DENY |
| `"/"` | `{true, "/"}` | checkFreeze():53 `boundary === "/"` | DENY |
| `"\x00/foo"` (null 字节) | `{true, "\x00/foo"}` | checkFreeze():53 `!isAbsolute` (不以 `/` 开头) | DENY |
| `"/nonexistent"` | `{true, "/nonexistent"}` | checkFreeze 全通过 → PASS（无实际文件匹配） | **DENY（有效）** |

最后一行值得展开：边界 `/nonexistent` 合法（绝对路径、非 `/`），checkFreeze 返回 PASS。但因为该目录下没有实际文件，任何真实写入都会被 relative() 判为边界外 → DENY。这是**事实上的安全**，而非显式拦截。不算漏洞，因为攻击者无法利用它写入任意位置。

**JSON payload 畸变也是 fail-closed**（main():168-173）：JSON.parse 失败 → DENY。

**结论：三种异常状态均有明确定义的 fail-closed 行为。无静默放行路径。**

---

## Challenge 2: freezeDecision 路径匹配 — includes() vs relative()

**SKILL.md 散文声称（line 79）：**
> "checks whether the target file_path starts with that directory"

**实际代码（`bin/parax-hooks.ts:67-75`）：**
```ts
const b = resolve(boundary);
const f = resolve(filePath);
if (f === b) { return "PASS"; }
const rel = relative(b, f);
const inside = rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel);
return inside ? "PASS" : "DENY";
```

### 实测：`relative()` 对所有边界案例均正确

| 边界 | 目标文件 | relative() 结果 | 判决 | 正确？ |
|---|---|---|---|---|
| `/a/b` | `/a/b/file.txt` | `file.txt` | PASS | YES |
| `/a/b` | `/a/bc/d` | `../bc/d` | DENY | YES |
| `/a/b` | `/a/b` | `""` → exact match | PASS | YES |
| `/a/b` | `/a` | `..` | DENY | YES |
| `/a/b` | `/a/b/../../etc/passwd` | `../../etc/passwd` | DENY | YES |
| `/src` | `/src-old/file.txt` | `../src-old/file.txt` | DENY | YES |

### 结论

**代码正确，散文不精确。** `relative()` 的 `startsWith("..")` 检查比 `includes()` 或 `startsWith` 字符串前缀匹配更健壮：
- `relative("/a/b", "/a/bc/d")` → `../bc/d`，`startsWith("..")` = true → 正确判为边界外
- 若用 `includes()` 或 `startsWith("/a/b")`，`/a/bc/d` 会被误判为在边界内

**散文应修正为：** "checks containment via `path.relative()` with `..`-prefix detection" 或至少删除 "starts with" 这个误导性描述。

**关键判据：`resolve()` 先消灭 `../` 逃逸，`relative()` 再判定包含关系 — 两步防御，不存在前缀重叠误判。**

---

## Challenge 3: unfreeze 技能机制

### unfreeze 是纯散文技能

**unfreeze SKILL.md frontmatter 对比：**

| 字段 | freeze | unfreeze |
|---|---|---|
| `hooks` | `PreToolUse: Write\|Edit → bun ... freeze` | **无** |
| `allowed-tools` | Bash, Read, Write | Bash, Read |

unfreeze 没有注册任何 hook。它唯一的"机制"是告诉模型执行：
```bash
rm -f ~/.parax/freeze-dir.txt
```

### "hook 怎么知道解冻了？"

**答案：hook 不需要"知道"。** `parax-hooks.ts` 没有内存缓存 — 每次 Write/Edit 触发时，`readFreezeState()` 重新读磁盘文件（line 175）。状态文件被删后，下一次 hook 调用看到 `existsSync` = false → `{ frozen: false }` → PASS。

这是正确的设计：**state-in-filesystem 而非 state-in-memory**。无需 IPC、无需信号、无需重启。解冻即时生效。

### "需不需要调 parax-hooks.ts 的某个子命令？"

**不需要，且当前 dispatch 没有 unfreeze 子命令。**

`parax-hooks.ts:203`:
```
hooks: unknown subcommand (freeze | careful)
```

dispatch 只处理 `freeze` 和 `careful`。unfreeze 不经过 parax-hooks.ts — 它直接删文件。这比通过子命令更简洁：删除文件是原子操作，而子命令需要多一层 JSON 编解码。

### 残余开销（设计注意点）

解冻后，freeze skill 的 `PreToolUse` hook **仍然注册并触发**（因为它在 freeze SKILL.md 的 frontmatter 里是静态声明的）。每次 Write/Edit 仍然会：
1. spawn `bun parax-hooks.ts freeze`
2. `readFreezeState()` 读文件 → 不存在 → 输出 `{}`

开销：一次 bun 进程启动 + existsSync。对于频繁写操作的场景（如 TDD 循环），这是可感知的但非致命的。**真正关闭 hook 需要卸载 freeze skill 本身。**

如果追求零开销解冻，可选方案：
- unfreeze skill 也注册一个 hook，在 hook 里设内存标记跳过文件读取
- 或 freeze skill 的 hook 在 PASS 路径上缓存 "no state file" 结果（需要文件 mtime 校验）

**当前方案（纯删文件）在简洁性和正确性之间做了合理权衡。**

---

## 额外发现

### 1. 无测试覆盖

整个 freeze/unfreeze 机制没有任何测试文件。虽然 path containment 逻辑经手工验证正确，但以下场景值得自动化：
- 完整生命周期：freeze → write inside PASS → write outside DENY → unfreeze → write outside PASS
- 状态文件不存在/空/garbage 三种异常路径
- JSON payload 畸变路径

### 2. 状态文件尾随斜杠无实际作用

freeze SKILL.md 在写入前执行 `FREEZE_DIR="${FREEZE_DIR%/}/"` 确保尾随斜杠，但 `resolve()` 会将其 strip 掉。这是无害的冗余操作。

### 3. 错误消息引用 `/unfreeze` 但用户需手动调用

所有 DENY 消息都提示 "Use /unfreeze to lift"，但这依赖于用户看到消息后手动执行 `/unfreeze`。如果用户在 freeze 后离开会话，回来时可能忘记怎么解冻。这是 UX 问题，不是 bug。

### 4. freeze SKILL.md 散文 vs 代码的不一致点（汇总）

| 散文声称 | 代码实际 | 严重度 |
|---|---|---|
| "starts with that directory" | `relative()` containment | 低（代码正确，散文不精确） |
| "corrupt / '/' / relative boundary → DENY" | 还缺 `null` boundary（空文件）的处理描述 | 低（行为正确，文档漏项） |

---

## 判决

**PASS** — freeze 机制的核心逻辑正确且 fail-closed 一致。路径匹配实现比散文描述的更健壮。unfreeze 的纯删文件方案简洁正确，无需额外子命令。

**建议修复（优先级低）：**
1. 修正 SKILL.md line 79 "starts with" → 描述为 `relative()` containment
2. 补充 null boundary（空状态文件）的文档说明
3. 考虑为完整生命周期添加集成测试
