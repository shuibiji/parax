/**
 * @fileoverview 验证生成 Skill 的命令、占位符、引用和 frontmatter 结构
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {codexSkillNames, codexSkillsRoot} from "./helpers/generated-host-products.ts";
import {
    deadCommands,
    docFileRefOffenders,
    readRepo,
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

    test("referenced bin lib and script files exist", () => {
        const gaps = docFileRefOffenders(
            skillDocs,
            (path) => existsSync(join(ROOT, path)),
        );
        expect(gaps).toEqual([]);
    });
});
