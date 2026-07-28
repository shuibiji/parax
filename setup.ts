/**
 * @fileoverview parax 安装器:把技能装进宿主的技能目录。
 *
 * 用法: bun setup.ts [--host claude|codex|auto] [--quiet]
 *   claude(默认): skills/ 下各技能 symlink 到 ~/.claude/skills/parax-{name}/
 *                  (真目录 + SKILL.md 链接;分段技能连 sections/ 一起链——
 *                  运行时指针要 Read sections/<id>.md,不链就 404)。
 *   codex:        先按 codex 宿主构建(产物进 .agents/skills/parax-*),再建
 *                  ~/.codex/skills/parax 运行时根(bin/lib/清单文件),最后把
 *                  生成的技能目录整体 symlink 进 ~/.codex/skills/。
 *   auto:         探测哪些宿主的 CLI 在 PATH 上,逐个安装;一个都没有则装 claude。
 *
 * 宿主差异全部来自 hosts/*.ts 配置(路径、前缀、链接方式、运行时资产名单),
 * 本文件只是执行机器——加新宿主填配置表,这里不用改。
 */
import {existsSync, lstatSync, readdirSync, readFileSync, symlinkSync, mkdirSync, unlinkSync, rmSync} from "node:fs";
import {join} from "node:path";
import {homedir} from "node:os";
import {spawnSync} from "node:child_process";
import type {HostConfig} from "./scripts/host-config.ts";
import {ALL_HOST_CONFIGS, getHostConfig, resolveHostArg} from "./hosts/index.ts";
import {validateAllConfigs} from "./scripts/host-config.ts";
import {externalSkillName} from "./scripts/host-docs.ts";

const REPO_ROOT = import.meta.dirname!;
const SKILLS_DIR = join(REPO_ROOT, "skills");

let QUIET = false;
function log(msg: string): void {
    if (!QUIET) {
        console.log(msg);
    }
}

/** 覆盖式建链:目标已存在(链接或文件)先删再链。 */
function linkForce(src: string, dst: string): void {
    try {
        unlinkSync(dst);
    } catch { /* 不存在即略过 */ }
    symlinkSync(src, dst);
}

/** CLI 在不在 PATH 上(宿主探测)。 */
function cliOnPath(cmd: string): boolean {
    const r = spawnSync("sh", ["-c", `command -v ${cmd}`], {stdio: "ignore"});
    return r.status === 0;
}

/** claude 宿主:每个技能建真目录 + SKILL.md 链接;分段技能连 sections/ 一起链。 */
function installClaude(host: HostConfig): void {
    const targetRoot = join(homedir(), host.globalRoot);
    mkdirSync(targetRoot, {recursive: true});
    const prefix = host.install.prefixable ? "parax-" : "";

    let linked = 0;
    for (const entry of readdirSync(SKILLS_DIR)) {
        const skillDir = join(SKILLS_DIR, entry);
        const skillMd = join(skillDir, "SKILL.md");
        if (!existsSync(skillMd)) {
            continue;
        }

        // 读 frontmatter name: 字段,失败回退目录名
        const raw = readFileSync(skillMd, "utf8");
        const m = raw.match(/^name:\s*(.+)$/m);
        const skillName = m ? m[1]!.trim().replace(/\s+/g, "") : entry;

        const targetDir = join(targetRoot, `${prefix}${skillName}`);
        // 目标若是历史遗留的目录级 symlink,先摘掉再建真目录——否则 mkdirSync 会
        // 顺着链接进到别的目录,后面的 unlink/rm 就删到别人家里去了。
        try {
            if (lstatSync(targetDir).isSymbolicLink()) {
                unlinkSync(targetDir);
            }
        } catch { /* 不存在即略过 */ }
        mkdirSync(targetDir, {recursive: true});
        linkForce(skillMd, join(targetDir, "SKILL.md"));

        // 分段技能:sections/ 整目录链接,运行时 "Read sections/<id>.md" 才解析得到
        const sectionsDir = join(skillDir, "sections");
        const targetSections = join(targetDir, "sections");
        if (existsSync(sectionsDir)) {
            rmSync(targetSections, {recursive: true, force: true});
            linkForce(sectionsDir, targetSections);
        }
        linked++;
    }

    log(`parax: linked ${linked} skills into ${targetRoot}/${prefix}*/`);
}

/** codex 宿主:构建产物 → 运行时根(bin/lib/清单文件)→ 生成技能目录整体链接。 */
function installCodex(host: HostConfig): void {
    // 1) 按 codex 宿主构建(产物进 <hostSubdir>/skills/parax-*)
    log(`parax: building ${host.name} skills...`);
    const build = spawnSync("bun", [join(REPO_ROOT, "scripts", "gen-skill-docs.ts")], {
        cwd: REPO_ROOT,
        env: {...process.env, PARAX_HOST: host.name},
        stdio: QUIET ? "ignore" : "inherit",
    });
    if (build.status !== 0) {
        console.error(`parax setup failed: ${host.name} build exited ${build.status}`);
        process.exit(1);
    }

    // 2) 运行时根:技能正文经路径改写后引用 $PARAX_ROOT/<asset>,这里备齐名单里的资产
    const runtimeRoot = join(homedir(), host.globalRoot);
    mkdirSync(runtimeRoot, {recursive: true});
    for (const asset of host.runtimeRoot.globalSymlinks) {
        const src = join(REPO_ROOT, asset);
        if (existsSync(src)) {
            linkForce(src, join(runtimeRoot, asset));
        }
    }
    for (const [dir, files] of Object.entries(host.runtimeRoot.globalFiles ?? {})) {
        const targetDir = join(runtimeRoot, dir);
        mkdirSync(targetDir, {recursive: true});
        for (const f of files) {
            const src = join(REPO_ROOT, dir, f);
            if (existsSync(src)) {
                linkForce(src, join(targetDir, f));
            }
        }
    }

    // 3) 生成的技能目录整体链接进宿主技能目录(linkingStrategy: symlink-generated)
    const generatedDir = join(REPO_ROOT, host.hostSubdir, "skills");
    const hostSkills = join(homedir(), host.globalRoot, "..");

    // 先清掉上次装的 parax-* 链接:技能进了 skipSkills(或改名)后,旧链接会
    // 悬空——只加不减会让被跳过的技能阴魂不散。运行时根目录(basename(globalRoot))
    // 不是技能,不碰。
    const runtimeBase = host.globalRoot.split("/").pop();
    if (existsSync(hostSkills)) {
        for (const entry of readdirSync(hostSkills)) {
            if (entry.startsWith("parax-") && entry !== runtimeBase) {
                try {
                    if (lstatSync(join(hostSkills, entry)).isSymbolicLink()) {
                        unlinkSync(join(hostSkills, entry));
                    }
                } catch { /* 略过 */ }
            }
        }
    }

    // 装法镜像 gen-skill-docs.ts 的技能选择:有 SKILL.md.tmpl、不在 skipSkills、
    // (includeSkills 为空或被 include)——只装本次该生成的技能。旧技能被删(源目录没了)
    // 或被移进 skipSkills 后,其残留产物(尸体)不在这份清单里、不会被装;所以构建期
    // 不必 rm -rf 生成目录、也就没有破坏性删除。末尾 existsSync 是防御:该生成却缺
    // 产物(构建部分失败)就跳过,不建悬空链接。
    const SKIP_DIRS = new Set(["node_modules", ".git", "dist"]);
    const gen = host.generation;
    let linked = 0;
    for (const dirent of readdirSync(SKILLS_DIR, {withFileTypes: true})) {
        const name = dirent.name;
        if (!dirent.isDirectory() || name.startsWith(".") || SKIP_DIRS.has(name)) {
            continue;
        }
        if (!existsSync(join(SKILLS_DIR, name, "SKILL.md.tmpl"))) {
            continue;
        }
        if (gen.includeSkills?.length && !gen.includeSkills.includes(name)) {
            continue;
        }
        if (gen.skipSkills?.includes(name)) {
            continue;
        }
        const extName = externalSkillName(name);
        const src = join(generatedDir, extName);
        if (!existsSync(join(src, "SKILL.md"))) {
            continue;
        }
        linkForce(src, join(hostSkills, extName));
        linked++;
    }

    log(`parax: linked ${linked} ${host.name} skills into ${hostSkills}/parax-*`);
    log(`  runtime root: ${runtimeRoot}`);
}

function installFor(host: HostConfig): void {
    if (host.name === "claude") {
        installClaude(host);
    } else if (host.name === "codex") {
        installCodex(host);
    } else {
        console.error(`parax setup: no installer for host '${host.name}' yet`);
        process.exit(1);
    }
}

function main(): void {
    if (!existsSync(SKILLS_DIR)) {
        console.error(`skills/ not found at ${SKILLS_DIR} — run from parax repo root`);
        process.exit(1);
    }

    // 配置表先过校验——坏配置在装东西之前就死,不留半装状态
    const errors = validateAllConfigs(ALL_HOST_CONFIGS);
    if (errors.length > 0) {
        for (const e of errors) {
            console.error(`host-config: ${e}`);
        }
        process.exit(1);
    }

    let hostArg = "claude";
    const argv = process.argv.slice(2);
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === "--host") {
            hostArg = argv[++i] ?? "";
        } else if (a?.startsWith("--host=")) {
            hostArg = a.slice("--host=".length);
        } else if (a === "-q" || a === "--quiet") {
            QUIET = true;
        }
    }

    if (hostArg === "auto") {
        const found = ALL_HOST_CONFIGS.filter((c) =>
            [c.cliCommand, ...(c.cliAliases ?? [])].some(cliOnPath),
        );
        const targets = found.length > 0 ? found : [getHostConfig("claude")];
        for (const host of targets) {
            installFor(host);
        }
        return;
    }

    installFor(getHostConfig(resolveHostArg(hostArg)));
}

if (import.meta.main) {
    main();
}
