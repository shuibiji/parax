/**
 * @fileoverview skill:check 的新鲜度判定本身的回归测试。
 *
 * 为什么需要：这道闸的判据必须是"构建前后产物是否一致"。若有人改回"和已提交版本
 * 是否一致"，正常的、还没提交的产物改动就会被判成陈旧，提交前永远过不了闸——而
 * 这种回退在 bun test 里完全没有感知。所以在沙箱里真跑这个脚本，三种状态各钉一次。
 *
 * 全部在临时副本上跑：这个脚本会写产物，不能对着真实工作区执行。
 */
import {afterAll, describe, expect, test} from "bun:test";
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

const ROOT = join(import.meta.dir, "..");
const sandboxes: string[] = [];

afterAll(() => {
    for (const dir of sandboxes) { rmSync(dir, {recursive: true, force: true}); }
});

/** 可独立运行 skill-check 的仓库骨架副本，并初始化 git 以便测"未提交"这一路。 */
function sandbox(): string {
    const root = mkdtempSync(join(tmpdir(), "parax-skillcheck-"));
    sandboxes.push(root);
    for (const dir of ["scripts", "hosts", "skills", "model-overlays", "bin"]) {
        cpSync(join(ROOT, dir), join(root, dir), {recursive: true});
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

function runCheck(root: string): {code: number; out: string} {
    const result = spawnSync("bun", [join(root, "scripts", "skill-check.ts")], {
        cwd: root,
        encoding: "utf8",
        timeout: 120_000,
    });
    return {code: result.status ?? -1, out: `${result.stdout ?? ""}${result.stderr ?? ""}`};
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
        expect(spawnSync("bun", [join(root, "scripts", "gen-skill-docs.ts")], {cwd: root, timeout: 120_000}).status).toBe(0);
        const dirty = spawnSync("git", ["status", "--porcelain", "--", "skills/"], {cwd: root, encoding: "utf8"}).stdout;
        expect(dirty).toContain("skills/bdd/SKILL.md");

        const check = runCheck(root);
        expect(check.out).toContain("HEALTHY");
        expect(check.code).toBe(0);
    });

    test("缺失的产物也算不新鲜", () => {
        const root = sandbox();
        rmSync(join(root, "skills", "bdd", "SKILL.md"));
        // 先记一次缺失状态，再让 skill-check 自己构建补齐——差异即"盘上那份不是当前生成的"。
        const check = runCheck(root);
        expect(check.out).toContain("skills/bdd/SKILL.md");
        expect(check.code).not.toBe(0);
    });
});
