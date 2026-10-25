#!/usr/bin/env bun
/**
 * @fileoverview 检查生成产物新鲜度并输出仓库 Skill 概览
 */

import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {BROWSER_COMMANDS, parseBrowserArgv} from "../bin/parax-browser.ts";
import {ALL_HOST_NAMES, getHostConfig} from "../hosts";
import {reconcileClaudeOrphans} from "./gen-skill-docs.ts";

// 仓库最上层目录
const ROOT = join(import.meta.dir, "..");
// Skill 源目录
const SKILLS_DIR = join(ROOT, "skills");
// 不当作技能目录的目录名，以 . 开头的目录同样跳过
const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git", "dist"]);

interface HostBuildCheck {
    host: string;
    mode: "tracked" | "transient";
    exit: number;
    problems: string[];
}

/**
 * 执行子命令并返回退出码
 * @param command 命令及参数
 * @param loud 是否继承标准输出和错误输出
 * @param env 需要覆盖的环境变量
 * @returns 子进程退出码
 */
function exitCode(
    command: string[],
    loud: boolean,
    env: Record<string, string> = {},
): number {
    return Bun.spawnSync(command, {
        cwd: ROOT,
        env: {...process.env, ...env},
        stdout: loud ? "inherit" : "ignore",
        stderr: loud ? "inherit" : "ignore",
    }).exitCode ?? -1;
}

/**
 * 列出 skills/ 下当作技能目录的子目录名
 * @returns 跳过以 . 开头的目录和 node_modules、.git、dist 后的目录名
 */
function skillDirectoryNames(): string[] {
    return readdirSync(SKILLS_DIR, {withFileTypes: true})
        .filter((entry) => (
            entry.isDirectory()
            && !entry.name.startsWith(".")
            && !SKIPPED_DIRECTORIES.has(entry.name)
        ))
        .map((entry) => entry.name);
}

/**
 * 列出有主模板的 Skill 名称
 * @returns Skill 目录名
 */
function templateSkillNames(): string[] {
    return skillDirectoryNames().filter((name) => existsSync(join(SKILLS_DIR, name, "SKILL.md.tmpl")));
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
    // 残留的 Claude 调用写法，后面紧跟文件名字符的不算
    const leftovers = skillNames.flatMap((name) => [`/parax-${name}`, `/parax:${name}`])
        .map((form) => new RegExp(`${form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9._/-])`));
    for (const entry of readdirSync(skillsRoot, {withFileTypes: true})) {
        if (!entry.isDirectory()) {
            continue;
        }
        const skillFile = join(skillsRoot, entry.name, "SKILL.md");
        if (!existsSync(skillFile)) {
            problems.push(`${entry.name}: missing SKILL.md`);
            continue;
        }
        readFileSync(skillFile, "utf8").split("\n").forEach((line, index) => {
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
                true,
                {PARAX_HOST: host},
            ),
            problems: [],
        };
    }

    const outputRoot = mkdtempSync(join(tmpdir(), `parax-skill-check-${host}-`));
    try {
        const exit = exitCode(
            ["bun", "scripts/gen-skill-docs.ts"],
            true,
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
 * @returns 相对仓库最上层目录的文件路径
 */
function skillDocuments(): string[] {
    const files: string[] = [];
    for (const name of skillDirectoryNames()) {
        if (existsSync(join(SKILLS_DIR, name, "SKILL.md"))) {
            files.push(join("skills", name, "SKILL.md"));
        }
        const sectionsDir = join(SKILLS_DIR, name, "sections");
        if (existsSync(sectionsDir)) {
            for (const file of readdirSync(sectionsDir).filter((fileName) => fileName.endsWith(".md")).sort()) {
                files.push(join("skills", name, "sections", file));
            }
        }
    }
    return files.sort();
}

/**
 * 检查技能文件 bash 代码块中的浏览器调用
 * @param files 相对仓库最上层目录的技能文件
 * @returns 带文件和行号的问题
 */
function browserCallProblems(files: readonly string[]): string[] {
    const commands = new Set<string>(BROWSER_COMMANDS);
    const problems: string[] = [];
    for (const file of files) {
        let inBash = false;
        readFileSync(join(ROOT, file), "utf8").split("\n").forEach((line, index) => {
            const fence = line.trimStart();
            if (fence.startsWith("```")) {
                inBash = !inBash && fence.startsWith("```bash");
                return;
            }
            if (!inBash) {
                return;
            }
            // 同一行有多处调用时，参数取到下一处调用之前
            for (const match of line.matchAll(/parax-browser\.ts\s+([^\s|&;()<>]+)((?:(?!parax-browser\.ts)[^\n])*)/g)) {
                const location = `${file}:${index + 1}`;
                const command = match[1]!;
                if (!commands.has(command)) {
                    problems.push(`${location}: unknown browser command '${command}'`);
                    continue;
                }
                if (command !== "snapshot") {
                    continue;
                }
                // 只取 shell 分隔符、重定向和注释之前的参数，不展开占位说明或变量
                const args: string[] = [];
                for (const token of match[2]!.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
                    const raw = token[3];
                    if (raw === undefined) {
                        args.push(token[1] ?? token[2]!);
                        continue;
                    }
                    if (raw.startsWith("#") || /^\d+>/.test(raw)) {
                        break;
                    }
                    const separator = raw.search(/[|&;()<>]/);
                    if (separator === -1) {
                        args.push(raw);
                        continue;
                    }
                    if (separator > 0) {
                        args.push(raw.slice(0, separator));
                    }
                    break;
                }
                const parsed = parseBrowserArgv([command, ...args], {});
                if (!parsed.ok) {
                    problems.push(`${location}: ${parsed.error}`);
                }
            }
        });
    }
    return problems;
}

process.stdout.write("\n=== skill:check ===\n");

const skillNames = templateSkillNames();
const hostChecks = ALL_HOST_NAMES.map((host) => checkHostBuild(host, skillNames));
const trackedFresh = hostChecks
    .filter(({mode}) => mode === "tracked")
    .every(({exit}) => exit === 0);
const transientBuilt = hostChecks
    .filter(({mode}) => mode === "transient")
    .every(({exit, problems}) => exit === 0 && problems.length === 0);
const buildsStarted = hostChecks.every(({mode, exit}) =>
    mode === "tracked" ? exit === 0 || exit === 1 : exit === 0,
);
const sourceOutputAbsent = !existsSync(join(ROOT, ".agents"));
const browserProblems = browserCallProblems(skillDocuments());

// 没有模板也没有生成标记的手写技能只提醒，带生成标记的旧产物由构建入口的只读比对判失败
const retired = new Set(reconcileClaudeOrphans(SKILLS_DIR, new Set(skillNames)));
const handwritten = skillDirectoryNames()
    .filter((name) => !skillNames.includes(name)
        && existsSync(join(SKILLS_DIR, name, "SKILL.md"))
        && !retired.has(`${name}/SKILL.md`))
    .sort();

// 统计 Skill 和命令数量
const skills = skillDirectoryNames().length;
const bins = readdirSync(join(ROOT, "bin"))
    .filter((file) => file.endsWith(".ts")).length;

process.stdout.write(`  [${buildsStarted ? "✓" : "✗"}] build\n`);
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
for (const name of handwritten) {
    process.stdout.write(`  [!] handwritten skill without a template: skills/${name}\n`);
}
process.stdout.write(
    `  [${sourceOutputAbsent ? "✓" : "✗"}] source checkout has no transient .agents output\n`,
);
process.stdout.write(`  skills: ${skills} | bin commands: ${bins}\n`);

const ok = buildsStarted && trackedFresh && transientBuilt && sourceOutputAbsent && browserProblems.length === 0;
process.stdout.write(ok ? "\nHEALTHY\n" : "\nFAILED\n");
process.exit(ok ? 0 : 1);
