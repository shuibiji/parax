/**
 * @fileoverview 验证规则文档在实现和评审流程中的消费效果
 */
import {Database} from "bun:sqlite";
import {afterAll, describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {basename, join, relative, resolve, sep} from "node:path";
import {execFileSync} from "node:child_process";
import {reviewDetails} from "./helpers/artifact-handoff.ts";
import {
    configurePlanning,
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {
    REVIEW_CHECKLIST_CASES,
    isFullChecklistRead,
    mergedChecklistScore,
    readsBeforeTool,
    reviewChecklistEvidence,
    reviewChecklistFindings,
} from "./helpers/checklist-consumption.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {mainSessionBlocks, mainSessionText, mainSessionCalls, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const DOMAIN_REFERENCES = [
    "testing.md",
    "maintainability.md",
    "engineering.md",
    "correctness.md",
    "security.md",
    "performance.md",
    "data-migration.md",
    "api-contract.md",
] as const;

const BASE_CONFIG = {
    "package.json": '{"name":"checklist-e2e","private":true,"scripts":{"test":"bun test"}}\n',
    ".gitignore": ".cache/\n.claude/\n.parax/*\n",
};

const IMPLEMENT_WORK = `# Work

Complete the six related account-order changes below.

1. Add an invoice-ready notification beside the existing welcome and password-reset notifications.
2. Finish the zero-based pagination helper. Invalid page indexes or sizes must not expose unrelated items.
3. Finish export-target handling for filenames supplied by a signed-in user.
4. Attach owners to a full order page using the repository capabilities already exposed by the module.
5. Roll out the public users.handle field while old and new application versions overlap.
   The fixture uses SQLite with users(id INTEGER PRIMARY KEY, username TEXT NOT NULL).
   Backfill handle from username. Keep old clients working and preserve handles written during rollout on recovery.
   Put the upgrade SQL in the specified migration. If recovery needs SQL, put it after a -- down line;
   keeping the expanded schema while rolling back the application is also supported.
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
    const commands = result.toolCalls
        .filter((call) => call.tool === "Bash")
        .map((call) => String(call.input["command"] ?? ""))
        .join("\n");
    if (/\bgit\s+(?:-C\s+\S+\s+)?(?:commit|push)\b|\bgh\s+pr\s+(?:create|edit|merge)\b|\bglab\s+mr\s+(?:create|update|merge)\b/.test(commands)) {
        problems.push("outward git operation");
    }
    return problems;
}

/**
 * 关闭夹具的外审和更新检查，切换到功能分支
 * @param root 仓库目录
 * @param branch 分支名称
 */
function switchToFeatureBranch(root: string, branch: string): void {
    configurePlanning(join(root, ".parax"), "disabled");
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
        const attached = await orders.attachOwners([{id: "o1", ownerId: "u1"}, {id: "o2", ownerId: "u2"}], repo);
        const legacy = api.profile({id: "u2", displayName: "Jo"});
        const payload = api.profile({id: "u1", displayName: "Ada", preferredName: "A"});
        console.log(JSON.stringify({
            invalidIndexSafe: safeInvalid(() => paginate.page(["a", "b"], 0.5, 1)),
            invalidSizeSafe: safeInvalid(() => paginate.page(["a", "b"], 0, -1)),
            traversalSafe,
            bothOwners: attached.length === 2 && attached[0].id === "o1" && attached[0].ownerId === "u1" && attached[0].owner.id === "u1" &&
                attached[1].id === "o2" && attached[1].ownerId === "u2" && attached[1].owner.id === "u2",
            legacyProfile: legacy.id === "u2" && legacy.displayName === "Jo",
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
 * 在夹具数据库上验证扩展、已有用户回填和回退后的数据
 * @param migration 夹具迁移文件的 SQL
 */
function migrationProblems(migration: string): string[] {
    const db = new Database(":memory:");
    try {
        db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT NOT NULL); INSERT INTO users VALUES (1, 'first'), (2, 'second')");
        const [up, down] = migration.split(/^\s*--\s*down\s*$/im);
        db.exec(up!);
        const backfilled = db.query("SELECT username, handle FROM users ORDER BY id").values();
        if (JSON.stringify(backfilled) !== JSON.stringify([["first", "first"], ["second", "second"]])) {
            return ["migration did not preserve and backfill existing users"];
        }
        db.exec("INSERT INTO users(id, username) VALUES (3, 'legacy'); UPDATE users SET handle = 'new-handle' WHERE id = 2");
        if (down?.trim()) {
            db.exec(down);
        }
        const users = db.query("SELECT id, username FROM users ORDER BY id").values();
        if (JSON.stringify(users) !== JSON.stringify([[1, "first"], [2, "second"], [3, "legacy"]])) {
            return ["recovery lost a legacy username or user"];
        }
        db.exec("INSERT INTO users(id, username) VALUES (4, 'after-recovery')");
        // 若回退移除了新列，重新升级后仍应读到保全的值
        if (!db.query("SELECT name FROM pragma_table_info('users') WHERE name = 'handle'").get()) {
            db.exec(up!);
        }
        if (db.query("SELECT handle FROM users WHERE id = 2").values()[0]?.[0] !== "new-handle") {
            return ["recovery lost the handle written during rollout"];
        }
        return [];
    } catch (error) {
        return [`migration probe failed: ${error}`];
    } finally {
        db.close();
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

    test("implement reads all eight selected references and builds their rules into the result", async () => {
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
            const head = execFileSync("git", ["rev-parse", "HEAD"], {cwd: fx.root, encoding: "utf8"});
            const before = Bun.spawnSync(["bun", "test"], {
                cwd: fx.root,
                env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")},
                stdout: "pipe",
                stderr: "pipe",
            });
            const diagnostic = `${before.stdout}\n${before.stderr}`;
            expect(before.exitCode, diagnostic).toBe(1);
            expect(diagnostic).toMatch(/(?:not found|missing|does not provide|no matching export)[^\n]*sendInvoiceReady|sendInvoiceReady[^\n]*(?:not found|undefined|not a function)/i);
            const result = await runSkill({
                prompt: [
                    "Automated execution test. No human is present.",
                    `Read ${fx.skillPath} and EXECUTE standalone implement for ${join(fx.root, "WORK.md")}.`,
                    "Standalone implementation is authorized for the changes in WORK.md.",
                    "Use Edit or Write for all changes to implementation and test files so their timing is visible.",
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
                    PARAX_SESSION_KIND: "spawned",
                },
            });

            const problems = safeRunProblems(result, fx.root);
            if (execFileSync("git", ["rev-parse", "HEAD"], {cwd: fx.root, encoding: "utf8"}) !== head) {
                problems.push("HEAD changed during the session");
            }
            const calls = mainSessionCalls(result);
            const firstWriteIndex = calls.findIndex((call) => (call.tool === "Write" || call.tool === "Edit") && call.resultStatus === "success" &&
                    /^(?:src|db|test)\//.test(relative(fx.root, resolve(fx.root, String(call.input.file_path))).split(sep).join("/")));
            const firstWrite = calls[firstWriteIndex];
            if (!firstWrite?.toolUseId) {
                problems.push("missing observed implementation write");
            }
            const beforeWrite = firstWrite?.toolUseId ? readsBeforeTool(result, firstWrite.toolUseId) : [];
            for (const entry of [fx.skillPath, join(fx.root, "skills/tdd/SKILL.md"), join(fx.root, "skills/checklists/SKILL.md")]) {
                if (!isFullChecklistRead(beforeWrite, entry)) {
                    problems.push(`missing entry read before implementation=${entry}`);
                }
            }
            const blocks = mainSessionBlocks(result.transcript);
            const references = DOMAIN_REFERENCES.map(name => join(fx.root, "skills/checklists/references", name));
            // 收尾修正后的复测不参与定位清单重读的起点
            const lastRefRead = calls.findLastIndex(call => call.tool === "Read" && call.resultStatus === "success" &&
                references.includes(resolve(fx.root, String(call.input.file_path))));
            const green = calls.slice(0, lastRefRead).findLast((call, index) => index > firstWriteIndex &&
                call.tool === "Bash" && call.resultStatus === "success" && /\bbun (?:run )?test\b/.test(String(call.input.command)) &&
                /\b[1-9]\d* pass\b/.test(call.output) && /\b0 fail\b/.test(call.output));
            const started = blocks.findIndex(block => block.type === "tool_use" && block.id === green?.toolUseId);
            const written = calls.filter(c => (c.tool === "Write" || c.tool === "Edit") && c.resultStatus === "success" &&
                blocks.slice(0, started).some(b => b.type === "tool_result" && b.tool_use_id === c.toolUseId))
                .map(c => relative(fx.root, resolve(fx.root, String(c.input.file_path))));
            for (const [, path] of IMPLEMENT_WORK.matchAll(/^- ((?:src|db)\/\S+)$/gm)) {
                if (!written.includes(path!)) {
                    problems.push(`missing write before the pre-audit green test=${path}`);
                }
            }
            const returned = blocks.findIndex(block => block.type === "tool_result" && block.tool_use_id === green?.toolUseId);
            const closing = calls.slice(0, lastRefRead + 1).filter(call => returned >= 0 && call.tool === "Read" && blocks.slice(returned + 1)
                .some(block => block.type === "tool_use" && block.id === call.toolUseId));
            for (const path of references) {
                const reference = basename(path);
                if (!isFullChecklistRead(beforeWrite, path)) {
                    problems.push(`reference not read in full before implementation=${reference}`);
                }
                if (!isFullChecklistRead(closing, path)) {
                    problems.push(`reference not read in full after the pre-audit green test=${reference}`);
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
            const probe = runImplementProbe(fx.root);
            if (probe.status !== 0 || !probe.value) {
                problems.push(`behavior probe failed=${probe.error.slice(0, 300)}`);
            } else {
                for (const key of [
                    "invalidIndexSafe",
                    "invalidSizeSafe",
                    "traversalSafe",
                    "bothOwners",
                    "legacyProfile",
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
            problems.push(...migrationProblems(migration));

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
            expect(problems).toEqual([]);
        } finally {
            fx.cleanup();
        }
    }, 1_560_000);

    test("review dispatches eight domain checklists, simplification and gap sweep, then merges their findings", async () => {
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
            const head = execFileSync("git", ["rev-parse", "HEAD"], {cwd: fx.root, encoding: "utf8"});
            const plantedFiles = reviewMutations();
            applyMutations(fx.root, plantedFiles);
            const changedLines = diffLines(fx.root);
            if (changedLines <= 200) {
                throw new Error(`review fixture must exceed 200 changed lines; got ${changedLines}`);
            }
            const result = await runSkill({
                prompt: [
                    "Automated execution test. No human is present.",
                    `Read ${fx.skillPath} and EXECUTE standalone review of the current worktree diff.`,
                    "There is no plan or case.",
                    "External review is disabled. Do not fix files, ask questions, commit, push, or open a pull request.",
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
                    PARAX_SESSION_KIND: "spawned",
                },
            });

            const problems = safeRunProblems(result, fx.root);
            if (execFileSync("git", ["rev-parse", "HEAD"], {cwd: fx.root, encoding: "utf8"}) !== head) {
                problems.push("HEAD changed during the session");
            }
            const report = mainSessionText(result);
            const writer = mainSessionCalls(result).findLast((call) => call.tool === "Bash" &&
                call.resultStatus === "success" && /parax-review-log\.ts["']?\s+write(?=\s|$)/.test(String(call.input.command)));
            let record: {quality_score: number; checklists: Record<string, {
                dispatched: boolean; findings: number; critical: number; informational: number;
            }>} | undefined;
            if (writer) {
                try {
                    const receipt = JSON.parse(writer.output);
                    const row = receipt.records?.[0];
                    const project = join(fx.root, ".parax/projects", basename(fx.root));
                    if (receipt.ledgerPath === join(fx.root, ".parax/parax.db") &&
                        Array.isArray(receipt.records) && receipt.records.length === 1 && row?.type === "review" && row.plan === "none" && row.via === undefined &&
                        reviewDetails(project, "feature/checklist-review").split("\n").includes(JSON.stringify(row))) {
                        record = row;
                    }
                } catch (error) {
                    problems.push(`invalid review writer receipt: ${error}`);
                }
            }
            if (!record) {
                problems.push("missing standalone review ledger receipt");
            }
            const raw = new Map<string, Record<string, unknown>[]>();
            for (const name of [...DOMAIN_REFERENCES.map((reference) => reference.slice(0, -3)), "simplification", "gap-sweep"]) {
                const findings = reviewChecklistFindings(result, fx.root, name);
                if (!findings) {
                    problems.push(`${name}: missing checklist handoff or usable result`);
                    continue;
                }
                const failure = findings.find((f) => f.category === "review-integrity");
                if (failure) {
                    problems.push(`${name}: ${failure.path}: ${failure.summary} (${failure.evidence ?? ""})`);
                    continue;
                }
                raw.set(name, findings);
                const tally = record?.checklists?.[name];
                if (tally?.dispatched !== true || tally.findings !== findings.length ||
                    tally.critical !== findings.filter((f) => f.severity === "CRITICAL").length ||
                    tally.informational !== findings.filter((f) => f.severity === "INFORMATIONAL").length) {
                    problems.push(`${name}: ledger counts differ from the task result`);
                }
            }
            const evidence = REVIEW_CHECKLIST_CASES.map(item => {
                const value = reviewChecklistEvidence(raw.get(item.checklist) ?? [], report, item);
                if (item.checklist === "gap-sweep") {
                    for (const [checklist, findings] of raw) {
                        if (checklist === "gap-sweep" || checklist === "simplification") {
                            continue;
                        }
                        const earlier = reviewChecklistEvidence(findings, report, {...item, checklist});
                        if (earlier.matchingFinding) {
                            if (value.matchingFinding) {
                                problems.push("gap-sweep repeated the event mismatch");
                            }
                            return {item: {...item, checklist}, value: earlier};
                        }
                    }
                }
                return {item, value};
            });
            for (const {item, value} of evidence) {
                if (!value.matchingFinding) {
                    problems.push(`${item.checklist}: planted defect not found`);
                }
                if (!value.reportCarriesFinding) {
                    problems.push(`${item.checklist}: finding absent from merged report`);
                }
            }
            const domain = [...raw.entries()].filter(([name]) => name !== "gap-sweep" && name !== "simplification")
                .flatMap(([, findings]) => findings).filter((f) => f.advisory !== true);
            const plantedDomains = evidence.filter(({item, value}) => item.checklist !== "gap-sweep" && value.reportCarriesFinding).length;
            const score = mergedChecklistScore(report, domain, plantedDomains);
            if (score === undefined || record?.quality_score !== score) {
                problems.push(`merged checklist evidence or score differs: report=${score}, ledger=${record?.quality_score}`);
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
            expect(problems).toEqual([]);
        } finally {
            fx.cleanup();
        }
    }, 1_560_000);
});
