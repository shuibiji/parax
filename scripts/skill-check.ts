#!/usr/bin/env bun
/**
 * @fileoverview 检查生成产物新鲜度并输出仓库 Skill 概览
 */

import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {BROWSER_COMMANDS, parseBrowserArgv} from "../bin/parax-browser.ts";
import {ALL_HOST_NAMES, getHostConfig} from "../hosts";
import {skillDirectories, templateDirectories} from "./gen-llms-txt.ts";
import {reconcileClaudeOrphans} from "./gen-skill-docs.ts";

// 仓库最上层目录
const ROOT = join(import.meta.dir, "..");
// Skill 源目录
const SKILLS_DIR = join(ROOT, "skills");

interface HostBuildCheck {
    host: string;
    mode: "tracked" | "transient";
    exit: number;
    problems: string[];
}

/**
 * 执行子命令并返回退出码
 * @param command 命令及参数
 * @param env 需要覆盖的环境变量
 * @returns 子进程退出码
 */
function exitCode(command: string[], env: Record<string, string>): number {
    return Bun.spawnSync(command, {
        cwd: ROOT,
        env: {...process.env, ...env},
        stdout: "inherit",
        stderr: "inherit",
    }).exitCode ?? -1;
}

/**
 * 列出 skills/ 下当作技能目录的子目录名
 * @returns 跳过以 . 开头的目录和 node_modules、.git、dist 后的目录名
 */
function skillDirectoryNames(): string[] {
    return skillDirectories(SKILLS_DIR).map((entry) => entry.name);
}

/**
 * 读取检查所需的数据，失败时记下路径和原始错误
 * @param path 正在读取的路径
 * @param problems 当前检查的问题清单
 * @param read 本次读取操作
 */
function readForCheck<T>(path: string, problems: string[], read: () => T): T | undefined {
    try {
        return read();
    } catch (error) {
        problems.push(`${path}: ${String(error)}`);
        return undefined;
    }
}

/**
 * 逐个检查外部宿主临时生成的技能目录
 * @param skillsRoot 生成的技能目录
 * @param skillNames 有主模板的 Skill 名称
 * @returns 发现的问题
 */
function transientSkillProblems(skillsRoot: string, skillNames: readonly string[]): string[] {
    const problems: string[] = [];
    if (!existsSync(skillsRoot)) {
        return [`${skillsRoot}: generated skills directory is missing`];
    }
    // 按调用名两侧的字符区分独立调用和文件路径
    const leftovers = skillNames.flatMap((name) => [`/parax-${name}`, `/parax:${name}`])
        .map((form) => new RegExp(`(?<![\\w./~}+-])${form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9._/-])`));
    const entries = readForCheck(skillsRoot, problems, () => readdirSync(skillsRoot, {withFileTypes: true}));
    for (const entry of entries ?? []) {
        if (!entry.isDirectory()) {
            continue;
        }
        const skillFile = join(skillsRoot, entry.name, "SKILL.md");
        if (!existsSync(skillFile)) {
            problems.push(`${entry.name}: missing SKILL.md`);
            continue;
        }
        const text = readForCheck(`${entry.name}/SKILL.md`, problems, () => readFileSync(skillFile, "utf8"));
        if (text === undefined) {
            continue;
        }
        text.split("\n").forEach((line, index) => {
            const location = `${entry.name}/SKILL.md:${index + 1}`;
            const leftover = leftovers.find((pattern) => pattern.test(line));
            if (leftover) {
                problems.push(`${location}: leftover Claude invocation ${line.match(leftover)![0]}`);
            }
            if (line.includes(".claude/skills")) {
                problems.push(`${location}: leftover Claude skill path .claude/skills`);
            }
        });
    }
    return problems;
}

/**
 * 检查一个宿主的生成结果
 * @param host 宿主名称
 * @param skillNames 有主模板的 Skill 名称
 * @returns 构建模式、退出码和逐个检查发现的问题
 */
function checkHostBuild(host: string, skillNames: readonly string[]): HostBuildCheck {
    const config = getHostConfig(host);
    if (config.install.linkingStrategy !== "symlink-generated") {
        return {
            host,
            mode: "tracked",
            exit: exitCode(
                ["bun", "scripts/gen-skill-docs.ts", "--dry-run"],
                {PARAX_HOST: host},
            ),
            problems: [],
        };
    }

    const outputRoot = mkdtempSync(join(tmpdir(), `parax-skill-check-${host}-`));
    try {
        const exit = exitCode(
            ["bun", "scripts/gen-skill-docs.ts"],
            {
                PARAX_HOST: host,
                PARAX_GENERATED_ROOT: outputRoot,
            },
        );
        return {
            host,
            mode: "transient",
            exit,
            problems: exit === 0
                ? transientSkillProblems(join(outputRoot, config.hostSubdir, "skills"), skillNames)
                : [],
        };
    } finally {
        rmSync(outputRoot, {recursive: true, force: true});
    }
}

/**
 * 列出仓库里全部技能主文件和分段文件
 * @param names 本次发现的技能目录名
 * @param problems 分段目录的读取错误
 * @returns 相对仓库最上层目录的文件路径
 */
function skillDocuments(names: readonly string[], problems: string[]): string[] {
    const files: string[] = [];
    for (const name of names) {
        if (existsSync(join(SKILLS_DIR, name, "SKILL.md"))) {
            files.push(join("skills", name, "SKILL.md"));
        }
        const sectionsDir = join(SKILLS_DIR, name, "sections");
        if (existsSync(sectionsDir)) {
            const entries = readForCheck(sectionsDir, problems, () => readdirSync(sectionsDir));
            for (const file of (entries ?? []).filter((fileName) => fileName.endsWith(".md")).sort()) {
                files.push(join("skills", name, "sections", file));
            }
        }
    }
    return files.sort();
}

/**
 * 从 bash 示例中取出浏览器调用和脚本所在的行号
 * @param block 代码块正文
 * @param firstLine 正文首行在文件中的行号
 */
function* browserCalls(block: string, firstLine: number): Generator<{line: number; argv: string[]}> {
    let line = firstLine;
    let call: {line: number; argv: string[]} | undefined;
    let redirectTarget = false;
    // 引号里的文字按一个参数读取，注释只在词首生效
    const tokens = /#[^\n]*|\\\n|\n|[;&|()]|\d*[<>]{1,2}&?|(?:'[^']*'|"(?:\\[\s\S]|[^"\\])*"|\\[\s\S]|[^\s'"\\;&|()<>])+/g;
    for (const [raw] of `${block}\n`.matchAll(tokens)) {
        const start = line;
        line += raw.split("\n").length - 1;
        if (raw === "\n" || /^[;&|()]$/.test(raw)) {
            if (call && call.argv.length > 0) {
                yield call;
            }
            call = undefined;
            redirectTarget = false;
        } else if (raw.startsWith("#") || raw === "\\\n") {
            continue;
        } else if (/^\d*[<>]/.test(raw)) {
            redirectTarget = true;
        } else if (redirectTarget) {
            redirectTarget = false;
        } else {
            const word = raw.replace(/'([^']*)'|"((?:\\[\s\S]|[^"\\])*)"|\\\n/g,
                (_part, single: string | undefined, double: string | undefined) => single ?? double?.replace(/\\\n/g, "") ?? "");
            if (call) {
                call.argv.push(word);
            } else if (/(?:^|\/)parax-browser\.ts$/.test(word)) {
                call = {line: start, argv: []};
            }
        }
    }
}

/**
 * 检查技能文件 bash 代码块中的浏览器调用
 * @param files 相对仓库最上层目录的技能文件
 * @param problems 接收读取错误和带行号的调用问题
 */
function checkBrowserCalls(files: readonly string[], problems: string[]): void {
    const commands = new Set<string>(BROWSER_COMMANDS);
    for (const file of files) {
        const text = readForCheck(file, problems, () => readFileSync(join(ROOT, file), "utf8"));
        if (text === undefined) {
            continue;
        }
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
            if (!lines[i]!.trimStart().startsWith("```bash")) {
                continue;
            }
            const start = ++i;
            while (i < lines.length && !lines[i]!.trimStart().startsWith("```")) {
                i++;
            }
            for (const {line, argv} of browserCalls(lines.slice(start, i).join("\n"), start + 1)) {
                const command = argv[0]!;
                if (!commands.has(command)) {
                    problems.push(`${file}:${line}: unknown browser command '${command}'`);
                } else if (command === "snapshot") {
                    const parsed = parseBrowserArgv(argv, {});
                    if (!parsed.ok) {
                        problems.push(`${file}:${line}: ${parsed.error}`);
                    }
                }
            }
        }
    }
}

process.stdout.write("\n=== skill:check ===\n");

const skillNames = templateDirectories(ROOT);
const hostChecks = ALL_HOST_NAMES.map((host) => checkHostBuild(host, skillNames));
const trackedFresh = hostChecks
    .filter(({mode}) => mode === "tracked")
    .every(({exit}) => exit === 0);
const transientBuilt = hostChecks
    .filter(({mode}) => mode === "transient")
    .every(({exit, problems}) => exit === 0 && problems.length === 0);
const sourceOutputAbsent = !existsSync(join(ROOT, ".agents"));
const directories = skillDirectoryNames();
const browserProblems: string[] = [];
checkBrowserCalls(skillDocuments(directories, browserProblems), browserProblems);

// 没有模板也没有生成标记的手写技能只提醒，带生成标记的旧产物由构建入口的只读比对判失败
const classificationProblems: string[] = [];
const retired = readForCheck(SKILLS_DIR, classificationProblems,
    () => new Set(reconcileClaudeOrphans(SKILLS_DIR, new Set(skillNames))));
const handwritten = retired ? directories.filter((name) => !skillNames.includes(name)
    && existsSync(join(SKILLS_DIR, name, "SKILL.md"))
    && !retired.has(`${name}/SKILL.md`)).sort() : [];

// 统计 Skill 和命令数量
const skills = directories.length;
const bins = readdirSync(join(ROOT, "bin"))
    .filter((file) => file.endsWith(".ts")).length;

for (const {host, mode, exit, problems} of hostChecks) {
    process.stdout.write(
        `  [${exit === 0 && problems.length === 0 ? "✓" : "✗"}] ${host} ${mode} host output\n`,
    );
    for (const problem of problems) {
        process.stdout.write(`      ${problem}\n`);
    }
}
process.stdout.write(`  [${browserProblems.length === 0 ? "✓" : "✗"}] browser calls in skill files\n`);
for (const problem of browserProblems) {
    process.stdout.write(`      ${problem}\n`);
}
for (const problem of classificationProblems) {
    process.stdout.write(`  [✗] handwritten skill classification: ${problem}\n`);
}
for (const name of handwritten) {
    process.stdout.write(`  [!] handwritten skill without a template: skills/${name}\n`);
}
process.stdout.write(
    `  [${sourceOutputAbsent ? "✓" : "✗"}] source checkout has no transient .agents output\n`,
);
process.stdout.write(`  skills: ${skills} | bin commands: ${bins}\n`);

const ok = trackedFresh && transientBuilt && sourceOutputAbsent
    && browserProblems.length === 0 && classificationProblems.length === 0;
process.stdout.write(ok ? "\nHEALTHY\n" : "\nFAILED\n");
process.exit(ok ? 0 : 1);
