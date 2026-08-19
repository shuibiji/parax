/**
 * @fileoverview /checklists 的选择规则表 —— `/implement` 写码时读的那一份。
 *
 * ## 这张表管什么
 *
 * `skills/checklists/SKILL.md` 的 `## The reference files` 是一张确定性规则表，
 * 决定写码时加载哪几份标准。散文里说它"两个执行点共读"，而实际渲染成了**两份**
 * （见下），这份文件守的是写码那一端。
 *
 * 表里 8 份领域清单，3 份永远加载，5 份按范围。散文自己写着这是
 * "deterministic, not guesswork — one rule table, rendered from a single source"。
 *
 * ## 这份守的是**写码那一端**，不是派发那一端 —— 别搞混
 *
 * `skills/checklists/SKILL.md` 只有一个读者：`skills/implement/SKILL.md:932`。
 * **`/review` 根本不读它** —— 派发时它读的是同一个生成器渲染出的另一份
 * （`scripts/resolvers/gen-review-parallel-checklists.ts` → `skills/review/SKILL.md`
 * 与 `skills/ship/sections/pre-merge-review.md`），而真正决定跳不跳的是
 * `bin/parax-checklist-stats.ts:29` 那个 `NEVER_GATE` 集合。
 *
 * 所以：删掉本文件守的那句 EXCEPTION，安全清单**照跑**（派发端不受影响）；
 * 它真正的后果是**写码时**不再按安全标准建，等到评审才发现 —— 已经是返工。
 *
 * ## 派发那一端已经有更强的守卫，这份不重复
 *
 *   `test/checklist-stats.test.ts:87-98`  真跑二进制、灌 12 次零发现，断言
 *                                          `security:.*[NEVER_GATE]` 且不被打成 GATE_CANDIDATE
 *   `test/clearance-wiring.test.ts:188`   钉渲染进 `/review` 的那份规则文字
 *
 * 本文件早先的头注释写的是"两边都没测"、"两个执行点读同一份" —— **两句都是错的**，
 * 已改正。搜错了词是原因：散文里叫 `never gated`，真机制叫 `NEVER_GATE`。
 *
 * ## 判据形式
 *
 * 表按**行**解析，不是整段搜串 —— 整段搜放得过"把某一行的条件挪到另一行"。
 * 其余守卫只承诺逐字与结构；语义改写不交给关键词黑名单判断。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {getHostConfig} from "../hosts/index.ts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";
import {
    genChecklistSelection,
    genReviewParallelChecklists,
} from "../scripts/resolvers/gen-review-parallel-checklists.ts";

const REPO = join(import.meta.dir, "..");
const skill = (): string => readFileSync(join(REPO, "skills/checklists/SKILL.md"), "utf8");
const reviewProducts = (): {claude: string; codex: string} => {
    const claude = readFileSync(join(REPO, "skills/review/SKILL.md"), "utf8");
    const generated = buildExternalSkill(
        getHostConfig("codex"),
        "review",
        join(REPO, "skills/review/SKILL.md.tmpl"),
        REPO,
    );
    const codex = generated.files.find((file) => file.rel.endsWith("/SKILL.md"))!.content;
    return {claude, codex};
};

/** 取 `## The reference files` 那一节。到下一个不在围栏里的 `##` 为止。 */
function section(): string {
    const t = skill();
    const head = "## The reference files";
    const m = new RegExp(`^${head}$`, "m").exec(t);
    if (!m) { throw new Error("找不到整行相等的「## The reference files」—— 小节改名了"); }
    const from = m.index;
    let fence: {char: string; len: number} | null = null;
    let i = from + head.length;
    while (i < t.length) {
        const nl = t.indexOf("\n", i);
        const line = t.slice(i, nl < 0 ? t.length : nl);
        const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (f) {
            const char = f[1]![0]!;
            const len = f[1]!.length;
            if (fence === null) { fence = {char, len}; }
            else if (char === fence.char && len >= fence.len && f[2]!.trim() === "") { fence = null; }
        } else if (fence === null && /^ {0,3}#{1,2}(?:[ \t]|$)/.test(line)) {
            return t.slice(from, i - 1);
        }
        if (nl < 0) { break; }
        i = nl + 1;
    }
    return t.slice(from);
}

/** 规则表的每一行：清单名 → 写时条件 / 审时条件。 */
function rows(): Array<{name: string; write: string; review: string}> {
    const out: Array<{name: string; write: string; review: string}> = [];
    for (const line of section().split("\n")) {
        const m = /^\|\s*`references\/([a-z-]+\.md)`\s*\|([^|]*)\|([^|]*)\|/.exec(line);
        if (m) { out.push({name: m[1]!, write: m[2]!.trim(), review: m[3]!.trim()}); }
    }
    return out;
}

/** 表里某一行。取不到就抛 —— 少一行意味着那份清单从此不被任何一端读。 */
function row(name: string): {name: string; write: string; review: string} {
    const r = rows().find((x) => x.name === name);
    if (!r) { throw new Error(`规则表里没有 ${name} 这一行 —— 它从此不会被加载也不会被派发`); }
    return r;
}

describe("八份领域清单一份不少，且两端条件各就各位", () => {
    test("★ 正好八行", () => {
        // 少一行:那份清单再也不会被读。多一行:多出来的那份没有配套的
        // references/ 文件,派发时会落空。
        expect(rows().map((r) => r.name).sort(), "规则表的行数或内容变了").toEqual([
            "api-contract.md", "correctness.md", "data-migration.md", "engineering.md",
            "maintainability.md", "performance.md", "security.md", "testing.md",
        ]);
    });

    test("★ 三份永远加载的，两端都是 always", () => {
        // 这三份是"共享底线"。任一端被改成条件加载,写的时候和审的时候
        // 就不再是同一套标准了 —— 而散文明写它们是一份表、两端共读。
        for (const n of ["testing.md", "maintainability.md", "engineering.md"]) {
            const r = row(n);
            expect(r.write, `${n} 的写时条件不再是 always`).toBe("always");
            expect(r.review, `${n} 的审时条件不再是 always`).toBe("always");
        }
    });

    test("★ 五份按范围的，两端条件语义对得上", () => {
        // 逐行按**行**查,不整段搜 —— 整段搜放得过"把某一行的条件挪到另一行"。
        const expected: Record<string, {write: RegExp; review: RegExp}> = {
            "correctness.md": {write: /backend code or an API/, review: /SCOPE_BACKEND=true OR SCOPE_API=true/},
            "security.md": {write: /auth, frontend, or a backend change expected to exceed 100 lines/,
                review: /SCOPE_AUTH=true OR SCOPE_FRONTEND=true OR \(SCOPE_BACKEND=true AND diffLines > 100\)/},
            "performance.md": {write: /backend or frontend/, review: /SCOPE_BACKEND=true OR SCOPE_FRONTEND=true/},
            "data-migration.md": {write: /the database/, review: /SCOPE_MIGRATIONS=true/},
            "api-contract.md": {write: /an API \/ public interface/, review: /SCOPE_API=true/},
        };
        for (const [n, e] of Object.entries(expected)) {
            const r = row(n);
            expect(r.write, `${n} 的写时条件变了: ${r.write}`).toMatch(e.write);
            expect(r.review, `${n} 的审时条件变了: ${r.review}`).toMatch(e.review);
        }
    });

    test("★ security 覆盖前端安全改动，不把 XSS 漏在选择门外", () => {
        const r = row("security.md");
        expect(r.write, "写码前的 security 规则漏了 frontend").toContain("frontend");
        expect(r.review, "评审派发的 security 规则漏了 SCOPE_FRONTEND=true")
            .toContain("SCOPE_FRONTEND=true");
    });

    test("★ 生成器源头也覆盖 frontend，不让旧条件在下次构建时复辟", () => {
        const rendered = genChecklistSelection();
        const security = rendered.split("\n").find((line) => line.includes("references/security.md"));
        expect(security, "生成器渲染结果里没有 security 行").toBeDefined();
        expect(security!, "生成器的写时条件漏了 frontend").toContain("frontend");
        expect(security!, "生成器的审时条件漏了 SCOPE_FRONTEND=true")
            .toContain("SCOPE_FRONTEND=true");
    });

    test("这张表明写是确定性的、单一来源、两端共读", () => {
        // 松成"参考"的话,两端会各自解释,而那正是这张表要消灭的东西。
        expect(section(), "「确定性/单一来源/两端共读」这句没了")
            .toMatch(/deterministic, not guesswork — one rule\s*table, rendered from a single source, read at both enforcement points/);
    });
});

describe("★ 保险清单永不被自适应门关掉", () => {
    test("自适应门本身还在，且数字没被改软", () => {
        // 门本身是合理的:常年 0 发现的清单不值得每次都派。要紧的是它的例外。
        const s = section();
        expect(s, "自适应门那条没了")
            .toMatch(/a checklist with 0 findings in 10\+ dispatches across the project's whole review\s*history is skipped/);
    });

    test("★ security 与 data-migration 明确豁免", () => {
        // 这条一破,安全清单在沉默 10 次之后被自动停掉 —— 而它本来就该常年沉默、
        // 出事那次才响。之后每次评审都不再看安全,且没有任何提示。
        expect(section(), "保险清单的豁免没了")
            .toMatch(/EXCEPTION: security and data-migration are insurance — never gated/);
    });

    test("★ 三份永远加载的本来就不进这道门", () => {
        // 不写清的话,有人会把 always 那三份也纳入统计,于是它们也可能被门掉。
        expect(section(), "没说清 always 那三份不受门管")
            .toMatch(/Adaptive gate \(conditional checklists only — the always-on three never gate\)/);
    });
});

describe("失效方向一律倒向「多读」", () => {
    test("★ 算不出 diff 基线 → 八份全加载", () => {
        // 与 /implement 第 2.2 步同一个道理:算不出来不等于没有。
        // 倒向"少读"的话,一次基线解析失败就让整轮评审不看安全。
        expect(section(), "基线算不出时不再全加载")
            .toMatch(/Diff base unresolvable → LOAD all 8 defensively/);
    });

    test("★ 写的时候永不跳过已在范围内的清单", () => {
        // 写的时候跳过,等于代码从一开始就没按那份标准建 —— 审的时候才发现,
        // 已经是返工。
        const s = section();
        expect(s, "写时跳过的禁令没了")
            .toMatch(/\*\*Write-time never skips a scoped-in checklist\.\*\*/);
        expect(s, "范围不明时的兜底不再是全读")
            .toMatch(/Undetermined scope, no file\s*list, or selection impossible → read ALL 8/);
        expect(s, "没写清为什么宁可多读")
            .toMatch(/safer to over-read than miss a\s*security\/migration rule — and say so/);
    });

    test("小 diff 跳过子代理那条只在审的时候成立", () => {
        // 这条经济性优化若漏到写的时候,小改动就不按标准建了。
        const s = section();
        expect(s, "「只在审时」这个限定没了")
            .toMatch(/\*\*Review-time dispatch economics — review only, NEVER applied at write time:\*\*/);
        expect(s, "小 diff 的阈值变了").toMatch(/Small diff \(< 50 changed lines\)/);
        expect(s, "强制标志不再只在审侧").toMatch(/they exist on the review side only/);
    });
});

describe("哪些不算这八份 —— 混进去会让派发落空", () => {
    test("★ gap-sweep 不在表里，且只在审时跑", () => {
        // 把它算进领域清单的话,/implement 会去"照它建",而它里面没有可建的东西。
        const s = section();
        expect(s, "gap-sweep 的排除说明没了")
            .toMatch(/`references\/gap-sweep\.md` is NOT one of them and is NOT in that table/);
        expect(s, "没说清它是审后才跑、且要拿到前面的发现")
            .toMatch(/dispatches it after the domain checklists have run, and hands\s*it their findings/);
        expect(s, "没说清 /implement 不读它").toMatch(/\/implement never reads it/);
    });

    test("★ review/checklist.md 也不在表里", () => {
        // 它是评审自己直接读、自己应用的,不派发。混进表里会被当成子代理派出去。
        const s = section();
        expect(s, "review/checklist.md 的排除说明没了")
            .toMatch(/`skills\/review\/checklist\.md` is also NOT one of them/);
        expect(s, "没说清它是被直接读、从不派发")
            .toMatch(/is never dispatched, and is not part of the\s*standalone selection/);
    });

    test("八份的定位写清了：两端共享的底线", () => {
        expect(section(), "没写清这八份是两端共享的底线")
            .toMatch(/They are the shared floor: \/implement builds to them,\s*\/review audits against them/);
    });
});

describe("★ 真正驱动派发的那一份（本文件此前完全没盖到）", () => {
    /**
     * 上面守的是 `/implement` 读的那份。决定"这次派不派"的是另一条链：
     *
     *   bin/parax-checklist-stats.ts:29      NEVER_GATE = new Set(["security","data-migration"])
     *   scripts/resolvers/gen-review-parallel-checklists.ts:188-189
     *                                        渲染成 /review 与 /ship 读的那段
     *
     * 第二个审查员实测过:删掉那两行,本文件原来的 16 条判据**全绿** —— 因为它们
     * 读的是另一份。`test/checklist-stats.test.ts` 盖了二进制那半,
     * `test/clearance-wiring.test.ts` 盖了 /review 那份的渲染结果;
     * 这里补的是**生成器源头**,免得改了源头而两处产物各自的判据都没覆盖到。
     */
    const gen = (): string =>
        readFileSync(join(REPO, "scripts/resolvers/gen-review-parallel-checklists.ts"), "utf8");

    test("生成器里保险清单的豁免还在", () => {
        const g = gen();
        expect(g, "NEVER_GATE 那条派发规则没了")
            .toMatch(/Tagged \\`\[NEVER_GATE\]\\` → always dispatch regardless of hit rate/);
        expect(g, "没点名 security 与 data-migration 是保险清单")
            .toMatch(/Security and\s*data-migration are insurance checklists — they run even when silent/);
    });

    test("自适应门那条也在，且阈值没被改软", () => {
        expect(gen(), "GATE_CANDIDATE 那条没了或阈值变了")
            .toMatch(/Tagged \\`\[GATE_CANDIDATE\]\\` \(0 findings in 10\+ dispatches\) → skip it/);
    });

    test("★ 二进制里的名单与散文点名的一致", () => {
        // 两处各写一份的话,某天散文改了名单而二进制没改,派发照旧而文档骗人。
        const bin = readFileSync(join(REPO, "bin/parax-checklist-stats.ts"), "utf8");
        expect(bin, "二进制里的 NEVER_GATE 名单变了")
            .toMatch(/const NEVER_GATE = new Set\(\["security", "data-migration"\]\)/);
    });
});


describe("评审父会话与执行代理逐份读取派发规则", () => {
    test("Claude 与 Codex 产物都要求父会话和执行代理读取同一准确路径", () => {
        const instruction =
            "Before any checklist dispatch, the parent review session MUST read every LOADed checklist at its exact path in full";
        const gapInstruction =
            "When the gap sweep activates, the parent review session MUST read its exact checklist path in full itself before dispatch";
        const dispatchInstruction =
            "pass that exact path in the matching dispatch prompt";
        for (const body of Object.values(reviewProducts())) {
            expect(body).toContain(instruction);
            expect(body).toContain(gapInstruction);
            expect(body).toContain(dispatchInstruction);
            expect(body).toContain(
                "must independently read the same exact path in full before reviewing",
            );
            expect(body.indexOf(instruction)).toBeLessThan(body.indexOf("Each subagent's prompt:"));
            expect(body.indexOf(gapInstruction)).toBeLessThan(
                body.indexOf("CHECKLIST PATH: {exact absolute gap-sweep path read by parent}"),
            );
        }
    });

    test("Claude 产物要求父会话与子代理各自准确调用 Read", () => {
        const {claude} = reviewProducts();
        expect(claude).toContain(
            "the parent MUST call the `Read` tool on each exact checklist path",
        );
        expect(claude).toContain(
            "A Bash/shell read, subagent read, file listing, or existence check does not satisfy this step",
        );
        expect(claude).toContain(
            "the subagent MUST call the `Read` tool on that exact path itself, with no offset or limit",
        );
        expect(claude).toContain(
            "the parent MUST call the `Read` tool on the exact gap-sweep path",
        );
    });

    test("Codex 产物要求父会话和 spawned agent 各自读取准确路径", () => {
        const {codex} = reviewProducts();
        expect(codex).toContain(
            "the parent must perform each read itself before `spawn_agent`",
        );
        expect(codex).toContain(
            "the spawned agent must read that exact path itself in full",
        );
    });
});

describe("评审派发覆盖未提交实现", () => {
    const dispatch = genReviewParallelChecklists("review");

    test("worktree-only 使用正常的规模和派发规则", () => {
        const from = dispatch.indexOf("`baseState: worktree-only`");
        expect(from).toBeGreaterThan(-1);
        expect(dispatch.slice(from)).toMatch(/normal `diffLines` threshold/);
        expect(dispatch.slice(from)).toMatch(/uncommitted implementation changes are not a skip condition/);
    });

    test("清单与补漏代理都读取 untracked 文件", () => {
        expect(dispatch).toContain("git ls-files --others --exclude-standard");
        expect(dispatch.match(/Read every file listed by/g)?.length).toBe(2);
        expect(dispatch).toMatch(/untracked implementation is not omitted/);
    });


    test("effective diff 读取失败不能被报告为 clean", () => {
        expect(dispatch).toMatch(/merge-base or effective diff read failed/);
        expect(dispatch.match(/Review state: \{baseState\}/g)?.length).toBe(2);
        expect(dispatch.match(/REVIEW_DIFF_UNRESOLVABLE/g)?.length).toBeGreaterThanOrEqual(2);
        expect(dispatch).toMatch(/cannot be read in full[\s\S]*review-integrity/);
        expect(dispatch).not.toContain("(all commits on this branch)");
    });
});
