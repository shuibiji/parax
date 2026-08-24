/**
 * @fileoverview skill:check 的新鲜度判定本身的回归测试。
 *
 * 为什么需要：这道闸的判据必须是"构建前后产物是否一致"。若有人改回"和已提交版本
 * 是否一致"，正常的、还没提交的产物改动就会被判成陈旧，提交前永远过不了闸——而
 * 这种回退在 bun test 里完全没有感知。所以在沙箱里真跑这个脚本，三种状态各钉一次。
 *
 * 全部在临时副本上跑：这个脚本会写产物，不能对着真实工作区执行。
 */
import {afterAll, describe, expect, setDefaultTimeout, test} from "bun:test";
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

const ROOT = join(import.meta.dir, "..");
const sandboxes: string[] = [];

setDefaultTimeout(30_000);

afterAll(() => {
    for (const dir of sandboxes) { rmSync(dir, {recursive: true, force: true}); }
});

/** 可独立运行 skill-check 的仓库骨架副本，并初始化 git 以便测"未提交"这一路。 */
interface RunResult {
    code: number;
    out: string;
}

function runGenerator(root: string, host: string, dryRun = false): RunResult {
    const result = spawnSync(
        "bun",
        [join(root, "scripts", "gen-skill-docs.ts"), ...(dryRun ? ["--dry-run"] : [])],
        {
            cwd: root,
            encoding: "utf8",
            env: {...process.env, HOME: join(root, "home"), PARAX_HOST: host},
            timeout: 120_000,
        },
    );
    return {
        code: result.status ?? -1,
        out: `${result.stdout ?? ""}${result.stderr ?? ""}`,
    };
}

/**
 * 可独立运行 skill-check 的仓库骨架副本，并初始化 git 以便测“未提交”这一路。
 * Claude 产物随 skills/ 一起复制；Codex 产物现场生成，二者共同组成健康基线。
 */
function sandbox(): string {
    const root = mkdtempSync(join(tmpdir(), "parax-skillcheck-"));
    sandboxes.push(root);
    for (const dir of ["scripts", "hosts", "skills", "model-overlays", "bin"]) {
        cpSync(join(ROOT, dir), join(root, dir), {recursive: true});
    }
    mkdirSync(join(root, "home"));
    const codex = runGenerator(root, "codex");
    if (codex.code !== 0) {
        throw new Error(`could not build Codex sandbox baseline:\n${codex.out}`);
    }
    const git = (...args: string[]): void => {
        spawnSync("git", args, {cwd: root, stdio: "pipe", timeout: 20_000});
    };
    git("init", "-b", "main");
    git("config", "user.email", "check@parax.test");
    git("config", "user.name", "parax check");
    git("add", ".");
    git("commit", "-m", "sandbox");
    return root;
}

function runCheck(root: string): RunResult {
    const result = spawnSync("bun", [join(root, "scripts", "skill-check.ts")], {
        cwd: root,
        encoding: "utf8",
        env: {...process.env, HOME: join(root, "home"), PARAX_HOST: "claude"},
        timeout: 120_000,
    });
    return {
        code: result.status ?? -1,
        out: `${result.stdout ?? ""}${result.stderr ?? ""}`,
    };
}

/** 临时登记第三宿主，证明总闸从生产登记表派生，而非写死 claude/codex 两个名字。 */
function registerMirrorHost(root: string): void {
    writeFileSync(join(root, "hosts", "mirror.ts"), `import type {HostConfig} from "../scripts/host-config.ts";
import codex from "./codex.ts";

const mirror: HostConfig = {
    ...codex,
    name: "mirror",
    displayName: "Mirror Test Host",
    cliCommand: "mirror",
    globalRoot: ".mirror/skills/parax",
    localSkillRoot: ".mirror/skills/parax",
    hostSubdir: ".mirror",
};

export default mirror;
`);
    const indexPath = join(root, "hosts", "index.ts");
    const original = readFileSync(indexPath, "utf8");
    const imported = original.replace(
        'import codex from "./codex.ts";',
        'import codex from "./codex.ts";\nimport mirror from "./mirror.ts";',
    );
    const registered = imported.replace(
        "[claude, codex]",
        "[claude, codex, mirror]",
    );
    if (registered === original || !registered.includes("[claude, codex, mirror]")) {
        throw new Error("mirror host mutation anchors did not apply");
    }
    writeFileSync(indexPath, registered);
}

describe("skill:check 新鲜度判定", () => {
    test("产物是当前模板生成的 → HEALTHY", () => {
        const check = runCheck(sandbox());
        expect(check.out).toContain("HEALTHY");
        expect(check.code).toBe(0);
    });

    test("手改了生成产物 → 报出具体文件并失败", () => {
        const root = sandbox();
        const target = join(root, "skills", "bdd", "SKILL.md");
        writeFileSync(target, `${readFileSync(target, "utf8")}\nhand edit\n`);
        const check = runCheck(root);
        expect(check.out).toContain("skills/bdd/SKILL.md");
        expect(check.out).toContain("FAILED");
        expect(check.code).not.toBe(0);
    });

    test("产物合法未提交时仍然 HEALTHY —— 判据是构建前后，不是和已提交版本比", () => {
        const root = sandbox();
        // 改模板并重建：产物与 HEAD 不同，但它确实是当前模板生成的。
        const tmpl = join(root, "skills", "bdd", "SKILL.md.tmpl");
        writeFileSync(tmpl, `${readFileSync(tmpl, "utf8")}\n\n新增一段散文，用来让产物合法地偏离已提交版本。\n`);
        const claude = runGenerator(root, "claude");
        const codex = runGenerator(root, "codex");
        expect(claude.code, claude.out).toBe(0);
        expect(codex.code, codex.out).toBe(0);
        const dirty = spawnSync("git", ["status", "--porcelain", "--", "skills/", ".agents/"], {
            cwd: root,
            encoding: "utf8",
        }).stdout;
        expect(dirty).toContain("skills/bdd/SKILL.md");
        expect(dirty).toContain(".agents/skills/parax-bdd/SKILL.md");

        const check = runCheck(root);
        expect(check.out).toContain("HEALTHY");
        expect(check.code).toBe(0);
    });

    test("缺失的产物也算不新鲜", () => {
        const root = sandbox();
        rmSync(join(root, "skills", "bdd", "SKILL.md"));
        const check = runCheck(root);
        expect(check.out).toContain("skills/bdd/SKILL.md");
        expect(check.code).not.toBe(0);
        expect(existsSync(join(root, "skills", "bdd", "SKILL.md")), "dry-run 偷偷补回了文件").toBe(false);
    });
});

describe("外宿主生成新鲜度", () => {
    test("手改 Codex 产物：宿主 dry-run 与总闸都报具体文件，且不写回", () => {
        const root = sandbox();
        const target = join(root, ".agents", "skills", "parax-plan", "SKILL.md");
        const damaged = `${readFileSync(target, "utf8")}\nhand edit\n`;
        writeFileSync(target, damaged);

        const dryRun = runGenerator(root, "codex", true);
        expect(dryRun.out).toContain(".agents/skills/parax-plan/SKILL.md");
        expect(dryRun.code).not.toBe(0);
        expect(readFileSync(target, "utf8"), "宿主 dry-run 偷写修复了产物").toBe(damaged);

        const check = runCheck(root);
        expect(check.out).toContain(".agents/skills/parax-plan/SKILL.md");
        expect(check.out).toContain("FAILED");
        expect(check.code).not.toBe(0);
        expect(readFileSync(target, "utf8"), "skill:check 偷写修复了产物").toBe(damaged);
    });

    test("删掉 Codex 产物：宿主 dry-run 与总闸都失败，且不补目录", () => {
        const root = sandbox();
        const target = join(root, ".agents", "skills", "parax-plan");
        rmSync(target, {recursive: true});

        const dryRun = runGenerator(root, "codex", true);
        expect(dryRun.out).toContain(".agents/skills/parax-plan/SKILL.md");
        expect(dryRun.code).not.toBe(0);
        expect(existsSync(target), "宿主 dry-run 偷偷补回了目录").toBe(false);

        const check = runCheck(root);
        expect(check.out).toContain(".agents/skills/parax-plan/SKILL.md");
        expect(check.code).not.toBe(0);
        expect(existsSync(target), "skill:check 偷偷补回了目录").toBe(false);
    });

    test("多出 Codex 尸体目录：宿主 dry-run 与总闸都点名，且不代删", () => {
        const root = sandbox();
        const orphan = join(root, ".agents", "skills", "parax-orphan");
        mkdirSync(orphan, {recursive: true});
        writeFileSync(
            join(orphan, "SKILL.md"),
            "<!-- AUTO-GENERATED from deleted/SKILL.md.tmpl — do not edit directly -->\n",
        );

        const dryRun = runGenerator(root, "codex", true);
        expect(dryRun.out).toContain(".agents/skills/parax-orphan");
        expect(dryRun.out).toMatch(/orphan/i);
        expect(dryRun.code).not.toBe(0);
        expect(existsSync(orphan), "宿主 dry-run 擅自删了尸体目录").toBe(true);

        const check = runCheck(root);
        expect(check.out).toContain(".agents/skills/parax-orphan");
        expect(check.code).not.toBe(0);
        expect(existsSync(orphan), "skill:check 擅自删了尸体目录").toBe(true);
    });

    test("总闸从宿主登记表派生：临时新增宿主也必须被 dry-run", () => {
        const root = sandbox();
        registerMirrorHost(root);
        const built = runGenerator(root, "mirror");
        expect(built.code, built.out).toBe(0);
        const target = join(root, ".mirror", "skills", "parax-plan", "SKILL.md");
        const damaged = `${readFileSync(target, "utf8")}\nmirror hand edit\n`;
        writeFileSync(target, damaged);

        const check = runCheck(root);
        expect(check.out).toContain(".mirror/skills/parax-plan/SKILL.md");
        expect(check.out).toContain("FAILED");
        expect(check.code).not.toBe(0);
        expect(readFileSync(target, "utf8"), "skill:check 偷写修复了新宿主产物").toBe(damaged);
    });
});
