/**
 * @fileoverview inert npm tarball installation followed by explicit Codex setup installs only
 * the generated Codex skills plus their runtime root.
 *
 * Tier: gate. Cost: free. Method: real `npm pack` + inert npm install + installed
 * production CLI subprocess + symlink/artifact inspection. This mirrors the reference setup's explicit
 * host-selection path without copying hosts parax does not support.
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {chromium} from "playwright";
import {PACK_INSTALL_TIMEOUT_MS} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const BROWSER_EXECUTABLE = process.env.PARAX_BROWSER_EXECUTABLE_PATH
    ?? Bun.which("google-chrome")
    ?? Bun.which("chromium")
    ?? Bun.which("chromium-browser")
    ?? chromium.executablePath();
type RunResult = {exitCode: number; stdout: string; stderr: string};

let sandbox = "";
let home = "";
let configDir = "";
let installRoot = "";
let env: LifecycleEnvironment;
let installedPackage = "";
let installResult: RunResult;
let setupResult: RunResult = {exitCode: -1, stdout: "", stderr: "setup did not run"};
let beforeHead = "";
let afterHead = "";
let beforeRefs = "";
let afterRefs = "";
let beforeStatus = "";
let afterStatus = "";

function run(command: string[], cwd: string, env: Record<string, string> = {}): RunResult {
    const p = Bun.spawnSync(command, {
        cwd,
        env: {...process.env, ...env},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: p.exitCode,
        stdout: p.stdout.toString(),
        stderr: p.stderr.toString(),
    };
}

function git(...args: string[]): string {
    const r = run(["git", ...args], ROOT);
    if (r.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
    }
    return r.stdout;
}

function isolatedEnv(): Record<string, string> {
    return {
        ...env,
        PARAX_HOST: "codex",
    };
}

function brokenCrossSkillReferences(skillsDir: string, skills: string[]): string[] {
    const failures: string[] = [];
    for (const skill of skills) {
        const prose = readFileSync(join(skillsDir, skill, "SKILL.md"), "utf8");
        if (/\$\{PARAX_ROOT:-\$HOME\/\.codex\/skills\/parax\}\/skills\/[^/\s`]+\/SKILL\.md/.test(prose)) {
            failures.push(`${skill} still points through the runtime root`);
        }
        for (const match of prose.matchAll(
            /\$\{PARAX_SKILLS_ROOT:-\$HOME\/\.codex\/skills\}\/parax-([^/\s`]+)\/SKILL\.md/g,
        )) {
            if (!existsSync(join(skillsDir, `parax-${match[1]}`, "SKILL.md"))) {
                failures.push(`${skill} points to missing Codex skill ${match[1]}`);
            }
        }
    }
    return failures;
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-npm-codex-"));
    home = join(sandbox, "home");
    configDir = join(home, ".claude");
    installRoot = join(sandbox, "npm-prefix");
    const packDir = join(sandbox, "pack");
    const cwd = join(sandbox, "cwd");
    env = lifecycleEnvironment(sandbox, {
        HOME: home,
        CLAUDE_CONFIG_DIR: configDir,
        PARAX_STATE_ROOT: join(sandbox, "parax-state"),
        npm_config_prefix: installRoot,
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
    });
    for (const dir of [home, configDir, installRoot, packDir, cwd]) {
        mkdirSync(dir, {recursive: true});
    }

    beforeHead = git("rev-parse", "HEAD");
    beforeRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    beforeStatus = git("status", "--porcelain=v1");

    const pack = run(["npm", "pack", "--json", "--pack-destination", packDir], ROOT, isolatedEnv());
    if (pack.exitCode !== 0) {
        installResult = pack;
    } else {
        const packed = JSON.parse(pack.stdout) as Array<{filename: string}>;
        const tarball = join(packDir, packed[0]!.filename);
        installResult = run([
            "npm", "install", "--prefix", installRoot, "--no-audit", "--no-fund",
            "--ignore-scripts", tarball,
        ], cwd, isolatedEnv());
        installedPackage = join(installRoot, "node_modules", "parax-skills");
        if (installResult.exitCode === 0) {
            setupResult = run([
                join(installRoot, "node_modules", ".bin", "parax"),
                "setup", "--host", "codex", "--quiet",
            ], cwd, isolatedEnv());
        }
    }

    afterHead = git("rev-parse", "HEAD");
    afterRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    afterStatus = git("status", "--porcelain=v1");
}, PACK_INSTALL_TIMEOUT_MS);

afterAll(() => {
    if (sandbox) {
        rmSync(sandbox, {recursive: true, force: true});
    }
});

describe("npm packaged installation selects Codex", () => {
    test("the inert tarball installation and installed CLI setup succeed in the isolated prefix", () => {
        expect(installResult.exitCode, `${installResult.stdout}\n${installResult.stderr}`).toBe(0);
        expect(setupResult.exitCode, `${setupResult.stdout}\n${setupResult.stderr}`).toBe(0);
        expect(realpathSync(installedPackage).startsWith(realpathSync(sandbox))).toBe(true);
        expect(realpathSync(installedPackage).startsWith(realpathSync(ROOT))).toBe(false);
    });

    test("explicit setup creates the Codex runtime root and generated skill links", () => {
        const runtimeRoot = join(home, ".codex", "skills", "parax");
        for (const asset of ["assets", "bin", "lib", "docs", "skills"]) {
            const target = join(runtimeRoot, asset);
            expect(lstatSync(target).isSymbolicLink(), `${asset} still depends on the package cache`)
                .toBe(false);
            expect(realpathSync(target).startsWith(realpathSync(runtimeRoot))).toBe(true);
            expect(realpathSync(target).startsWith(realpathSync(installedPackage))).toBe(false);
        }
        expect(readFileSync(join(runtimeRoot, "assets", "pretext", "pretext.js")))
            .toEqual(readFileSync(join(ROOT, "assets", "pretext", "pretext.js")));
        expect(readFileSync(join(runtimeRoot, "assets", "pretext", "LICENSE")))
            .toEqual(readFileSync(join(ROOT, "assets", "pretext", "LICENSE")));

        const skillsDir = join(home, ".codex", "skills");
        const skills = readdirSync(skillsDir)
            .filter((entry) => entry.startsWith("parax-") && entry !== "parax")
            .sort();
        expect(skills).toHaveLength(24);
        expect(skills).toContain("parax-plan");
        expect(skills).toContain("parax-qa");
        expect(skills).toContain("parax-qa-only");
        expect(skills).toContain("parax-plan-design-review");
        expect(skills).toContain("parax-ship");
        // 偏好靠 bin/ 下两条命令干活,Codex 跑得动;没有它就是设了偏好却没有界面去看。
        expect(skills).toContain("parax-plan-tune");
        // 这四个的执法全在 Claude 的钩子上,Codex 装了也一行执行不了。
        for (const skipped of ["parax-codex", "parax-careful", "parax-freeze", "parax-unfreeze"]) {
            expect(skills).not.toContain(skipped);
        }
        expect(existsSync(join(skillsDir, "parax-plan", "SKILL.md"))).toBe(true);
        expect(realpathSync(join(skillsDir, "parax-plan")).startsWith(
            realpathSync(join(runtimeRoot, "codex-skills")),
        )).toBe(true);

        expect(brokenCrossSkillReferences(skillsDir, skills)).toEqual([]);
    });

    test("the cross-skill path guard rejects the former runtime-root path", () => {
        const skillPath = join(installedPackage, ".agents", "skills", "parax-autoplan", "SKILL.md");
        const source = readFileSync(skillPath, "utf8");
        const current = "${PARAX_SKILLS_ROOT:-$HOME/.codex/skills}/parax-plan-review/SKILL.md";
        const former = "${PARAX_ROOT:-$HOME/.codex/skills/parax}/skills/plan-review/SKILL.md";
        expect(source).toContain(current);
        writeFileSync(skillPath, source.replace(current, former));
        try {
            const mutated = readFileSync(skillPath, "utf8");
            expect(mutated).not.toContain(current);
            expect(brokenCrossSkillReferences(
                join(installedPackage, ".agents", "skills"),
                ["parax-autoplan"],
            )).toEqual(["parax-autoplan still points through the runtime root"]);
        } finally {
            writeFileSync(skillPath, source);
        }
    });

    test("Codex selection creates no Claude runtime, skills, or settings", () => {
        expect(existsSync(join(home, ".parax", "runtime"))).toBe(false);
        expect(existsSync(join(home, ".claude", "skills"))).toBe(false);
        expect(existsSync(join(configDir, "settings.json"))).toBe(false);
    });

    test("the packaged Codex lifecycle never mutates the real repository", () => {
        expect(afterHead).toBe(beforeHead);
        expect(afterRefs).toBe(beforeRefs);
        expect(afterStatus).toBe(beforeStatus);
    });
});
