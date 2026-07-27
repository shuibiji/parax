/**
 * @fileoverview 台账写入契约。
 *
 * 扫的是**最终产物**（skills 下渲染完的 .md），不是模板：一部分写入点由 resolver
 * 注入（对抗评审、外部意见），只扫 .tmpl 会整类漏掉，还会让"独立模式那份记录"
 * 从来不被检查。字段要求按真实消费者定：仪表盘 gen-review-dashboard 规定
 * 分支级记录不带 plan、没有 via 就是独立运行；去重 gen-review-cross-dedup 规定
 * findings 每项要有 action/fingerprint/file/confidence。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

interface WriteSite {
    file: string;
    line: number;
    type: string;
    keys: Set<string>;
    payload: string;
}

function writeSites(): WriteSite[] {
    const sites: WriteSite[] = [];
    for (const rel of [...new Bun.Glob("skills/**/*.md").scanSync({cwd: ROOT})].sort()) {
        readFileSync(join(ROOT, rel), "utf8").split("\n").forEach((line, index) => {
            if (!line.includes("parax-review-log.ts write")) { return; }
            const payload = line.match(/echo\s+'(\{.*?\})'/)?.[1];
            if (!payload) { return; }
            const type = payload.match(/"type"\s*:\s*"([^"]+)"/)?.[1];
            if (!type) { return; }
            const keys = new Set([...payload.matchAll(/"([A-Za-z_][A-Za-z0-9_]*)"\s*:/g)].map((m) => m[1]!));
            sites.push({file: rel, line: index + 1, type, keys, payload});
        });
    }
    return sites;
}

const sites = writeSites();
const forType = (type: string): WriteSite[] => sites.filter((s) => s.type === type);

function expectFields(site: WriteSite, required: string[]): void {
    for (const field of required) {
        expect(site.keys.has(field), `${site.file}:${site.line} 缺字段 ${field}`).toBe(true);
    }
}

describe("台账写入点", () => {
    test("扫描器覆盖全部类型，含 resolver 注入的分支级记录", () => {
        expect(sites.length).toBeGreaterThanOrEqual(14);
        expect(new Set(sites.map((s) => s.type))).toEqual(new Set([
            "plan-review",
            "plan-eng-review",
            "autoplan-voices",
            "outside-voice",
            "adversarial-review",
            "codex-review",
            "review",
            "ship",
        ]));
    });

    test("每条记录都有 type、ts、status、commit", () => {
        for (const site of sites) { expectFields(site, ["type", "ts", "status", "commit"]); }
    });

    test("计划评审记录按 plan 归属，且独立/编排两种来源都存在", () => {
        for (const type of ["plan-review", "plan-eng-review"]) {
            const matching = forType(type);
            expect(matching.length).toBeGreaterThanOrEqual(2);
            for (const site of matching) { expectFields(site, ["plan", "issues_found", "unresolved"]); }
            // via 是可选的：仪表盘把"没有 via"读作独立运行。两种都必须真实存在，
            // 否则要么独立那份没被写、要么编排来源没被标注。
            expect(matching.some((s) => s.payload.includes('"via":"autoplan"')), `${type} 缺 autoplan 来源`).toBe(true);
            expect(matching.some((s) => !s.keys.has("via")), `${type} 缺独立运行那份`).toBe(true);
        }
    });

    test("分支级记录不带 plan 字段（仪表盘按此决定不做计划过滤）", () => {
        for (const type of ["adversarial-review", "outside-voice"]) {
            const matching = forType(type);
            expect(matching.length).toBeGreaterThan(0);
            for (const site of matching) {
                expectFields(site, ["source"]);
                expect(site.keys.has("plan"), `${site.file}:${site.line} 分支级记录不该带 plan`).toBe(false);
            }
        }
    });

    test("autoplan 双声记录带 phase/source/共识计数", () => {
        const matching = forType("autoplan-voices");
        expect(matching.length).toBe(2);
        for (const site of matching) {
            expectFields(site, ["source", "phase", "via", "consensus_confirmed", "consensus_disagree"]);
        }
    });

    test("review 记录字段齐全；ship 内那份明写 via", () => {
        const reviews = forType("review");
        expect(reviews.length).toBe(2);
        for (const site of reviews) {
            expectFields(site, ["plan", "issues_found", "critical", "informational", "quality_score", "findings", "checklists"]);
        }
        const shipReview = reviews.find((s) => s.file.includes("ship/sections/"));
        expect(shipReview).toBeDefined();
        expect(shipReview!.payload).toContain('"via":"ship"');
    });

    test("ship 记录保留覆盖、计划完成和验证结果", () => {
        const matching = forType("ship");
        expect(matching.length).toBe(1);
        expectFields(matching[0]!, [
            "plan", "version", "coverage_pct", "plan_items_total", "plan_items_done", "verification_result",
        ]);
    });

    test("接受风险这条闸门：写方两处都要给，读方要认，且不许拿它把红写成绿", () => {
        // 这是**闸门**不是记账。implement 读最近一条 plan-eng-review：
        // clean 放行；issues_found 只有带 risk_accepted 才放行，否则 BLOCK
        // （skills/implement/SKILL.md:705-713 原话 "the one sanctioned path
        // past a non-clean eng-review"）。
        //
        // 写方有两个，机制不同，所以要分别盯：
        //   - plan-eng-review/sections/… 由 {{PARAX_REVIEW_LOG}} 注入，自动带上
        //   - autoplan/SKILL.md 是手写 echo，绕开 resolver —— 它曾经就漏了这一段，
        //     后果是走 /autoplan 批准（选项 B 弃权）后 /implement 直接拒绝开工，
        //     而走 /plan-eng-review 单独跑则一切正常：同一业务两条路两种结果。
        const writers = forType("plan-eng-review").map((s) => s.file);
        expect(writers.length, "没有任何地方写 plan-eng-review 记录，闸门无源").toBeGreaterThanOrEqual(2);
        for (const rel of new Set(writers)) {
            const text = readFileSync(join(ROOT, rel), "utf8");
            expect(text, `${rel} 写 plan-eng-review 记录却没说明 risk_accepted 怎么写`)
                .toContain("risk_accepted");
            // implement 那边点名要读的三个子字段
            for (const sub of ["by", "reason", "mitigations"]) {
                expect(text, `${rel} 的 risk_accepted 没说明 ${sub}`).toContain(sub);
            }
            // 接受风险时 status 必须仍是 issues_found —— 拿它把红写成绿正是要禁的
            expect(text, `${rel} 没写明接受风险时 status 仍为 issues_found`)
                .toMatch(/status\D{0,80}issues_found|issues_found\D{0,80}status/);
        }

        // 读方：唯一消费者必须真的认这个块，否则写方那半就成了死代码
        expect(readFileSync(join(ROOT, "skills/implement/SKILL.md"), "utf8"),
            "implement 不再读 risk_accepted，两个写入点就白写了")
            .toContain("risk_accepted");

        // 契约的权威定义在 resolver 里；手写块与它必须同源，否则改一处漏一处
        expect(readFileSync(join(ROOT, "scripts/resolvers/gen-parax-review-log.ts"), "utf8"),
            "resolver 契约里没有 risk_accepted，注入那半失效")
            .toContain("risk_accepted");
    });

    test("写 findings 的技能同时给出去重要用的四个条目字段", () => {
        // 去重靠 action / fingerprint / file / confidence；写 findings 的产物里必须讲清楚怎么写，
        // 否则下一轮抑制拿不到判据。
        for (const rel of ["skills/review/SKILL.md", "skills/ship/sections/pre-merge-review.md"]) {
            const text = readFileSync(join(ROOT, rel), "utf8");
            for (const field of ["action", "fingerprint", "file", "confidence"]) {
                expect(text, `${rel} 没有说明 findings 的 ${field}`).toContain(`\`${field}\``);
            }
        }
    });
});
