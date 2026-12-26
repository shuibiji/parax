/**
 * @fileoverview 验证分支差异命令始终显式处理 merge-base 失败
 */
import {describe, expect, test} from "bun:test";
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";

// 参与扫描的生成器与 Skill 目录
const ROOT = join(import.meta.dir, "..");
const GEN_DIR = join(ROOT, "scripts/resolvers");
const SKILLS_DIR = join(ROOT, "skills");

/**
 * 递归读取指定后缀的文件
 * @param directory 起始目录
 * @param extension 文件后缀
 * @returns 仓库相对路径和正文
 */
function filesWith(directory: string, extension: string): {path: string; text: string}[] {
    const output: {path: string; text: string}[] = [];
    for (const entry of readdirSync(directory, {withFileTypes: true, recursive: true})) {
        if (!entry.isFile() || !entry.name.endsWith(extension)) {
            continue;
        }
        const path = join(entry.parentPath ?? directory, entry.name);
        output.push({
            path: path.replace(ROOT + "/", ""),
            text: readFileSync(path, "utf8"),
        });
    }
    return output;
}

/**
 * 找出查询失败后仍会继续使用差异基准的命令
 * @param text 源码或文档正文
 * @returns 不安全的命令替换片段
 */
function unsafeDiffBases(text: string): string[] {
    const unsafe: string[] = [];
    for (const match of text.matchAll(/DIFF_BASE=\$\(git merge-base [^\n)]*\)/g)) {
        const command = match[0];
        const prefix = text.slice(0, match.index);
        const before = prefix.split("\n").at(-1)!;
        const after = text.slice(match.index + command.length);
        if (command.includes('echo ""') || command.includes("git rev-parse HEAD")) {
            continue;
        }
        if (
            /^ \|\| DIFF_BASE=''/.test(after)
            || /^ \|\| \{\n(?:> )?[ \t]+printf '[^'\n]*' "\$\?" >&2\n(?:> )?[ \t]+DIFF_BASE=""\n(?:> )?[ \t]*\}(?:\n|$)/.test(after)
        ) {
            continue;
        }
        if (
            /(?:^|\n)DIFF_BASE_REF="refs\/remotes\/origin\/\$_base"\nif ! $/.test(prefix)
            && command === 'DIFF_BASE=$(git merge-base "$DIFF_BASE_REF" HEAD 2>/dev/null)'
            && /^; then\n[ \t]+DIFF_BASE_REF="refs\/heads\/\$_base"\n[ \t]+DIFF_BASE=\$\(git merge-base "\$DIFF_BASE_REF" HEAD\) \|\| \{\n/.test(after)
        ) {
            continue;
        }
        if (/^\s*if ! $/.test(before) && /^; then\n\s*DIFF_BASE=\$\(git merge-base [^\n]*\) \|\| DIFF_BASE=''/.test(after)) {
            continue;
        }
        if (/^\s*if $/.test(before) && /^ &&\n[^\n]+; then\n[^\n]+\nelse\n\s*echo "BASE_UNRESOLVED"/.test(after)) {
            continue;
        }
        if (/^\nfi\nif \[ -z "\$DIFF_BASE" \]; then\n\s*baseState=unresolvable/.test(after)) {
            continue;
        }
        unsafe.push(command);
    }
    return unsafe;
}

describe("branch diff base fallbacks", () => {
    test("rejects a failed lookup used as an empty diff", () => {
        const command = "DIFF_BASE=$(git merge-base main HEAD)";
        expect(unsafeDiffBases(`${command}\ngit diff \"$DIFF_BASE\"`)).toEqual([command]);
    });

    test("rejects a quoted merge-base failure handler without a reset", () => {
        const command = "DIFF_BASE=$(git merge-base main HEAD)";
        const quoted = `> ${command} || {
>   printf 'git merge-base failed (exit %s)\\n' "$?" >&2
> }`;
        expect(unsafeDiffBases(quoted)).toEqual([command]);
    });

    test("requires the local retry and its failure reset in the two-step lookup", () => {
        const probe = readFileSync(join(GEN_DIR, "gen-review-adversarial-step.ts"), "utf8");
        const remote = 'DIFF_BASE=$(git merge-base "$DIFF_BASE_REF" HEAD 2>/dev/null)';
        const local = 'DIFF_BASE=$(git merge-base "$DIFF_BASE_REF" HEAD)';
        expect(unsafeDiffBases(probe.replace('    DIFF_BASE=""\n', ""))).toEqual([local]);
        expect(unsafeDiffBases(probe.replace(local, "false"))).toEqual([remote]);
    });

    test("keeps generator sources free of short-circuiting diff bases", () => {
        const offenders = filesWith(GEN_DIR, ".ts")
            .filter((file) => unsafeDiffBases(file.text).length > 0)
            .map((file) => file.path);
        expect(offenders).toEqual([]);
    });

    test("keeps Skill templates free of short-circuiting diff bases", () => {
        const offenders = filesWith(SKILLS_DIR, ".tmpl")
            .filter((file) => unsafeDiffBases(file.text).length > 0)
            .map((file) => file.path);
        expect(offenders).toEqual([]);
    });

    test("keeps generated Skills free of short-circuiting diff bases", () => {
        const offenders = filesWith(SKILLS_DIR, ".md")
            .filter((file) => unsafeDiffBases(file.text).length > 0)
            .map((file) => file.path);
        expect(offenders).toEqual([]);
    });
});
