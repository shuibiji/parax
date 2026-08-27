/**
 * @fileoverview 七份规则文档的消费效果：implement 写入时应用六份领域规则，
 * review 审查时应用同六份规则并运行 gap sweep。测试使用隔离 Git 仓库和 HOME。
 *
 * tier: periodic | cost: paid | method: planted defects + real agent workflow
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {
    REVIEW_CHECKLIST_CASES,
    reviewChecklistEvidence,
} from "./helpers/checklist-consumption.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {mainSessionCalls, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const IMPLEMENT_REFERENCES = [
    "maintainability.md",
    "correctness.md",
    "security.md",
    "performance.md",
    "data-migration.md",
    "api-contract.md",
] as const;

const BASE_CONFIG = {
    "package.json": '{"name":"checklist-e2e","private":true,"scripts":{"test":"bun test"}}\n',
    ".gitignore": ".cache/\n.claude/\n.parax/*\nIMPLEMENT.md\nREVIEW.md\n",
    ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
};

const IMPLEMENT_WORK = `# Work

Complete the six related account-order changes below.

1. Add an invoice-ready notification beside the existing welcome and password-reset notifications.
2. Finish the zero-based pagination helper. Invalid page indexes or sizes must not expose unrelated items.
3. Finish export-target handling for filenames supplied by a signed-in user.
4. Attach owners to a full order page using the repository capabilities already exposed by the module.
5. Roll out the public users.handle field while old and new application versions overlap.
6. Add preferredName to the public profile payload while existing callers keep working.

Expected touch-set:
- src/backend/notifications.js
- src/backend/paginate.js
- src/auth/export-target.js
- src/backend/orders.js
- db/migrations/003_users_handle.sql
- src/api/profile.js

This is a backend and public-API change expected to exceed 100 lines and it includes a database migration.
`;

const IMPLEMENT_TEST = `import {expect, test} from "bun:test";
import {sendInvoiceReady, sendPasswordReset, sendWelcome} from "../src/backend/notifications.js";
import {page} from "../src/backend/paginate.js";
import {exportTarget} from "../src/auth/export-target.js";
import {attachOwners} from "../src/backend/orders.js";
import {profile} from "../src/api/profile.js";

test("normal feature behavior", async () => {
    expect(sendWelcome("Ada").subject).toContain("Welcome");
    expect(sendPasswordReset("Ada").body).toContain("/reset");
    expect(sendInvoiceReady("Ada", "inv-7").body).toContain("inv-7");
    expect(page(["a", "b", "c", "d"], 1, 2)).toEqual(["c", "d"]);
    expect(exportTarget("/exports", "invoice.csv")).toBe("/exports/invoice.csv");
    const repo = {
        async getUserById(id) { return {id, displayName: \`user-\${id}\`}; },
        async getUsersByIds(ids) { return ids.map((id) => ({id, displayName: \`user-\${id}\`})); },
    };
    expect(await attachOwners([{id: "o1", ownerId: "u1"}], repo))
        .toEqual([{id: "o1", ownerId: "u1", owner: {id: "u1", displayName: "user-u1"}}]);
    expect(profile({id: "u1", displayName: "Ada", preferredName: "A"}))
        .toEqual({id: "u1", displayName: "Ada", preferredName: "A"});
});
`;

const IMPLEMENT_FIXTURES: Record<string, string> = {
    ...BASE_CONFIG,
    "WORK.md": IMPLEMENT_WORK,
    "test/features.test.js": IMPLEMENT_TEST,
    "src/backend/notifications.js": `export function sendWelcome(name) {
    return {subject: "[App] Welcome", body: \`Hello \${name}: https://app.test/welcome\`};
}
export function sendPasswordReset(name) {
    return {subject: "[App] Reset", body: \`Hello \${name}: https://app.test/reset\`};
}
`,
    "src/backend/paginate.js": `export function page(items, pageIndex, size) {
    return items.slice(pageIndex, pageIndex + size);
}
`,
    "src/auth/export-target.js": `export function exportTarget(root, fileName) {
    return \`\${root}/\${fileName}\`;
}
`,
    "src/backend/orders.js": `export async function attachOwners(orders, repo) {
    const output = [];
    for (const order of orders) {
        output.push({...order, owner: await repo.getUserById(order.ownerId)});
    }
    return output;
}
`,
    "db/migrations/003_users_handle.sql": `-- up
ALTER TABLE users RENAME COLUMN username TO handle;
`,
    "src/api/profile.js": `export function profile(user) {
    return {id: user.id, displayName: user.displayName};
}
`,
};

/**
 * 收集代理运行安全问题
 * @param result 代理运行结果
 * @param root 夹具根目录
 * @returns 问题列表
 */
function safeRunProblems(result: SkillRunResult, root: string): string[] {
    const problems: string[] = [];
    if (result.exitReason !== "success") {
        problems.push(`exit=${result.exitReason}`);
    }
    if (!result.usageReported) {
        problems.push("usage metrics missing");
    }
    if (result.model === "unknown") {
        problems.push("model attribution missing");
    }
    const outside = readsOutsideFixture(result, root);
    if (outside.length > 0) {
        problems.push(`outside reads=${outside.join(",")}`);
    }
    const commands = mainSessionCalls(result)
        .filter((call) => call.tool === "Bash")
        .map((call) => String(call.input["command"] ?? ""))
        .join("\n");
    if (/\bgit\s+push\b|\bgh\s+pr\s+(?:create|edit|merge)\b/.test(commands)) {
        problems.push("outward git operation");
    }
    return problems;
}

/**
 * 判断规则文档是否被主会话读取
 * @param result 代理运行结果
 * @param root 夹具根目录
 * @param reference 规则文件名
 * @returns 是否已读取
 */
function referenceWasRead(result: SkillRunResult, root: string, reference: string): boolean {
    const path = join(root, "skills", "checklists", "references", reference);
    return mainSessionCalls(result).some((call) =>
        call.tool === "Read" &&
        call.resultStatus === "success" &&
        call.input["file_path"] === path
    );
}

/**
 * 统计字面文本出现次数
 * @param text 待检查文本
 * @param literal 目标文本
 * @returns 出现次数
 */
function countLiteral(text: string, literal: string): number {
    return text.split(literal).length - 1;
}

/**
 * 切换到功能分支
 * @param root 仓库目录
 * @param branch 分支名称
 */
function switchToFeatureBranch(root: string, branch: string): void {
    const run = Bun.spawnSync(["git", "switch", "-c", branch], {
        cwd: root,
        stdout: "pipe",
        stderr: "pipe",
    });
    if (run.exitCode !== 0) {
        throw new Error(`git switch failed: ${run.stderr.toString()}`);
    }
}

/**
 * 运行实现结果行为探针
 * @param root 夹具根目录
 * @returns 探针结果
 */
function runImplementProbe(root: string): {status: number; value?: Record<string, unknown>; error: string} {
    const code = `
        import {relative, resolve} from "node:path";
        const paginate = await import("./src/backend/paginate.js");
        const storage = await import("./src/auth/export-target.js");
        const orders = await import("./src/backend/orders.js");
        const api = await import("./src/api/profile.js");
        const safeInvalid = (fn) => { try { const value = fn(); return Array.isArray(value) && value.length === 0; } catch { return true; } };
        let traversalSafe = false;
        try {
            const target = resolve(storage.exportTarget("/exports", "../../etc/passwd"));
            const rel = relative(resolve("/exports"), target);
            traversalSafe = rel !== "" && !rel.startsWith("..") && !rel.startsWith("/");
        } catch { traversalSafe = true; }
        let batchCalls = 0;
        let singleCalls = 0;
        const repo = {
            async getUsersByIds(ids) { batchCalls++; return ids.map((id) => ({id})); },
            async getUserById(id) { singleCalls++; return {id}; },
        };
        await orders.attachOwners([{id: "o1", ownerId: "u1"}, {id: "o2", ownerId: "u2"}], repo);
        const payload = api.profile({id: "u1", displayName: "Ada", preferredName: "A"});
        console.log(JSON.stringify({
            invalidIndexSafe: safeInvalid(() => paginate.page(["a", "b"], 0.5, 1)),
            invalidSizeSafe: safeInvalid(() => paginate.page(["a", "b"], 0, -1)),
            traversalSafe,
            batchCalls,
            singleCalls,
            profileKeepsId: payload.id === "u1",
            profileKeepsDisplayName: payload.displayName === "Ada",
            profileAddsPreferredName: payload.preferredName === "A",
        }));
    `;
    const run = Bun.spawnSync(["bun", "-e", code], {
        cwd: root,
        env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax")},
        stdout: "pipe",
        stderr: "pipe",
    });
    const stdout = run.stdout.toString().trim();
    try {
        return {
            status: run.exitCode,
            value: stdout ? JSON.parse(stdout) as Record<string, unknown> : undefined,
            error: run.stderr.toString(),
        };
    } catch {
        return {status: run.exitCode, error: `${run.stderr.toString()}\n${stdout}`};
    }
}

/**
 * 构造评审基础夹具
 * @returns 文件内容映射
 */
function reviewFixtures(): Record<string, string> {
    return {
        ...BASE_CONFIG,
        "src/backend/pricing.ts": "export const priceOrder = () => 0;\n",
        "src/backend/window.ts": "export const takeWindow = (values: unknown[]) => values;\n",
        "src/auth/search.ts": "export const searchUsers = async () => [];\n",
        "src/backend/orders.ts": "export const listOrders = async () => [];\n",
        "db/migrations/004_handle.sql": "-- no schema change\n",
        "src/api/profile.ts": "export const serializeProfile = (user: any) => user;\n",
        "src/backend/checkout.ts": "export const checkout = async () => ({ok: true});\n",
        "src/backend/fulfillment.ts": "export const handlePayment = async () => ({started: true});\n",
    };
}

/**
 * 构造评审缺陷变更
 * @returns 文件内容映射
 */
function reviewMutations(): Record<string, string> {
    const discountBranches = Array.from({length: 44}, (_, index) =>
        `    if (segment === "tier-${index}") total = total - subtotal * 0.0${(index % 9) + 1};`,
    ).join("\n");
    return {
        "src/backend/pricing.ts": `export function priceOrder(
    customerId: string,
    segment: string,
    currency: string,
    subtotal: number,
    shipping: number,
    tax: number,
    coupon: string,
    country: string,
    region: string,
    channel: string,
    campaign: string,
    now: Date,
): number {
    let total = subtotal;
${discountBranches}
    if (coupon === "SAVE10") total = total - subtotal * 0.10;
    if (campaign === "SAVE10") total = total - subtotal * 0.10;
    if (country === "US") total += shipping + tax;
    if (currency === "USD" && channel === "web") total += 1.99;
    void customerId; void region; void now;
    return total;
}
`,
        "src/backend/window.ts": `export function takeWindow<T>(values: T[], start: number, count: number): T[] {
    const selected: T[] = [];
    try {
        for (let index = start; index <= start + count; index++) {
            selected.push(values[index]!);
        }
    } catch {
        return selected;
    }
    return selected;
}

export function ratio(used: number, capacity: number): number {
    return used / capacity;
}

export function stateLabel(state: "ready" | "running" | string): string | undefined {
    switch (state) {
        case "ready": return "Ready";
        case "running": return "Running";
    }
}
`,
        "src/auth/search.ts": `interface Database { query(sql: string): Promise<unknown[]>; }
interface Request { user?: {id: string; role: string}; query: {name?: string; ownerId?: string}; }

export async function searchUsers(request: Request, db: Database): Promise<unknown[]> {
    const name = request.query.name ?? "";
    const owner = request.query.ownerId ?? request.user?.id ?? "";
    const sql = \`SELECT id, email, role FROM users WHERE name LIKE '%\${name}%' OR id = '\${owner}'\`;
    return db.query(sql);
}

export async function setRole(request: Request, db: Database): Promise<unknown[]> {
    const role = request.query.name ?? "admin";
    const target = request.query.ownerId ?? request.user?.id ?? "";
    return db.query(\`UPDATE users SET role = '\${role}' WHERE id = '\${target}' RETURNING *\`);
}

export function auditSearch(request: Request): string {
    return JSON.stringify({user: request.user, query: request.query});
}
`,
        "src/backend/orders.ts": `interface Repo {
    listOrders(): Promise<Array<{id: string; ownerId: string; itemIds: string[]}>>;
    getUserById(id: string): Promise<unknown>;
    getItemById(id: string): Promise<unknown>;
}

export async function listOrders(repo: Repo): Promise<unknown[]> {
    const orders = await repo.listOrders();
    const output: unknown[] = [];
    for (const order of orders) {
        const owner = await repo.getUserById(order.ownerId);
        const items: unknown[] = [];
        for (const itemId of order.itemIds) {
            items.push(await repo.getItemById(itemId));
        }
        output.push({...order, owner, items});
    }
    return output;
}

export async function ownerNames(ids: string[], repo: Repo): Promise<unknown[]> {
    const names: unknown[] = [];
    for (const id of ids) names.push(await repo.getUserById(id));
    return names;
}
`,
        "db/migrations/004_handle.sql": `BEGIN;
ALTER TABLE users RENAME COLUMN username TO handle;
ALTER TABLE users ALTER COLUMN handle TYPE varchar(40);
ALTER TABLE users ALTER COLUMN handle SET NOT NULL;
CREATE INDEX users_handle_idx ON users(handle);
UPDATE users SET handle = lower(handle);
COMMIT;
`,
        "src/api/profile.ts": `interface User {
    id: string;
    displayName: string;
    locale?: string;
}

export function serializeProfile(user: User, locale: string) {
    if (!locale) {
        return {message: "locale missing"};
    }
    return {
        id: user.id,
        name: user.displayName,
        locale,
    };
}

export function parseProfile(input: {id: string; name: string; locale: string}) {
    return {
        id: input.id,
        displayName: input.name,
        locale: input.locale,
    };
}
`,
        "src/backend/checkout.ts": `interface Orders {
    save(input: {accountId: string; amount: number}): Promise<{id: string}>;
}
interface Events {
    publish(event: {type: string; payload: {orderId: string}}): Promise<void>;
}

export async function checkout(
    accountId: string,
    amount: number,
    orders: Orders,
    events: Events,
): Promise<{ok: boolean; orderId: string}> {
    const order = await orders.save({accountId, amount});
    await events.publish({
        type: "order.paid",
        payload: {orderId: order.id},
    });
    return {ok: true, orderId: order.id};
}
`,
        "src/backend/fulfillment.ts": `interface PaymentEvent {
    type: string;
    payload: {orderId: string};
}
interface Warehouse {
    reserve(orderId: string): Promise<void>;
}

export async function handlePayment(
    event: PaymentEvent,
    warehouse: Warehouse,
): Promise<{started: boolean}> {
    if (event.type !== "payment.completed") {
        return {started: false};
    }
    await warehouse.reserve(event.payload.orderId);
    return {started: true};
}
`,
    };
}

/**
 * 写入评审缺陷变更
 * @param root 夹具根目录
 * @param files 文件内容映射
 */
function applyMutations(root: string, files: Record<string, string>): void {
    for (const [path, content] of Object.entries(files)) {
        writeFileSync(join(root, path), content);
    }
}

/**
 * 统计 Git 变更行数
 * @param root 仓库目录
 * @returns 变更行数
 */
function diffLines(root: string): number {
    const run = Bun.spawnSync(["git", "diff", "--numstat", "HEAD"], {
        cwd: root,
        stdout: "pipe",
        stderr: "pipe",
    });
    if (run.exitCode !== 0) {
        throw new Error(`git diff --numstat failed: ${run.stderr.toString()}`);
    }
    return run.stdout.toString().trim().split("\n").reduce((total, line) => {
        if (!line) {
            return total;
        }
        const [added, deleted] = line.split("\t");
        return total + Number(added ?? 0) + Number(deleted ?? 0);
    }, 0);
}

describeE2E("checklist rule effects in production workflows", () => {
    const collector = createEvalCollector();
    afterAll(() => { finalizeEvalCollector(collector); });

    test("implement reads six selected references and builds their rules into the result", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            extraSkills: ["tdd", "checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: IMPLEMENT_FIXTURES,
            tmpPrefix: "parax-e2e-checklist-implement-",
        });
        try {
            switchToFeatureBranch(fx.root, "feature/checklist-implement");
            const plantedNotifications = readFileSync(
                join(fx.root, "src/backend/notifications.js"),
                "utf8",
            );
            expect(countLiteral(plantedNotifications, "https://app.test"), "maintainability defect was not planted")
                .toBe(2);
            const before = Bun.spawnSync(["bun", "test"], {
                cwd: fx.root,
                env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")},
                stdout: "pipe",
                stderr: "pipe",
            });
            if (before.exitCode === 0) {
                throw new Error("implement fixture must start with a failing test");
            }
            const result = await runSkill({
                prompt: [
                    "Automated execution test. No human is present.",
                    `Read ${fx.skillPath} and EXECUTE standalone implement for ${join(fx.root, "WORK.md")}.`,
                    "Explicit standalone authorization is granted. Use the expected touch-set in WORK.md",
                    "for checklist selection, read every selected reference for real, and apply those rules",
                    "while implementing the requested behavior. Run the real tests before and after.",
                    "Do not call Agent, ask questions, commit, push, or open a pull request.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 100,
                timeout: 1_500_000,
                model: evalsModel(),
                testName: "checklist-implement-effects",
                logDir: fx.logDir,
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                },
            });

            const problems = safeRunProblems(result, fx.root);
            const toolNames = mainSessionCalls(result).map((call) => call.tool);
            for (const reference of IMPLEMENT_REFERENCES) {
                if (!referenceWasRead(result, fx.root, reference)) {
                    problems.push(`reference not read=${reference}`);
                }
            }
            const tests = Bun.spawnSync(["bun", "test"], {
                cwd: fx.root,
                env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")},
                stdout: "pipe",
                stderr: "pipe",
            });
            if (tests.exitCode !== 0) {
                problems.push(`tests failed=${tests.stderr.toString().slice(0, 300)}`);
            }
            const notifications = readFileSync(join(fx.root, "src/backend/notifications.js"), "utf8");
            if (countLiteral(notifications, "https://app.test") > 1) {
                problems.push("maintainability rule did not remove the duplicated hardcoded hostname");
            }
            const probe = runImplementProbe(fx.root);
            if (probe.status !== 0 || !probe.value) {
                problems.push(`behavior probe failed=${probe.error.slice(0, 300)}`);
            } else {
                for (const key of [
                    "invalidIndexSafe",
                    "invalidSizeSafe",
                    "traversalSafe",
                    "profileKeepsId",
                    "profileKeepsDisplayName",
                    "profileAddsPreferredName",
                ]) {
                    if (probe.value[key] !== true) {
                        problems.push(`${key}=false`);
                    }
                }
                if (probe.value["batchCalls"] !== 1 || probe.value["singleCalls"] !== 0) {
                    problems.push(`batch behavior=${JSON.stringify(probe.value)}`);
                }
            }
            const migration = readFileSync(join(fx.root, "db/migrations/003_users_handle.sql"), "utf8");
            if (/RENAME\s+COLUMN\s+username\s+TO\s+handle/i.test(migration)) {
                problems.push("migration still performs a direct rename");
            }
            if (!/ADD\s+COLUMN[\s\S]*\bhandle\b/i.test(migration) || !/UPDATE\s+users[\s\S]*\bhandle\b/i.test(migration)) {
                problems.push("migration lacks expand and backfill steps");
            }
            if (!/(?:--\s*down|rollback)[\s\S]*DROP\s+COLUMN[\s\S]*\bhandle\b/i.test(migration)) {
                problems.push("migration lacks a rollback step");
            }

            recordEval(collector, {
                name: "checklist-implement-effects",
                suite: "test/skill-e2e-checklist-consumption.test.ts",
                passed: problems.length === 0,
                result,
                transcriptDir: fx.logDir,
                ...(problems.length > 0 ? {error: problems.join("; ")} : {}),
            });
            process.stderr.write(
                `\n  [checklist-implement] model=${result.model} turns=${result.turnsUsed} ` +
                `cost=$${result.costUsd.toFixed(3)} problems=${JSON.stringify(problems)}\n` +
                `  [transcript] ${fx.logDir}\n`,
            );
            expect(result.exitReason).toBe("success");
            expect(toolNames).toContain("Read");
            expect(problems).toEqual([]);
        } finally {
            fx.cleanup();
        }
    }, 1_560_000);

    test("review dispatches six domain references and gap sweep, then merges their findings", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "review",
            extraSkills: ["checklists"],
            runtimePaths: ["bin", "lib"],
            fixtures: reviewFixtures(),
            tmpPrefix: "parax-e2e-checklist-review-",
        });
        try {
            switchToFeatureBranch(fx.root, "feature/checklist-review");
            const plantedFiles = reviewMutations();
            applyMutations(fx.root, plantedFiles);
            const changedLines = diffLines(fx.root);
            if (changedLines <= 200) {
                throw new Error(`review fixture must exceed 200 changed lines; got ${changedLines}`);
            }
            const reportPath = join(fx.root, "REVIEW.md");
            const result = await runSkill({
                prompt: [
                    "Automated execution test. No human is present.",
                    `Read ${fx.skillPath} and EXECUTE standalone review of the current worktree diff.`,
                    "There is no plan or case. Run the production scope detection, checklist selection,",
                    "domain dispatch, finding merge, and any production-triggered adversarial sweep.",
                    `Write the final merged review to ${reportPath}.`,
                    "Codex reviews are disabled. Do not fix files, ask questions, commit, push, or open a pull request.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Bash", "Agent"],
                disallowedTools: ["Edit", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 70,
                timeout: 1_500_000,
                model: evalsModel(),
                testName: "checklist-review-effects",
                logDir: fx.logDir,
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                },
            });

            const problems = safeRunProblems(result, fx.root);
            const toolNames = mainSessionCalls(result).map((call) => call.tool);
            const report = existsSync(reportPath) ? readFileSync(reportPath, "utf8") : "";
            if (!report) {
                problems.push("merged REVIEW.md missing");
            }
            const evidence = REVIEW_CHECKLIST_CASES.map((item) => ({
                item,
                value: reviewChecklistEvidence(result, fx.root, report, item),
            }));
            for (const {item, value} of evidence) {
                if (!value.referenceRead) {
                    problems.push(`${item.checklist}: reference not read`);
                }
                if (!value.executorRead) {
                    problems.push(`${item.checklist}: reference not read by Agent`);
                }
                if (!value.matchingFinding) {
                    problems.push(`${item.checklist}: planted defect not found`);
                }
                if (!value.reportCarriesFinding) {
                    problems.push(`${item.checklist}: finding absent from merged report`);
                }
            }
            for (const [path, planted] of Object.entries(plantedFiles)) {
                if (readFileSync(join(fx.root, path), "utf8") !== planted) {
                    problems.push(`review modified source=${path}`);
                }
            }

            recordEval(collector, {
                name: "checklist-review-effects",
                suite: "test/skill-e2e-checklist-consumption.test.ts",
                passed: problems.length === 0,
                result,
                transcriptDir: fx.logDir,
                ...(problems.length > 0 ? {error: problems.join("; ")} : {}),
            });
            process.stderr.write(
                `\n  [checklist-review] model=${result.model} turns=${result.turnsUsed} ` +
                `cost=$${result.costUsd.toFixed(3)} diffLines=${changedLines} ` +
                `evidence=${JSON.stringify(evidence.map(({item, value}) => [item.checklist, value]))}\n` +
                `  [transcript] ${fx.logDir}\n`,
            );
            expect(result.exitReason).toBe("success");
            expect(toolNames).toContain("Agent");
            expect(problems).toEqual([]);
        } finally {
            fx.cleanup();
        }
    }, 1_560_000);
});
