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

/**
 * 读取 Claude 与 Codex 的全部生成 Skill
 * @returns 生成 Skill 正文
 */
function allGeneratedSkillContents(): string[] {
    const contents = facts.skillEntries.map((entry) => entry.content);
    for (const section of new Bun.Glob("skills/*/sections/*.md").scanSync({cwd: ROOT})) {
        contents.push(readFileSync(join(ROOT, section), "utf8"));
    }
    contents.push(readFileSync(join(ROOT, "lib/qa-execution.ts"), "utf8"));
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
            facts.skillEntries,
            (path) => existsSync(join(ROOT, path)),
        );
        expect(gaps).toEqual([]);
    });

    test("frontmatter has no top-level version key", () => {
        expect(topLevelVersionOffenders(facts.skillEntries)).toEqual([]);
    });
});
