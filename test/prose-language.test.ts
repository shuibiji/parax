/**
 * @fileoverview 散文用英文写；中文只能作为被引用的数据出现。
 *
 * SKILL.md 是产品本身——技能触发时整份进模型的运行时上下文。中文触发词必须留
 * (用户说"代码评审"技能才响)、讲中文输入怎么处理时也得举中文的例；但解释性的
 * 中文叙述不该在里面,那是写给开发者的话,该待在 .ts 注释里。
 *
 * 判据是**一行的中文字数**,不是"在不在引号里"——反引号模板字符串会把整段叙述
 * 也算成"引号内"。现存的数据类中文最长 8 字(`- 冻结目录 / 只允许改`),最短的
 * 叙述 15 字,阈值取 12,两边都有余量。
 *
 * 产散文的脚本(resolvers + 构建器)连注释都不该有中文:它的模板字符串和注释挨在
 * 一起,混着写就会像本轮这样——在 .ts 里写下的"注释"其实是会渲染进产物的散文。
 * 存量 749 行用棘轮锁住:只能减不能增,清理时不必改测试,新增才会红。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
/** 不带 /g：`.test()` 在全局正则上是有状态的,连续调用会给出错的答案。 */
const HAN = /[一-鿿㐀-䶿]/;

/** 一行里的中文字数。 */
function hanCount(line: string): number {
    return (line.match(/[一-鿿㐀-䶿]/g) ?? []).length;
}

/** 超过这个字数就不是"被引用的词",是在写话。 */
const DATA_MAX = 12;

function scan(rel: string): {line: number; text: string; n: number}[] {
    return readFileSync(join(ROOT, rel), "utf8")
        .split("\n")
        .map((text, i) => ({line: i + 1, text, n: hanCount(text)}))
        .filter((r) => r.n > DATA_MAX);
}

function glob(pattern: string): string[] {
    return [...new Bun.Glob(pattern).scanSync({cwd: ROOT})].sort();
}

const PROSE = [...glob("skills/*/SKILL.md"), ...glob("skills/*/SKILL.md.tmpl"),
    ...glob("skills/*/sections/*.md"), ...glob("skills/*/sections/*.md.tmpl")];

const PROSE_GENERATORS = [...glob("scripts/resolvers/**/*.ts"), "scripts/gen-skill-docs.ts"];

describe("散文里的中文只能是被引用的数据", () => {
    test("扫到了散文文件", () => {
        expect(PROSE.length).toBeGreaterThan(30);
    });

    for (const rel of PROSE) {
        test(`${rel} 没有中文叙述`, () => {
            const bad = scan(rel);
            expect(
                bad.map((b) => `  :${b.line} (${b.n} 字) ${b.text.trim().slice(0, 60)}`).join("\n"),
                `${rel} 里有中文叙述——散文用英文写,中文只留触发词和要匹配的词`,
            ).toBe("");
        });
    }
});

describe("产散文的脚本:渲染进产物的中文同样不许是叙述", () => {
    /** 注释行不算在这条里——它由下面的棘轮管。 */
    const isComment = (s: string): boolean => /^\s*(\/\/|\*|\/\*)/.test(s);

    for (const rel of PROSE_GENERATORS) {
        test(`${rel} 的非注释行没有中文叙述`, () => {
            const bad = scan(rel).filter((b) => !isComment(b.text));
            expect(
                bad.map((b) => `  :${b.line} (${b.n} 字) ${b.text.trim().slice(0, 60)}`).join("\n"),
                `${rel} 有中文会进产物或终端输出`,
            ).toBe("");
        });
    }
});

describe("产散文的脚本:中文注释只减不增", () => {
    // 棘轮基线。清理一个文件后把它的数字改小(或删掉这一行),数字只许降。
    // 规矩是这类脚本连注释都不该有中文;这里锁住存量,防止一边清一边新增。
    const BASELINE: Record<string, number> = {
        "scripts/gen-skill-docs.ts": 59,
        "scripts/resolvers/gen-anti-shortcut.ts": 18,
        "scripts/resolvers/gen-base-branch-detect.ts": 16,
        "scripts/resolvers/gen-benefits-from.ts": 25,
        "scripts/resolvers/gen-capture-learnings.ts": 11,
        "scripts/resolvers/gen-co-author-trailer.ts": 6,
        "scripts/resolvers/gen-codegraph-probe.ts": 11,
        "scripts/resolvers/gen-confidence-calibration.ts": 14,
        "scripts/resolvers/gen-counter-evidence.ts": 33,
        "scripts/resolvers/gen-exit-plan-mode-gate.ts": 12,
        "scripts/resolvers/gen-outside-voice.ts": 21,
        "scripts/resolvers/gen-parax-review-log.ts": 12,
        "scripts/resolvers/gen-plan-file-review-report.ts": 12,
        "scripts/resolvers/gen-plan-question-format.ts": 16,
        "scripts/resolvers/gen-plan-sections.ts": 12,
        "scripts/resolvers/gen-preamble.ts": 26,
        "scripts/resolvers/gen-prior-learnings.ts": 10,
        "scripts/resolvers/gen-review-adversarial-step.ts": 17,
        "scripts/resolvers/gen-review-completion-audit.ts": 35,
        "scripts/resolvers/gen-review-cross-dedup.ts": 16,
        "scripts/resolvers/gen-review-dashboard.ts": 15,
        "scripts/resolvers/gen-review-parallel-checklists.ts": 26,
        "scripts/resolvers/gen-review-scope-drift.ts": 13,
        "scripts/resolvers/gen-review-suppressions.ts": 14,
        "scripts/resolvers/gen-sections.ts": 16,
        "scripts/resolvers/gen-tasks-section.ts": 17,
        "scripts/resolvers/gen-test-failure-triage.ts": 20,
        "scripts/resolvers/index.ts": 53,
        "scripts/resolvers/preamble/gen-ask-user-format.ts": 21,
        "scripts/resolvers/preamble/gen-completeness.ts": 7,
        "scripts/resolvers/preamble/gen-completion-status.ts": 9,
        "scripts/resolvers/preamble/gen-confusion-protocol.ts": 5,
        "scripts/resolvers/preamble/gen-context-health.ts": 7,
        "scripts/resolvers/preamble/gen-explain-prompt.ts": 9,
        "scripts/resolvers/preamble/gen-first-run-guidance.ts": 14,
        "scripts/resolvers/preamble/gen-model-overlay.ts": 13,
        "scripts/resolvers/preamble/gen-plan-mode.ts": 8,
        "scripts/resolvers/preamble/gen-preamble-bash.ts": 14,
        "scripts/resolvers/preamble/gen-question-tuning.ts": 22,
        "scripts/resolvers/preamble/gen-routing-injection.ts": 13,
        "scripts/resolvers/preamble/gen-search-before-building.ts": 8,
        "scripts/resolvers/preamble/gen-slug-setup.ts": 8,
        "scripts/resolvers/preamble/gen-upgrade-check.ts": 8,
        "scripts/resolvers/preamble/gen-voice-directive.ts": 18,
        "scripts/resolvers/preamble/gen-writing-style.ts": 9,
    };

    /** 数的是**带中文的注释行数**,与 BASELINE 同一把尺。 */
    const commentLines = (rel: string): number =>
        readFileSync(join(ROOT, rel), "utf8")
            .split("\n")
            .filter((l) => /^\s*(\/\/|\*|\/\*)/.test(l) && HAN.test(l)).length;

    for (const rel of PROSE_GENERATORS) {
        test(`${rel} 的中文注释没有变多`, () => {
            const now = commentLines(rel);
            const cap = BASELINE[rel] ?? 0;
            expect(now, `${rel} 的中文注释从 ${cap} 涨到 ${now} —— 这类脚本不该新增中文`).toBeLessThanOrEqual(cap);
        });
    }

    test("基线里没有已经清干净的条目", () => {
        // 清完的文件要从基线删掉,否则它成了永久豁免额度。
        const stale = Object.keys(BASELINE).filter((rel) => commentLines(rel) === 0);
        expect(stale.join(", "), "这些文件已无中文注释,把它们从 BASELINE 里删掉").toBe("");
    });
});
