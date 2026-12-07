/**
 * @fileoverview 验证独立源码核对和轻量设计评审的台账写入命令
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {genDesignReviewLite} from "../scripts/resolvers/gen-design-review-lite.ts";
import {genDesignOutsideVoices} from "../scripts/resolvers/gen-design-runtime.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";

const ROOT = join(import.meta.dir, "..");
const dirs: string[] = [];

/**
 * 提取指定记录类型的台账命令
 * @param text 生成正文
 * @param type 台账记录类型
 * @returns 台账写入命令
 */
function ledgerCommands(text: string, type: string): string[] {
    return text.split("\n")
        .map((line) => line.trim())
        .filter((line) => line.includes(`\"type\":\"${type}\"`) && line.includes("parax-review-log.ts\" write"));
}

/**
 * 创建隔离的台账仓库
 * @returns 仓库和家目录
 */
function fixture(): {repo: string; home: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-design-review-ledger-"));
    dirs.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    mkdirSync(repo);
    mkdirSync(home);
    mkdirSync(join(root, "tmp"));
    /**
     * 在夹具仓库中执行命令
     * @param args 命令及其参数
     * @returns 子进程结果
     */
    const run = (args: string[]) => Bun.spawnSync(args, {
        cwd: repo,
        env: {...process.env, HOME: home},
        stdout: "pipe",
        stderr: "pipe",
    });
    for (const args of [
        ["git", "init", "-q", "-b", "main"],
        ["git", "config", "user.name", "parax test"],
        ["git", "config", "user.email", "test@parax.invalid"],
    ]) {
        const result = run(args);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
    }
    writeFileSync(join(repo, "README.md"), "fixture\n");
    for (const args of [["git", "add", "README.md"], ["git", "commit", "-qm", "fixture"]]) {
        const result = run(args);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
    }
    return {repo, home};
}

afterEach(() => {
    for (const directory of dirs.splice(0)) {
        rmSync(directory, {recursive: true, force: true});
    }
});

describe("Design review ledger producers", () => {
    test("independent source check uses ordinary records with optional exact Plan", () => {
        const policy = genDesignOutsideVoices({skillName: "design-review", tier: null,
            runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin", hostName: "claude"});
        const commands = [...policy.matchAll(/```bash\n([\s\S]*?)\n```/g)]
            .map((match) => match[1]!)
            .filter((block) => block.includes("write-design-outside-voices"));
        expect(commands).toHaveLength(2);
        expect(commands[0]).not.toContain('"$PLAN_FILE"');
        expect(commands[1]).toContain('write-design-outside-voices "$PLAN_FILE"');
        for (const check of [
            "application, service, or screen purpose immediately recognizable",
            "one strong visual anchor", "scanning headlines alone", "each section have one job",
            "is every card necessary", "motion improve hierarchy", "without decorative shadows",
            "a generic SaaS card-grid first screen", "carousel without a narrative purpose",
            "Hard rejections triggered", "NOT SPEC'D",
        ]) {
            expect(policy.toLowerCase()).toContain(check.toLowerCase());
        }
        expect(policy).not.toContain("shown above");
        expect(policy).not.toMatch(/"type":"design-review"|"audit_id"|"report_path"/);
        expect(genDesignOutsideVoices({skillName: "design-review", tier: null,
            runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin", hostName: "codex"})).toBe("");
    });

    test("generated hosts place the source check between baseline and triage only on Claude", () => {
        const claudeSkill = readFileSync(join(ROOT, "skills/design-review/SKILL.md"), "utf8");
        const claudeSection = readFileSync(join(ROOT, "skills/design-review/sections/audit-and-fix.md"), "utf8");
        const codexSkill = readFileSync(codexSkillPath("design-review"), "utf8");
        const baseline = "this `audit baseline-write` as the pre-fix record";
        const check = "### Independent Frontend Source Check";
        const triage = "Triage high, medium and polish";
        expect(claudeSkill.match(/^---\n([\s\S]*?)\n---/)?.[1]).toContain("\n  - Agent\n");
        expect(claudeSection.indexOf(baseline)).toBeGreaterThan(-1);
        expect(claudeSection.indexOf(check)).toBeGreaterThan(claudeSection.indexOf(baseline));
        expect(claudeSection.indexOf(triage)).toBeGreaterThan(claudeSection.indexOf(check));
        expect(codexSkill).toContain(baseline);
        expect(codexSkill).toContain(triage);
        expect(codexSkill).not.toContain(check);
        expect(codexSkill).not.toContain("write-design-outside-voices");
        expect(codexSkill).not.toContain("independent read-only frontend source check");
    });

    test("lite review emits one branch-only static record", () => {
        const commands = ledgerCommands(genDesignReviewLite("claude"), "design-review-lite");
        expect(commands).toHaveLength(1);
        const command = commands[0]!;
        expect(command).not.toContain('"plan":');
        for (const field of ["frontend_files", "findings", "mechanical_issues", "unresolved_visual_recommendations"]) {
            expect(command).toContain(`"${field}":`);
        }
        expect(command).not.toMatch(/"(?:ts|commit)":/);
        expect(command).not.toContain("audit_id");
        expect(command).not.toContain("report_path");
    });

    test("generated standalone command writes one independent-check row beside lite review", () => {
        const fx = fixture();
        const policy = genDesignOutsideVoices({skillName: "design-review", tier: null,
            runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin", hostName: "claude"});
        const outside = [...policy.matchAll(/```bash\n([\s\S]*?)\n```/g)]
            .map((match) => match[1]!)
            .find((block) => block.includes("write-design-outside-voices"))!;
        const lite = ledgerCommands(genDesignReviewLite("claude"), "design-review-lite")[0]!;
        const commands = [
            outside.replace("<clean|issues_found>", "clean").replace("<source>", "unavailable"),
            lite.replace("<clean|issues_found>", "clean").replace('"frontend_files":N', '"frontend_files":1').replace(/:N\b/g, ":0"),
        ];
        const env = {...process.env, HOME: fx.home, PARAX_PROJECT_SLUG: "repo", PARAX_STATE_ROOT: join(fx.home, ".parax"),
            TMPDIR: join(fx.home, "..", "tmp"), PARAX_ROOT: ROOT};
        const receipts = commands.map((source) => {
            expect(source).not.toMatch(/<[^>]+>|:N\b/);
            const result = Bun.spawnSync(["bash", "-c", source], {
                cwd: fx.repo,
                env,
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(result.exitCode, `${source}\n${result.stderr.toString()}`).toBe(0);
            return JSON.parse(result.stdout.toString());
        });

        const read = Bun.spawnSync(["bun", join(ROOT, "bin/parax-review-log.ts"), "read"], {
            cwd: fx.repo,
            env,
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(read.exitCode, read.stderr.toString()).toBe(0);
        const records = JSON.parse(read.stdout.toString().split("\n---HEAD---\n")[0]!) as Array<Record<string, unknown>>;
        for (const [index, receipt] of receipts.entries()) {
            expect(receipt.ledgerPath).toBe(join(fx.home, ".parax", "projects", "repo", "main-reviews.jsonl"));
            expect(receipt.records).toEqual([records[index]]);
        }
        expect(records.map((record) => record.type)).toEqual(["design-outside-voices", "design-review-lite"]);
        expect(records[0]).toMatchObject({status: "clean", source: "unavailable"});
        expect(records[0]).not.toHaveProperty("plan");
        expect(records[1]).toMatchObject({status: "clean", frontend_files: 1});
        expect(records[1]).not.toHaveProperty("plan");
    });
});
