/**
 * @fileoverview 验证 Codex 调用收口和状态标识自算的静态合同
 */
import {describe, expect, test} from "bun:test";
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {readRepo, rawCodexExecOffenders} from "./helpers/skill-invariants";

// 仓库根目录与静态事实
const ROOT = join(import.meta.dir, "..");
const facts = readRepo(ROOT);

describe("Codex invocation routing", () => {
    test("allows only the shared adapter to invoke Codex directly", () => {
        const files: {path: string; content: string}[] = facts.tmplEntries.map(
            (entry) => ({
                path: `skills/${entry.skill}/SKILL.md.tmpl`,
                content: entry.content,
            }),
        );
        for (const path of new Bun.Glob("skills/*/sections/*.md.tmpl").scanSync({cwd: ROOT})) {
            files.push({path, content: readFileSync(join(ROOT, path), "utf8")});
        }
        files.push(...facts.tsFiles);
        for (const dir of ["hosts", "hooks"]) {
            for (const file of readdirSync(join(ROOT, dir), {recursive: true}) as string[]) {
                if (file.endsWith(".ts")) {
                    files.push({
                        path: `${dir}/${file}`,
                        content: readFileSync(join(ROOT, dir, file), "utf8"),
                    });
                }
            }
        }
        // 校验器自身引用禁用模式但不执行该命令
        const scanned = files.filter((file) => !file.path.endsWith("scripts/skill-check.ts"));
        expect(rawCodexExecOffenders(scanned)).toEqual([]);
    });
});

/**
 * 收集参与状态标识参数扫描的文件
 * @returns 文件路径和正文
 */
function collectSlugScanFiles(): {path: string; content: string}[] {
    const output: {path: string; content: string}[] = [];
    for (const file of readdirSync(join(ROOT, "skills"), {recursive: true}) as string[]) {
        if (file.endsWith(".tmpl") || file.endsWith(".md")) {
            output.push({
                path: `skills/${file}`,
                content: readFileSync(join(ROOT, "skills", file), "utf8"),
            });
        }
    }
    for (
        const file of readdirSync(join(ROOT, "scripts", "resolvers"), {recursive: true}) as string[]
    ) {
        if (file.endsWith(".ts")) {
            output.push({
                path: `scripts/resolvers/${file}`,
                content: readFileSync(join(ROOT, "scripts", "resolvers", file), "utf8"),
            });
        }
    }
    return output;
}

// 状态标识由命令内部计算且记录正文只能走标准输入
const SLUG_RESIDUE = /parax-(?:review-log|learning)\.ts["']?\s+(?:write|read|log|search)\s+(?:<slug>|"?\$\{?SLUG\}?"?(?![A-Z_]))/;
const POSITIONAL_JSON = /parax-(?:review-log\.ts["']?\s+write|learning\.ts["']?\s+log)\s+'/;

describe("implicit project slug contracts", () => {
    const scan = collectSlugScanFiles();

    test("leaves no slug argument after write read log or search", () => {
        const offenders: string[] = [];
        for (const file of scan) {
            file.content.split("\n").forEach((line, index) => {
                if (SLUG_RESIDUE.test(line)) {
                    offenders.push(`${file.path}:${index + 1}`);
                }
            });
        }
        expect(offenders).toEqual([]);
    });

    test("passes log and write JSON through stdin instead of argv", () => {
        const offenders: string[] = [];
        for (const file of scan) {
            file.content.split("\n").forEach((line, index) => {
                if (POSITIONAL_JSON.test(line)) {
                    offenders.push(`${file.path}:${index + 1}`);
                }
            });
        }
        expect(offenders).toEqual([]);
    });
});
