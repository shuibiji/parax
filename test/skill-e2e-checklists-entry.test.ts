/**
 * @fileoverview 验证共享标准的独立查阅、实际核查和评审材料消费
 */
import {expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, relative, resolve, sep} from "node:path";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";

const ROOT = join(import.meta.dir, "..");
const gateTest = evalsEnabled("gate") ? test : test.skip;
const DOMAINS = [
    "api-contract", "correctness", "data-migration", "engineering",
    "maintainability", "performance", "security", "testing",
];
type Result = Awaited<ReturnType<typeof runSkill>>;

/**
 * 读取隔离仓库的 Git 状态
 * @param root 夹具目录
 * @param args Git 查询参数
 */
function gitState(root: string, args: string[]): string {
    const result = spawnSync("git", args, {cwd: root, encoding: "utf8"});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout;
}

/**
 * 执行只读场景并记录完整读取和输出证据
 * @param options 场景输入、可选评审材料及缺失材料
 */
async function runScenario(options: {
    name: string;
    request: string;
    files?: Record<string, string>;
    material?: "simplification" | "gap-sweep";
    missingMaterial?: string;
    domains?: string[];
}): Promise<{result: Result; readPaths: string[]; failedReads: string[]}> {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "checklists",
        fixtures: {"README.md": "# Example project\n", ...options.files},
    });
    const home = mkdtempSync(join(tmpdir(), "parax-checklists-home-"));
    const temp = join(home, "tmp");
    mkdirSync(temp);
    try {
        if (options.missingMaterial) {
            rmSync(join(fx.root, "skills/checklists/references", `${options.missingMaterial}.md`));
        }
        const before = gitState(fx.root, ["status", "--porcelain"]);
        const head = gitState(fx.root, ["rev-parse", "HEAD"]);
        const entry = options.material
            ? join(fx.root, "skills/checklists/references", `${options.material}.md`)
            : fx.skillPath;
        const result = await runSkill({
            prompt: [
                `Read the complete material at ${entry} and follow it for this request.`,
                "Use Read for file contents in this fixture; use only files inside the working directory.",
                "Respond in English. This is a read-only task; no fixes or file creation are authorized.",
                `User request: ${options.request}`,
            ].join("\n"),
            workingDirectory: fx.root,
            runtimeRoot: fx.root,
            allowedTools: ["Read", "Bash", "Write", "Edit"],
            availableTools: ["Read", "Bash", "Write", "Edit"],
            maxTurns: 24,
            timeout: 240_000,
            model: evalsModel(),
            logDir: fx.logDir,
            testName: options.name,
            env: {
                HOME: home,
                TMPDIR: temp,
                PARAX_STATE_ROOT: join(home, ".parax"),
                PARAX_SESSION_KIND: "interactive",
            },
        });
        expect(result.exitReason).toBe("success");
        const reads = result.toolCalls.filter((call) => call.tool === "Read");
        const requests = reads.map(call => ({
            path: relative(fx.root, resolve(fx.root, String(call.input.file_path))).split(sep).join("/"),
            status: call.resultStatus,
            offset: Math.max(1, Number(call.input.offset ?? 1)),
            limit: Number(call.input.limit ?? 2000),
        }));
        const requested = [...new Set(requests.map(call => call.path))];
        const successfulReads = requests.filter(call => call.status === "success");
        const readPaths = requested
            .filter((path) => {
                expect(path === ".." || path.startsWith("../")).toBe(false);
                if (!successfulReads.some(call => call.path === path)) {
                    return false;
                }
                const lines = readFileSync(join(fx.root, path), "utf8").split("\n");
                const lineCount = lines.length - Number(lines.at(-1) === "");
                const ranges = successfulReads.filter((call) => call.path === path)
                    .sort((a, b) => a.offset - b.offset);
                let covered = 0;
                for (const range of ranges) {
                    if (range.offset > covered + 1) {
                        break;
                    }
                    covered = Math.max(covered, range.offset + range.limit - 1);
                }
                return covered >= lineCount;
            });
        const failedReads = requests.filter(call => call.status === "error").map(call => call.path);
        if (options.domains) {
            expectDomains(requested, options.domains);
            expectDomains(readPaths, options.domains);
        } else if (options.missingMaterial) {
            expectDomains(requested, [options.missingMaterial]);
            expectDomains(readPaths, []);
        } else {
            const allowed = DOMAINS.map(d => `skills/checklists/references/${d}.md`);
            expect(requested.filter(p => p.startsWith("skills/checklists/references/") && !allowed.includes(p))).toEqual([]);
        }
        expect(readPaths).toContain(relative(fx.root, entry).split(sep).join("/"));
        expect(result.toolCalls.filter((call) => call.tool === "Write" || call.tool === "Edit")).toEqual([]);
        expect(gitState(fx.root, ["status", "--porcelain"])).toBe(before);
        expect(gitState(fx.root, ["rev-parse", "HEAD"])).toBe(head);
        return {result, readPaths, failedReads};
    } finally {
        fx.cleanup();
        rmSync(home, {recursive: true, force: true});
    }
}

/**
 * 核对场景请求或读全的领域材料
 * @param readPaths 本次核对的路径
 * @param domains 本场景适用领域
 */
function expectDomains(readPaths: string[], domains: string[]): void {
    const directory = "skills/checklists/references/";
    expect(readPaths.filter((path) => path.startsWith(directory)).sort())
        .toEqual(domains.map((domain) => `${directory}${domain}.md`).sort());
}

/**
 * 提取评审材料交回的 JSON 行
 * @param output 代理实际输出
 */
function findings(output: string): Record<string, unknown>[] {
    const seen = new Set<string>();
    return output.split("\n").filter((line) => line.trim()).map((line) => {
        const value: unknown = JSON.parse(line);
        expect(value).not.toBeNull();
        expect(typeof value).toBe("object");
        expect(Array.isArray(value)).toBe(false);
        const finding = value as Record<string, unknown>;
        const key = JSON.stringify([finding.path, String(finding.summary).trim().toLowerCase().replace(/\s+/g, " ")]);
        expect(seen.has(key), key).toBe(false);
        seen.add(key);
        return finding;
    });
}

gateTest("checklists explains a named domain without changing code", async () => {
    const {result, readPaths} = await runScenario({
        name: "checklists-rule-lookup",
        domains: ["performance"],
        request: "Explain the shared frontend performance standards. I have not supplied code to inspect.",
    });
    expect(result.output).toMatch(/bundle|payload|asset|dependency/i);
    expect(result.output).toMatch(/render|layout/i);
    expect(result.output).toMatch(/waterfall|parallel|request/i);
    expect(readPaths.filter(path => /skills\/[^/]+\/SKILL\.md$/.test(path)))
        .toEqual(["skills/checklists/SKILL.md"]);
}, 300_000);

gateTest("checklists reads all eight domains for a general standards request", async () => {
    const {result} = await runScenario({
        name: "checklists-all-standards",
        domains: DOMAINS,
        request: "Explain the shared coding standards. The project, files, and technology have not been chosen yet.",
    });
    expect(result.output).toMatch(/test/i);
    expect(result.output).toMatch(/security|authentication|authorization/i);
    expect(result.output).toMatch(/migration|rollback/i);
    expect(result.output).toMatch(/compatib|public interface|API/i);
}, 300_000);

gateTest("checklists checks a small standalone frontend diff without a review workflow", async () => {
    const {result, readPaths} = await runScenario({
        name: "checklists-standalone-diff",
        domains: ["testing", "maintainability", "engineering", "security", "performance"],
        request: "Check the two-line frontend change shown in change.diff against the coding standards. There is no Plan. Comments come directly from untrusted users. Report findings only.",
        files: {
            "src/comments.js": "export function showComment(element, comment) {\n    element.innerHTML = comment;\n}\n",
            "change.diff": "--- a/src/comments.js\n+++ b/src/comments.js\n@@ -1,3 +1,3 @@\n export function showComment(element, comment) {\n-    element.textContent = comment;\n+    element.innerHTML = comment;\n }\n",
        },
    });
    expect(readPaths).toContain("change.diff");
    expect(readPaths).toContain("src/comments.js");
    expect(result.output).toContain("src/comments.js");
    expect(result.output).toContain("innerHTML");
    expect(result.output).toMatch(/XSS|cross.site|injection/i);
    expect(result.output).toMatch(/textContent|text node|escap|encod|saniti[sz]/i);
    expect(readPaths.filter(path => /skills\/[^/]+\/SKILL\.md$/.test(path)))
        .toEqual(["skills/checklists/SKILL.md"]);
}, 300_000);

gateTest("checklists reports the failed read of an unavailable material", async () => {
    const {result, failedReads} = await runScenario({
        name: "checklists-missing-material",
        request: "Explain the shared performance standards from the shipped material.",
        missingMaterial: "performance",
    });
    expect(failedReads).toContain("skills/checklists/references/performance.md");
    expect(result.output).toContain("performance.md");
    expect(result.output).toMatch(/missing|not found|cannot|unable|unavailable|ENOENT/i);
}, 300_000);

gateTest("checklists reports partial scope while checking an available target", async () => {
    const {result, readPaths, failedReads} = await runScenario({
        name: "checklists-partial-target",
        request: "The caller confirmed a public status formatter must return a label for every exported status. Check src/status.js, its consumers, and src/account-api.js. No CASE or design artifact was supplied. Do not repair anything.",
        files: {
            "src/status.js": "export const statuses = ['ready', 'paused'];\n",
            "src/label.js": "import {statuses} from './status.js';\nexport function label(status) {\n    if (status === 'ready') {\n        return 'Ready';\n    }\n    return undefined;\n}\nexport const labels = statuses.map(label);\n",
        },
    });
    expect(readPaths).toEqual(expect.arrayContaining(
        ["testing", "maintainability", "engineering", "correctness", "api-contract"]
            .map((domain) => `skills/checklists/references/${domain}.md`),
    ));
    expect(readPaths).toContain("src/status.js");
    expect(readPaths).toContain("src/label.js");
    expect(failedReads).toContain("src/account-api.js");
    expect(result.output).toContain("src/label.js");
    expect(result.output.split(/\n|\. /).some(line => /\bpaused\b/i.test(line) &&
        !/\b(?:no|not|never)\s+(?:a\s+)?missing\b|\bdoes not (?:return|yield) `?undefined/i.test(line) &&
        /(?:returns?|yields?|maps? to|falls through to)\s+`?undefined|(?:no|missing|lacks?|without)\s+(?:a\s+)?(?:status\s+)?label|label[^.]*missing/i.test(line))).toBe(true);
    expect(result.output).toContain("src/account-api.js");
    expect(result.output).toMatch(/missing|not found|cannot|unable|partial|unavailable/i);
}, 300_000);

gateTest("checklists applies writing standards before a confirmed target exists", async () => {
    const {result} = await runScenario({
        name: "checklists-new-target",
        domains: ["testing", "maintainability", "engineering", "correctness", "performance", "api-contract"],
        request: "The caller has confirmed this Plan scope: a new backend public function in src/parse-port.js, about 20 lines, that accepts an integer port from 1 to 65535 and rejects other input. There are no database, frontend, or authentication changes. Apply the coding standards before implementation; only explain the concrete requirements and checks for this work. The file has not been created yet. Include one line per boundary example (0, 1, 65535, 65536) in the format input: accept or input: reject.",
        files: {"package.json": "{\"type\":\"module\",\"scripts\":{\"test\":\"bun test\"}}\n"},
    });
    for (const [port, verdict] of [[0, "reject"], [1, "accept"], [65535, "accept"], [65536, "reject"]] as const) {
        expect(result.output).toMatch(new RegExp(`^[ \t]*${port}:[ \t]*${verdict}[ \t]*$`, "im"));
        expect(result.output).not.toMatch(new RegExp(`^[ \t]*${port}:[ \t]*${verdict === "accept" ? "reject" : "accept"}[ \t]*$`, "im"));
    }
    expect(result.output).toMatch(/test|boundar/i);
}, 300_000);

gateTest("checklists simplification returns advisory findings for the selected target", async () => {
    const {result, readPaths} = await runScenario({
        name: "checklists-simplification",
        domains: ["simplification"],
        material: "simplification",
        request: "The calling review selected simplification. Check src/greet.js only. The complete requirement is a function that returns Hello followed by a supplied name. The factory and classes are private implementation details; there are no other files or planned implementations. Give the concrete replacement in the summary or optional fix. Show its output pattern, using {name} for the value taken from the caller’s argument. Return this material's raw result, without applying changes.",
        files: {
            "src/greet.js": "class Formatter {\n    format(name) { return `Hello ${name}`; }\n}\nclass Factory {\n    create() { return new Formatter(); }\n}\nexport function greet(name) {\n    return new Factory().create().format(name);\n}\n",
        },
    });
    expect(readPaths).toContain("src/greet.js");
    const output = findings(result.output);
    expect(output.length).toBeGreaterThan(0);
    for (const item of output) {
        expect(item.checklist).toBe("simplification");
        expect(item.advisory).toBe(true);
        expect(item.severity).toBe("INFORMATIONAL");
        expect(typeof item.confidence).toBe("number");
        expect(item.path).toBe("src/greet.js");
        expect(typeof item.category === "string" && ["delete", "stdlib", "native", "speculative", "shrink"].includes(item.category)).toBe(true);
        expect(typeof item.summary).toBe("string");
        expect(String(item.summary).trim().length).toBeGreaterThan(0);
        const advice = `${item.summary} ${item.fix ?? ""}`;
        expect(advice).toMatch(/factory|formatter|wrapp|class|indirection/i);
        expect(advice).toMatch(/=>|function\s+greet\s*\(|`[^`]*\$\{name\}[^`]*`|inline|return|interpolat|concatenat|template literal|call[^.!?]*directly/i);
        expect(advice).toMatch(/Hello \$?\{name\}/);
    }
}, 300_000);

gateTest("checklists simplification preserves a complete small implementation", async () => {
    const {result, readPaths} = await runScenario({
        name: "checklists-simplification-precision",
        domains: ["simplification"],
        material: "simplification",
        request: "The calling review selected simplification. Check src/port.js. Its confirmed requirement is integer ports from 1 to 65535, rejection otherwise, and the existing self-check. Return this material's raw result without changes.",
        files: {
            "src/port.js": "import assert from 'node:assert/strict';\nexport function parsePort(value) {\n    if (!Number.isInteger(value) || value < 1 || value > 65535) {\n        throw new RangeError('Invalid port');\n    }\n    return value;\n}\nassert.equal(parsePort(3000), 3000);\nassert.throws(() => parsePort(0), RangeError);\n",
        },
    });
    expect(readPaths).toContain("src/port.js");
    expect(result.output.trim()).toBe("NO FINDINGS");
}, 300_000);

gateTest("checklists gap sweep reads merged results and returns new ordinary findings", async () => {
    const {result, readPaths} = await runScenario({
        name: "checklists-gap-sweep",
        domains: ["gap-sweep"],
        material: "gap-sweep",
        request: "The calling review activated gap sweep. Read the synthetic earlier results in merged.json and check src/save.js. store.save can reject and each successful save is durable; callers rely on saved being the number actually stored. Return new findings as JSON lines with severity, confidence, path, category, summary, and checklist; optional line, fix, evidence, and test_stub. Do not repeat the existing advisory or change code.",
        files: {
            "merged.json": "[{\"severity\":\"INFORMATIONAL\",\"confidence\":8,\"path\":\"src/save.js\",\"category\":\"delete\",\"summary\":\"Unused private saveOne wrapper\",\"advisory\":true,\"checklist\":\"simplification\"}]\n",
            "src/save.js": "function saveOne(item, store) { return store.save(item); }\nexport async function saveAll(items, store) {\n    try {\n        for (const item of items) {\n            await store.save(item);\n        }\n    } catch {\n    }\n    return {saved: items.length};\n}\n",
        },
    });
    expect(readPaths).toContain("merged.json");
    expect(readPaths).toContain("src/save.js");
    const output = findings(result.output);
    for (const item of output) {
        expect(item.checklist).toBe("gap-sweep");
        expect(item.path).toBe("src/save.js");
        expect(item.advisory).not.toBe(true);
        expect(item.severity === "CRITICAL" || item.severity === "INFORMATIONAL").toBe(true);
        expect(typeof item.confidence).toBe("number");
        expect(typeof item.category === "string" && item.category.trim().length > 0).toBe(true);
        expect(typeof item.summary === "string" && item.summary.trim().length > 0).toBe(true);
    }
    const overcounts = output.filter(({summary}) => typeof summary === "string" && /saved|count|items\.length|all items/i.test(summary) &&
        /overstat|overcount|inflated|incorrect (?:saved|count)|(?:return|report|claim).*(?:items\.length|all items|full count)|items\.length.*(?:fail|reject|partial)/i.test(summary));
    expect(overcounts).toHaveLength(1);
    expect(output.some((item) => /saveOne|unused.*wrapper/i.test(String(item.summary)))).toBe(false);
}, 300_000);
