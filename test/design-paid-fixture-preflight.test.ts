/**
 * @fileoverview 验证付费设计测试在调用模型前使用安全且完整的夹具
 */
// Tier: gate · Cost: free · Method: static contracts for paid Design fixture setup before model calls.
import {expect, test} from "bun:test";
import {readFileSync, symlinkSync} from "node:fs";
import {join} from "node:path";

import {setupSkillFixture} from "./helpers/e2e-fixture.ts";

const ROOT = join(import.meta.dir, "..");
/**
 * 读取指定付费设计测试源码
 * @param name 测试文件名
 * @returns 测试源码
 */
const read = (name: string): string => readFileSync(join(ROOT, "test", name), "utf8");

test("finalized consumer fixtures use Design Review and a real npm lock contract", () => {
    const source = read("skill-e2e-design-artifact-consumers.test.ts");
    expect(source.match(/skillName: "design-review"/g)).toHaveLength(2);
    expect(source).not.toContain('skillName: "review"');
    expect(source).toContain('"package-lock.json"');
    expect(source).toContain("install --save-exact @chenglou/pretext@0.0.8");
    expect(source).toContain('"node_modules/@chenglou/pretext"');
    expect(source).not.toMatch(/\.toContain\(`DESIGN_RUN_DIR=/);
});

test("Design Review fix fixture is clean before the paid run starts", () => {
    const source = read("skill-e2e-design-review.test.ts");
    expect(source).toContain('".gitignore": "node_modules\\n.parax/\\n.bun/\\n.cache/\\n.config/\\n.local/\\n"');
    expect(source).toContain('"test/.gitkeep": ""');
    expect(source.match(/projectSlug\(fx\.root\)/g)).toHaveLength(2);
    expect(source).not.toContain('listFinalizedDesignAudits(join(fx.root, ".parax"), "fixture")');
    expect(source).toContain("Remain on main. Commit only the source fix and regression test as one issue commit");
    expect(source).toContain("maxTurns: 64");
    expect(source).toContain("timeout: 600_000");
    expect(source).toContain('join(auditDir, "before")');
    expect(source).toContain('join(auditDir, "after")');
    expect(source).toContain("console --clear returns the old entries while clearing the buffer for the next read");
    expect(source).toContain("}, 660_000);");
    expect(source).toContain('const start = skill.indexOf("## Running-page Review Policy")');
    expect(source).toContain('const end = skill.indexOf("Write the final report inside the audit directory", start)');
    expect(source).toContain('auditId: "queue-inspection-fix"');
    expect(source).toContain('expect(audit.status).toBe("open")');
    expect(source).toContain('expect(commands).not.toMatch(/audit\\s+finalize|parax-review-log\\.ts/)');
    expect(source).toContain('git(fx.root, "branch", "--show-current")');
    const add = source.indexOf('git(fx.root, "add", "TODOS.md")');
    const clean = source.indexOf('git(fx.root, "status", "--porcelain")', add);
    const run = source.indexOf("const result = await runSkill({", clean);
    expect(add).toBeGreaterThan(-1);
    expect(clean).toBeGreaterThan(add);
    expect(run).toBeGreaterThan(clean);
});

test("node_modules symlink is ignored in the real fixture shape", () => {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "design-review",
        fixtures: {".gitignore": "node_modules\n.parax/\n"},
        tmpPrefix: "parax-design-paid-preflight-",
    });
    try {
        symlinkSync(join(ROOT, "node_modules"), join(fx.root, "node_modules"), "dir");
        const ignored = Bun.spawnSync(["git", "check-ignore", "node_modules"], {
            cwd: fx.root, stdout: "pipe", stderr: "pipe",
        });
        expect(ignored.exitCode, ignored.stderr.toString()).toBe(0);
        expect(ignored.stdout.toString().trim()).toBe("node_modules");
        const status = Bun.spawnSync(["git", "status", "--porcelain"], {
            cwd: fx.root, stdout: "pipe", stderr: "pipe",
        });
        expect(status.exitCode, status.stderr.toString()).toBe(0);
        expect(status.stdout.toString()).toBe("");
    } finally {
        fx.cleanup();
    }
});

test("Ship lite fixture reads the review ledger array before the HEAD trailer", () => {
    const source = read("skill-e2e-design-review-lite.test.ts");
    expect(source).toContain('.split("\\n---HEAD---\\n")[0]');
    expect(source).not.toContain('.trim().split("\\n").filter(Boolean)');
    expect(source).not.toContain('toContain("parax-design.ts audit list")');
    expect(source).toContain("commands.replaceAll");
    expect(source).not.toContain('expect(commands).toContain(\'"type":"design-review-lite"\')');
});
