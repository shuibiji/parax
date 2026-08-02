/**
 * @fileoverview 用例文件的形状校验 —— 把 `/bdd` 那份「机器形状」契约变成可执行的检查。
 *
 * ## 为什么要有这个
 *
 * `skills/bdd/SKILL.md` 的 `## Format contract (our machine shape — do not change)` 自己写着
 * **"Structure check (LLM-read, not script-enforced — no validator exists)"** —— 产品侧确实
 * 没有校验器，那是有意的（用例是散文 Gherkin，没有运行器）。
 *
 * 但**测试侧**可以有。此前那个真产出用例文件的付费用例
 * （`test/skill-e2e-main-workflows.test.ts:172-173`）只查两件事：
 *
 *   /### S\d+/                        —— 有编号块
 *   /Given[\s\S]*When[\s\S]*Then/     —— **整篇**匹配
 *
 * 第二条是整篇的，所以下面两种都放行（实测确认）：
 *
 *   三个场景各只有一个关键词（S1 只有 Given、S2 只有 When、S3 只有 Then）
 *   用 `## Group A` 分组 —— 而契约明写 "no `##` grouping"
 *
 * 这个模块把契约里那几条逐条落成检查，供付费用例和免费用例共用。
 *
 * ## 检查的是契约里明确写死的那些，不是风格
 *
 * 契约自己划了线：`### S<n>:` 是**约定**不是强制（"any `### ` heading counts"），
 * 所以这里不查编号格式；查的是结构性的四条 —— 分组、块的存在、三段齐全、块内顺序。
 */

export interface CaseShapeProblem {
    /** 出问题的场景标题；文件级问题为 null。 */
    block: string | null;
    problem: string;
}

/** 一个 `### ` 块：标题 + 正文。 */
interface Block {
    title: string;
    body: string;
}

/**
 * 契约允许的唯一一个尾部 `##` 小节。
 *
 * 原文：`One trailing ## Cross-Model Perspective section may follow the scenarios —
 * plan-case's adversarial step appends it when problems were found; it is a record,
 * not a scenario group.`
 */
const ALLOWED_TRAILING = "## Cross-Model Perspective";

/**
 * 逐行扫描，标出哪些行处在**不可解析区域**里。
 *
 * 两种：markdown 代码围栏（``` / ~~~），以及 `/bdd` 明确允许的 Gherkin 文档字符串
 * （`skills/bdd/SKILL.md:91` "Use a doc string (`\"\"\" … \"\"\"`) for multiline/structured"）。
 * 不认文档字符串的话，一段合法的多行载荷里只要有 `### 标题` 就会被当成假场景。
 */
function inertLines(lines: readonly string[]): boolean[] {
    const inert: boolean[] = [];
    let fence: {char: string; len: number} | null = null;
    let doc = false;
    for (const line of lines) {
        const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        const isDocDelim = /^\s*"""\s*$/.test(line);
        if (f && !doc) {
            const char = f[1]![0]!;
            const len = f[1]!.length;
            if (fence === null) { fence = {char, len}; inert.push(true); continue; }
            if (char === fence.char && len >= fence.len && f[2]!.trim() === "") { fence = null; inert.push(true); continue; }
        }
        if (isDocDelim && fence === null) { doc = !doc; inert.push(true); continue; }
        inert.push(fence !== null || doc);
    }
    return inert;
}

/**
 * 切出所有 `### ` 块。围栏与文档字符串里的标题不算。
 *
 * 遇到那个允许的尾部小节就**结束当前块** —— 否则一条不完整的场景，只要后面那段
 * 记录里有一行以 `Then` 开头，就被当成补齐了。
 */
function blocks(text: string): Block[] {
    const lines = text.split("\n");
    const inert = inertLines(lines);
    const out: Block[] = [];
    let cur: Block | null = null;
    for (const [i, line] of lines.entries()) {
        if (inert[i]) { if (cur) { cur.body += `${line}\n`; } continue; }
        if (/^ {0,3}### /.test(line)) {
            if (cur) { out.push(cur); }
            cur = {title: line.trim(), body: ""};
            continue;
        }
        if (/^ {0,3}##(?:[ \t]|$)/.test(line) && !/^ {0,3}###/.test(line)) {
            // 任何 `##` 都终结当前场景块(含那个允许的尾部小节)。
            if (cur) { out.push(cur); cur = null; }
            continue;
        }
        if (cur) { cur.body += `${line}\n`; }
    }
    if (cur) { out.push(cur); }
    return out;
}

/**
 * 按 `/bdd` 的格式契约检查一份用例文件。返回问题清单，空数组表示通过。
 *
 * 逐条对应契约：
 *  1. **扁平序列**：除了那一个允许的尾部小节，不许有 `##` 分组
 *  2. **至少一个 `### ` 块**
 *  3. **每块三段齐全**：Given / When / Then
 *  4. **块内严格顺序**：Given 在 When 前，When 在 Then 前
 *
 * 第 3、4 条按**块**判，不按整篇 —— 整篇判会放过"三个场景各只有一个关键词"。
 */
export function checkCaseShape(text: string): CaseShapeProblem[] {
    const problems: CaseShapeProblem[] = [];

    // ① 扁平:允许的那一个尾部小节之外,不许有 `##`(但 `###` 不算)
    const lines = text.split("\n");
    const inert = inertLines(lines);
    const groups: string[] = [];
    const trailingAt: number[] = [];
    let lastBlockAt = -1;
    for (const [i, line] of lines.entries()) {
        if (inert[i]) { continue; }
        if (/^ {0,3}### /.test(line)) { lastBlockAt = i; continue; }
        if (/^ {0,3}##(?:[ \t]|$)/.test(line) && !/^ {0,3}###/.test(line)) {
            if (line.trim() === ALLOWED_TRAILING) { trailingAt.push(i); }
            else { groups.push(line.trim()); }
        }
    }
    for (const g of groups) {
        problems.push({block: null, problem: `用了 \`##\` 分组,契约要求扁平序列: ${g}`});
    }
    // 那个小节**只允许一个，且必须在所有场景之后** —— 原来只按标题文字放行,
    // 于是写两个、或夹在 S1 与 S2 之间,都能通过。
    if (trailingAt.length > 1) {
        problems.push({block: null, problem: `\`${ALLOWED_TRAILING}\` 出现了 ${trailingAt.length} 次,契约只允许一个`});
    }
    for (const at of trailingAt) {
        if (lastBlockAt >= 0 && at < lastBlockAt) {
            problems.push({block: null, problem: `\`${ALLOWED_TRAILING}\` 夹在场景中间,契约要求它在所有场景之后`});
        }
    }

    // ② 至少一个块
    const bs = blocks(text);
    if (bs.length === 0) {
        problems.push({block: null, problem: "一个 `### ` 场景块都没有"});
        return problems;
    }

    // ③④ 每块三段齐全且顺序严格
    for (const b of bs) {
        // **块内也要跳过不可解析区域** —— 否则一段贴在场景里的示例(围栏或文档字符串)
        // 里的 Given/When/Then 会被当成这条场景自己的步骤:没有真步骤的场景蒙混过关,
        // 而示例里一个靠前的 `Then` 又会让真步骤被误判成顺序错。
        const bl = b.body.split("\n");
        const bi = inertLines(bl);
        const seq: string[] = [];
        for (const [i, line] of bl.entries()) {
            if (bi[i]) { continue; }
            const m = /^\s*(?:\*\*)?(Given|When|Then)\b/i.exec(line);
            if (m) { seq.push(m[1]![0]!.toUpperCase() + m[1]!.slice(1).toLowerCase()); }
        }
        const missing = (["Given", "When", "Then"] as const).filter((k) => !seq.includes(k));
        if (missing.length > 0) {
            problems.push({block: b.title, problem: `缺少 ${missing.join(" / ")}`});
            continue;
        }
        // **按整个序列判顺序,不是只看第一次出现** —— 只看首次的话
        // `Given / When / Given / Then` 会被判成合格,而它在 When 之后又回到了 Given。
        const rank: Record<string, number> = {Given: 0, When: 1, Then: 2};
        let worst = -1;
        let backtracked = false;
        for (const k of seq) {
            const r = rank[k]!;
            if (r < worst) { backtracked = true; break; }
            worst = Math.max(worst, r);
        }
        if (backtracked) {
            problems.push({block: b.title, problem: `Given / When / Then 顺序不对: ${seq.join(" → ")}`});
        }
    }
    return problems;
}
