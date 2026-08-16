/**
 * @fileoverview skill 产物结构校验:命令在场、契约命令仍被调用、占位符有提供方、
 * 文档引用不指向幽灵文件、frontmatter 版本位置正确。读的是构建产物 SKILL.md。
 */
import {describe, test, expect} from "bun:test";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {ALL_HOST_CONFIGS} from "../hosts/index.ts";
import {
    readRepo,
    deadCommands,
    missingRequiredCalls,
    SKILL_REQUIRED_CALLS,
    topLevelVersionOffenders,
    docFileRefOffenders,
    basePlaceholderGaps,
} from "./helpers/skill-invariants";

const ROOT = join(import.meta.dir, "..");
const facts = readRepo(ROOT);

function allGeneratedSkillContents(): string[] {
    const contents = facts.skillEntries.map((entry) => entry.content);
    for (const host of ALL_HOST_CONFIGS) {
        if (host.name === "claude") {
            continue;
        }
        const skillsDir = join(ROOT, host.hostSubdir, "skills");
        if (!existsSync(skillsDir)) {
            continue;
        }
        for (const entry of readdirSync(skillsDir, {withFileTypes: true})) {
            const path = join(skillsDir, entry.name, "SKILL.md");
            if (entry.isDirectory() && existsSync(path)) {
                contents.push(readFileSync(path, "utf8"));
            }
        }
    }
    return contents;
}

describe("skill 产物结构校验", () => {
    test("无死命令:每个 bin/*.ts 都被某个宿主的 skill 以 bin/<名> 真实调用", () => {
        const dead = deadCommands(facts.binNames, allGeneratedSkillContents());
        expect(dead).toEqual([]);
    });

    test("流程符合性:主链 skill 仍真实调用其契约命令", () => {
        const getContent = (skill: string): string =>
            facts.skillEntries.find((e) => e.skill === skill)?.content ?? "";
        const gaps = missingRequiredCalls(SKILL_REQUIRED_CALLS, getContent);
        expect(gaps).toEqual([]);
    });

    test("基线占位符:用了 <base> 的 skill 必带 parax-base-branch 探测调用", () => {
        expect(basePlaceholderGaps(facts.skillEntries)).toEqual([]);
    });

    test("文档引用:提到的 bin/lib/scripts/*.ts 必须真实存在", () => {
        const gaps = docFileRefOffenders(facts.skillEntries, (p) => existsSync(join(ROOT, p)));
        expect(gaps).toEqual([]);
    });

    test("frontmatter 卫生:无顶层 version 键(应在 metadata 下)", () => {
        expect(topLevelVersionOffenders(facts.skillEntries)).toEqual([]);
    });
});
