/**
 * @fileoverview 验证生成 Skill 的命令、占位符、引用和 frontmatter 结构
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {codexSkillNames, codexSkillsRoot} from "./helpers/generated-host-products.ts";
import {
    basePlaceholderGaps,
    deadCommands,
    docFileRefOffenders,
    missingRequiredCalls,
    readRepo,
    SKILL_REQUIRED_CALLS,
    topLevelVersionOffenders,
} from "./helpers/skill-invariants";

// 真实仓库中的生成产物清单
const ROOT = join(import.meta.dir, "..");
const facts = readRepo(ROOT);
const skillDocs = [...facts.skillEntries];
for (const section of new Bun.Glob("skills/*/sections/*.md").scanSync({cwd: ROOT})) {
    skillDocs.push({skill: section, content: readFileSync(join(ROOT, section), "utf8")});
}

/**
 * 读取 Claude 与 Codex 的全部生成 Skill
 * @returns 生成 Skill 正文
 */
function allGeneratedSkillContents(): string[] {
    const contents = skillDocs.map((entry) => entry.content);
    contents.push(readFileSync(join(ROOT, "lib/services/qa-execution.ts"), "utf8"));
    contents.push(readFileSync(join(ROOT, "package.json"), "utf8"));
    contents.push(readFileSync(join(ROOT, "bin/parax.ts"), "utf8"));
    contents.push(readFileSync(join(ROOT, "lib/orchestrator/monitor-tmux.ts"), "utf8"));
    for (const name of codexSkillNames()) {
        contents.push(readFileSync(join(codexSkillsRoot(), name, "SKILL.md"), "utf8"));
    }
    return contents;
}

describe("generated Skill structure", () => {
    test("every bin command is called by a host Skill or its execution runtime", () => {
        const dead = deadCommands(facts.binNames, allGeneratedSkillContents());
        expect(dead).toEqual([]);
    });

    test("a script sharing a prefix does not count as a command reference", () => {
        expect(deadCommands(["parax", "parax-plan", "parax-plan-restore"], [
            'bun "${PARAX_ROOT}/bin/parax-plan-restore.ts"',
        ])).toEqual(["parax", "parax-plan"]);
    });

    test("a relative import does not count as a command reference", () => {
        expect(deadCommands(["parax-foo"], [
            'import {run} from "./parax-foo.ts"',
        ])).toEqual(["parax-foo"]);
    });

    test("describing the Learn script does not satisfy its invocation contract", () => {
        const gaps = missingRequiredCalls(SKILL_REQUIRED_CALLS, () => "`bin/parax-learning.ts` provides 4 machine subcommands:");
        expect(gaps).toEqual([{skill: "learn", missing: ["parax-learning"]}]);
    });

    test("main workflow Skills retain their required command calls", () => {
        /**
         * 读取指定 Skill 的生成正文
         * @param skill Skill 名称
         * @returns 生成正文
         */
        const getContent = (skill: string): string =>
            facts.skillEntries.find((entry) => entry.skill === skill)?.content ?? "";
        const gaps = missingRequiredCalls(SKILL_REQUIRED_CALLS, getContent);
        expect(gaps).toEqual([]);
    });

    test("Skills using a base placeholder call the base branch detector", () => {
        expect(basePlaceholderGaps(facts.skillEntries)).toEqual([]);
    });

    test("referenced bin lib and script files exist", () => {
        const gaps = docFileRefOffenders(
            skillDocs,
            (path) => existsSync(join(ROOT, path)),
        );
        expect(gaps).toEqual([]);
    });

    test("reports a missing file in a lib subdirectory with its full path", () => {
        const path = "lib/services/plan.ts";
        const gaps = docFileRefOffenders([{skill: "review", content: `Read ${path}`}], () => false);
        expect(gaps).toEqual([{skill: "review", missing: [path]}]);
    });

    test("frontmatter has no top-level version key", () => {
        expect(topLevelVersionOffenders(facts.skillEntries)).toEqual([]);
    });
});
