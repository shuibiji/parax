#!/usr/bin/env bun
/**
 * @fileoverview 检查生成产物新鲜度并输出仓库 Skill 概览
 */

import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";

import {BROWSER_COMMANDS, parseBrowserArgv} from "../bin/parax-browser.ts";
import {ALL_HOST_NAMES, getHostConfig} from "../hosts";
import {BUILD_ENV} from "./host-config.ts";
import {skillDirectories, templateDirectories} from "./gen-llms-txt.ts";
import {CLAUDE_SKILL_INSTALL_PATH, skillInvocationPattern} from "./host-docs.ts";
import {hasGeneratedHeader} from "./gen-skill-docs.ts";

// 仓库最上层目录
const ROOT = join(import.meta.dir, "..");
// Claude 默认使用仓内产物，也可检查独立构建目录
const CLAUDE_ROOT = resolve(process.env[BUILD_ENV.GENERATED_ROOT] || ROOT);
const SKILLS_DIR = join(CLAUDE_ROOT, "skills");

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
    return existsSync(SKILLS_DIR) ? skillDirectories(SKILLS_DIR).map((entry) => entry.name) : [];
}

/**
 * 逐行检查主文件、分段和引用块里的调用前缀与宿主路径
 * @param host 宿主名称
 * @param root 产物根目录
 * @param files 相对根目录的文档路径
 * @param skillNames 参与构建的 Skill 名称
 */
function invocationProblems(host: string, root: string, files: string[], skillNames: readonly string[]): string[] {
    const problems: string[] = [];
    const prefix = getHostConfig(host).skillPrefix;
    const pattern = skillInvocationPattern(skillNames);
    for (const file of files) {
        const text = readFileSync(join(root, file), "utf8");
        text.split("\n").forEach((line, index) => {
            const location = `${file}:${index + 1}`;
            for (const match of line.matchAll(pattern)) {
                if (match[1] !== prefix) {
                    problems.push(`${location}: invalid ${host} invocation ${match[0]}`);
                }
            }
            if (host !== "claude" && line.search(CLAUDE_SKILL_INSTALL_PATH) !== -1) {
                problems.push(`${location}: leftover Claude skill path .claude/skills`);
            }
        });
    }
    return problems;
}

/**
 * 逐个检查外部宿主临时生成的技能目录
 * @param host 宿主名称
 * @param skillsRoot 生成的技能目录
 * @param skillNames 有主模板的 Skill 名称
 */
function transientSkillProblems(host: string, skillsRoot: string, skillNames: readonly string[]): string[] {
    if (!existsSync(skillsRoot)) {
        return [`${skillsRoot}: generated skills directory is missing`];
    }
    const problems: string[] = [];
    const files: string[] = [];
    for (const entry of readdirSync(skillsRoot, {withFileTypes: true})) {
        if (!entry.isDirectory()) {
            continue;
        }
        const main = join(entry.name, "SKILL.md");
        if (!existsSync(join(skillsRoot, main))) {
            problems.push(`${entry.name}: missing SKILL.md`);
            continue;
        }
        files.push(main);
    }
    files.push(...new Bun.Glob("*/references/part-*.md").scanSync(skillsRoot));
    return problems.concat(invocationProblems(host, skillsRoot, files, skillNames));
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
                {[BUILD_ENV.HOST]: host, [BUILD_ENV.GENERATED_ROOT]: CLAUDE_ROOT},
            ),
            problems: invocationProblems(host, CLAUDE_ROOT, documents, skillNames),
        };
    }

    const outputRoot = mkdtempSync(join(tmpdir(), `parax-skill-check-${host}-`));
    try {
        const exit = exitCode(
            ["bun", "scripts/gen-skill-docs.ts"],
            {
                [BUILD_ENV.HOST]: host,
                [BUILD_ENV.GENERATED_ROOT]: outputRoot,
            },
        );
        return {
            host,
            mode: "transient",
            exit,
            problems: exit === 0
                ? transientSkillProblems(host, join(outputRoot, config.hostSubdir, "skills"), skillNames)
                : [],
        };
    } finally {
        rmSync(outputRoot, {recursive: true, force: true});
    }
}

/**
 * 列出仓库里全部技能主文件和分段文件
 * @param names 本次发现的技能目录名
 * @returns 相对仓库最上层目录的文件路径
 */
function skillDocuments(names: readonly string[]): string[] {
    const files: string[] = [];
    for (const name of names) {
        if (existsSync(join(SKILLS_DIR, name, "SKILL.md"))) {
            files.push(join("skills", name, "SKILL.md"));
        }
        const sectionsDir = join(SKILLS_DIR, name, "sections");
        if (existsSync(sectionsDir)) {
            const entries = readdirSync(sectionsDir, {withFileTypes: true})
                .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
                .map((entry) => entry.name)
                .sort();
            for (const file of entries) {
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
    let atCommandStart = true;
    let bunPending = false;
    // 引号里的文字按一个参数读取，注释只在词首生效
    const tokens = /#[^\n]*|\\\n|\n|[;&|()]|\d*[<>]{1,2}&?|(?:'[^']*'|"(?:\\[\s\S]|[^"\\])*"|\\[\s\S]|[^\s'"\\;&|()<>])+/g;
    for (const [raw] of `${block}\n`.matchAll(tokens)) {
        const start = line;
        line += raw.split("\n").length - 1;
        if (raw === "\n" || /^[;&|()]$/.test(raw)) {
            if (call) {
                yield call;
            }
            call = undefined;
            redirectTarget = false;
            atCommandStart = true;
            bunPending = false;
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
            } else if (bunPending) {
                if (word.startsWith("-")) {
                    continue;
                }
                bunPending = false;
                if (/(?:^|\/)parax-browser\.ts$/.test(word)) {
                    call = {line: start, argv: []};
                }
            } else if (atCommandStart) {
                if (/^(?:if|then|elif|else|while|until|do|!)$/.test(word) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) {
                    continue;
                }
                atCommandStart = false;
                if (word === "bun") {
                    bunPending = true;
                } else if (/(?:^|\/)parax-browser\.ts$/.test(word)) {
                    call = {line: start, argv: []};
                }
            }
        }
    }
}

/**
 * 检查技能文件 bash 代码块中的浏览器调用
 * @param files 相对仓库最上层目录的技能文件
 * @param problems 接收带行号的调用问题
 */
function checkBrowserCalls(files: readonly string[], problems: string[]): void {
    const commands = new Set<string>(BROWSER_COMMANDS);
    for (const file of files) {
        const text = readFileSync(join(CLAUDE_ROOT, file), "utf8");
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
                const command = argv[0];
                if (!command) {
                    problems.push(`${file}:${line}: missing browser command`);
                } else if (!commands.has(command)) {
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
const directories = skillDirectoryNames();
const documents = skillDocuments(directories);
const hostChecks = ALL_HOST_NAMES.map((host) => checkHostBuild(host, skillNames));
const hostsHealthy = hostChecks.every(({exit, problems}) => exit === 0 && problems.length === 0);
const sourceOutputAbsent = !existsSync(join(ROOT, ".agents"));
const browserProblems: string[] = [];
checkBrowserCalls(documents, browserProblems);

// 没有模板也没有生成标记的手写技能只提醒，带生成标记的旧产物由构建入口的只读比对判失败
const handwritten = directories.filter((name) => !skillNames.includes(name)
    && existsSync(join(SKILLS_DIR, name, "SKILL.md"))
    && !hasGeneratedHeader(readFileSync(join(SKILLS_DIR, name, "SKILL.md"), "utf8"))).sort();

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
for (const name of handwritten) {
    process.stdout.write(`  [!] handwritten skill without a template: skills/${name}\n`);
}
process.stdout.write(
    `  [${sourceOutputAbsent ? "✓" : "✗"}] source checkout has no transient .agents output\n`,
);
process.stdout.write(`  skills: ${skills} | bin commands: ${bins}\n`);

const ok = hostsHealthy && sourceOutputAbsent && browserProblems.length === 0;
process.stdout.write(ok ? "\nHEALTHY\n" : "\nFAILED\n");
process.exit(ok ? 0 : 1);
