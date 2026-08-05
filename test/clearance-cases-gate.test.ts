/**
 * @fileoverview 放行判定必须看 `cases` —— 场景没建、或建了没测试守，都不许放行。
 *
 * ## 这个字段此前没有消费方
 *
 * `1310af3` 给评审账本加了 `cases`：计划里每个场景一条，记 `implemented`（建没建）
 * 与 `asserted`（有没有测试在它的 Then 被破坏时变红）。写入端有两处
 * （`skills/review/SKILL.md.tmpl:412` 的 Step 4、`skills/ship/sections/pre-merge-review.md.tmpl:52`），
 * **读取端一个都没有**。
 *
 * 后果不是"少了个统计"。放行判定原先只看三样：`status: "clean"`、7 天内、
 * `commit` 与 HEAD 一致。而 `status` 报的是**已经写出来的代码有没有问题** ——
 * 计划里要求的某个场景压根没人写，它产不出任何 finding，那份评审照样是 clean，
 * 于是一个没建完的分支被判 CLEARED 直接进 /ship。
 *
 * `asserted: false` 那一档同理：场景建了，但没有任何测试在它坏掉时变红。
 * 今天能用，下一个提交起就没人守。
 *
 * ## 判据落在哪
 *
 * 判定文字由 `scripts/resolvers/gen-review-dashboard.ts` 生成，渲染进
 * `{{REVIEW_DASHBOARD}}` 的每个消费方。所以这里从**resolver 的真实输出**取，
 * 再确认它逐字出现在每个消费方的产物里 —— 只查 resolver 而不查产物，
 * 中间被包一层或渲染丢失都发现不了。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {RESOLVERS} from "../scripts/resolvers/index.ts";
import {genReviewDashboard} from "../scripts/resolvers/gen-review-dashboard.ts";

const ROOT = join(import.meta.dir, "..");

/** 判定段的真实输出。 */
const dashboard = (): string => genReviewDashboard("ship");

/**
 * 用了 `{{REVIEW_DASHBOARD}}` 的模板文件 —— 从磁盘推，不写死名单。
 *
 * **必须连 `sections/` 一起扫。** 三个消费方里有两个（plan-review、plan-eng-review）
 * 的占位符写在分段模板里，只看 `SKILL.md.tmpl` 会一个都找不到（踩过）。
 * 返回的是渲染产物的路径：分段模板渲染成 `sections/*.md`，不是并进 SKILL.md。
 */
function consumers(): Array<{skill: string; artifact: string}> {
    const out: Array<{skill: string; artifact: string}> = [];
    for (const rel of new Bun.Glob("skills/**/*.md.tmpl").scanSync({cwd: ROOT})) {
        if (!readFileSync(join(ROOT, rel), "utf8").includes("{{REVIEW_DASHBOARD}}")) { continue; }
        out.push({skill: rel.split("/")[1]!, artifact: rel.replace(/\.tmpl$/, "")});
    }
    return out.sort((a, b) => a.artifact.localeCompare(b.artifact));
}

/** `## Review Status` 到判定段末尾。取不到就抛。 */
function verdictBlock(): string {
    const t = dashboard();
    const at = t.indexOf("**Verdict (two states)");
    if (at < 0) { throw new Error("判定段的开头那句变了 —— 这份测试要重写"); }
    const end = t.indexOf("**Staleness detection:**", at);
    const body = end < 0 ? t.slice(at) : t.slice(at, end);
    if (body.trim().length < 600) { throw new Error(`判定段太短(${body.length}),八成截错了`); }
    return body;
}

describe("★ 放行判定必须把 cases 算进去", () => {
    test("★ CLEARED 的条件里写着 cases 每条都要 implemented 且 asserted", () => {
        // 少了这一条,一个"计划里的场景压根没建"的分支会被判成可以发布 ——
        // 因为 status:"clean" 报的是已写出的代码有没有问题,没写的东西产不出 finding。
        expect(verdictBlock(), "CLEARED 的条件里没有 cases 这一关")
            .toMatch(/AND — when that record carries a `cases` array — every entry in it has both\s+`implemented: true` and `asserted: true`/);
    });

    test("★ 没建的场景要被点名，并说清为什么 clean 盖不住它", () => {
        const v = verdictBlock();
        expect(v, "没写「implemented: false 就不放行」")
            .toMatch(/some `cases` entry has `implemented: false`[\s\S]{0,120}never built/);
        expect(v, "没要求把没建的场景按 id 点名 —— 只说「有问题」的话人不知道去看哪个")
            .toMatch(/implemented: false`\*\*[\s\S]{0,200}Name each one by its `id`/);
        // 这句是这条规则的**理由**。没有它,后来的人会觉得"既然 status 是 clean 就够了"。
        expect(v, "没说清 status:clean 为什么盖不住这一档")
            .toMatch(/that\s+field reports whether the code that EXISTS has findings, so a scenario nobody wrote\s+produces no finding at all/);
    });

    test("★ 建了但没测试守的场景也不许放行", () => {
        const v = verdictBlock();
        expect(v, "没写「asserted: false 就不放行」")
            .toMatch(/some `cases` entry has `asserted: false`[\s\S]{0,140}no test\s+fails when its Then is broken/);
        expect(v, "没说清放它过去的后果")
            .toMatch(/the\s+behaviour is unguarded from the next commit onward/);
    });

    test("★ 分清「没有 cases 字段」与「cases 是空数组」", () => {
        // 这两者混为一谈会走向两个反面:都放行 → 空数组这种"该走没走验收"的溜过去;
        // 都拦 → 本来就没有用例文件的计划永远发不出去。
        const v = verdictBlock();
        expect(v, "没说清「没有 cases 字段」不该被这条拦住")
            .toMatch(/A record with \*\*no\*\* `cases` field is not blocked by this rule/);
        expect(v, "没说清空数组要拦")
            .toMatch(/treat `"cases": \[\]` on a record whose plan HAS a\s+case file as NOT CLEARED/);
        expect(v, "没给出空数组该拦的理由")
            .toMatch(/the acceptance walk did not happen/);
    });

    test("★ 判定段里这一关在 CLEARED 那一条上，不是只写在 NOT CLEARED 里", () => {
        // 只写在 NOT CLEARED 清单里的话,读的人按 CLEARED 那条的三个条件判完就放行了 ——
        // 两边都写才闭合。这里比的是位置,不是两次独立的存在性。
        const v = verdictBlock();
        const cleared = v.indexOf("- **CLEARED**");
        const notCleared = v.indexOf("- **NOT CLEARED**");
        const casesInCleared = v.indexOf("`cases` array");
        expect(cleared, "CLEARED 那条没了").toBeGreaterThanOrEqual(0);
        expect(notCleared, "NOT CLEARED 那条没了").toBeGreaterThan(cleared);
        expect(casesInCleared, "cases 这一关不在 CLEARED 那一条里").toBeGreaterThan(cleared);
        expect(casesInCleared, "cases 这一关掉到 NOT CLEARED 后面去了").toBeLessThan(notCleared);
    });
});

describe("★ 这段判定真的渲染进了每个消费方", () => {
    test("消费方不是空的", () => {
        expect(consumers().length, "没有技能用 {{REVIEW_DASHBOARD}} —— 占位符改名了?")
            .toBeGreaterThanOrEqual(3);
    });

    test("★ 每个消费方的产物里逐字含着这段判定", () => {
        // 只查 resolver 不查产物的话,中间被包一层、或渲染时丢了,都发现不了。
        const out = dashboard();
        for (const c of consumers()) {
            const t = readFileSync(join(ROOT, c.artifact), "utf8");
            expect(t.includes(out), `${c.artifact} 里那段判定与 resolver 吐的对不上`).toBe(true);
        }
    });

    test("★ 构建走的是这个函数，中间没被包一层", () => {
        // 测试直接调 genReviewDashboard(),而构建走注册表。
        // 注册表若包一层(比如把 cases 那一关删掉再输出),这里对着"好函数"检查会一片绿。
        const viaRegistry = RESOLVERS["REVIEW_DASHBOARD"]!({
            skillName: "ship", tier: 2, pluginRootVar: "${CLAUDE_PLUGIN_ROOT}",
            binDir: "${CLAUDE_PLUGIN_ROOT}/bin/", model: "claude", hostName: "claude",
        });
        expect(viaRegistry, "注册表吐出来的和函数本身不一样 —— 中间被包了一层")
            .toBe(dashboard());
    });
});

describe("★ 写入端与读取端说的是同一件事", () => {
    /** `/review` Step 4 对 `cases` 的定义。 */
    const reviewTmpl = (): string =>
        readFileSync(join(ROOT, "skills/review/SKILL.md.tmpl"), "utf8");

    test("★ 写入端定义的字段名，与判定里用的一致", () => {
        // 两边字段名一旦漂开(比如写入端改叫 `covered`),判定永远取到 undefined,
        // 而 undefined 不等于 false —— 闸会静默放行,两边测试都不红。
        const t = reviewTmpl();
        expect(t, "写入端不再定义 implemented 了").toMatch(/`implemented`/);
        expect(t, "写入端不再定义 asserted 了").toMatch(/`asserted`/);
        expect(verdictBlock(), "判定用的字段名与写入端对不上")
            .toMatch(/`implemented: false`/);
        expect(verdictBlock(), "判定用的字段名与写入端对不上")
            .toMatch(/`asserted: false`/);
    });

    test("★ 写入端仍然禁止发空数组 —— 判定那一条靠它成立", () => {
        // 判定说"空数组当没走验收"。若写入端改成允许发空数组表示"没有用例文件",
        // 那条就会把正常情况全拦死。两边必须同时改,所以这里钉住写入端的说法。
        expect(reviewTmpl(), "写入端不再禁止空数组了 —— 判定里那条要跟着重想")
            .toMatch(/[Nn]ever emit `\[\]`|never emit an empty/);
    });
});

/*
 * 与上游 gstack 比对（2026-08-05）查出：parax 的放行判定比 gstack 多三条机制，
 * 其中两条此前**一条守卫都没有**（`cases` 那条已被上面几组钉住）。
 *
 * 这两条恰恰是最容易在下一次「向上游看齐」时被当成多余删掉的 ——
 * gstack `review.ts:21` 的看板里根本没有它们，因为它没有对应业务。
 */
describe("★ 比 gstack 多出来的两条，不许被「对齐上游」删掉", () => {
    const dash = genReviewDashboard("review");
    const flat = dash.replace(/\s+/g, " ");

    test("★ 带 plan 字段的记录按当前计划 basename 分域", () => {
        // 本仓一个分支可挂多份计划。不按 basename 过滤，另一份计划的 clean 评审
        // 就会把这一份判成已放行 —— 跨计划误配，且没有任何报错。
        expect(flat, "没写按当前计划 basename 过滤")
            .toContain("keep only records whose `plan` matches the current plan's basename");
    });

    test("★ 不带 plan 字段的记录保持全分支取，不跟着一起过滤", () => {
        // adversarial-review / outside-voice 记录里本来就没有 plan 字段。
        // 拿同一套过滤去套，这两行的数据会被静默丢光 —— 表上显示「没跑过」，
        // 而它们其实跑过。
        expect(flat, "没区分两类记录的取数范围")
            .toContain("these carry NO `plan` field; they are branch-scoped by nature");
    });

    test("★ 独立评审不授予计划级准入", () => {
        // plan:"none" 的记录只是审计痕迹。少了这条，一次独立评审就能把
        // 一个从没做过计划级评审的分支放行进 /ship。
        expect(flat, "没写独立评审不授予准入")
            .toContain("Standalone reviews grant no plan-scoped clearance");
        expect(flat, "没写全是独立评审时该渲染什么")
            .toContain("NOT CLEARED — no plan-scoped review on this branch");
    });
});
