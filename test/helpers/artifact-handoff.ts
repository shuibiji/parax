/**
 * @fileoverview 准备正式交接产物并提取主会话的读取证据
 */
import {execFileSync} from "node:child_process";
import {rmSync, writeFileSync} from "node:fs";
import {basename, dirname, join, resolve} from "node:path";
import {findProjectRowById, formatPlanRef, withProjectRead, withProjectWrite} from "../../lib/db";
import {parsePlan, readStoredPlan, storePlan, PLAN_BASE_SECTION_FIELDS, type FailureMode, type ImplementationTaskDraft, type PlanBaseSectionField} from "../../lib/services/plan.ts";
import {mainSessionCalls} from "./transcript-analysis.ts";
import type {SkillRunResult, ToolCall} from "./session-runner.ts";

/**
 * 合并产物交接中所有可见正文
 * @param result Skill 运行结果
 * @returns 输出、工具输入和工具输出组成的正文
 */
export function fullArtifactHandoffSurface(result: SkillRunResult): string {
    const parts = [result.output];
    for (const call of result.toolCalls) {
        parts.push(JSON.stringify(call.input));
        parts.push(call.output);
    }
    return parts.join("\n");
}

/**
 * 判断指定产物是否被成功读取
 * @param result Skill 运行结果
 * @param path 产物路径
 * @returns 是否存在成功读取证据
 */
export function successfulArtifactHandoffRead(
    result: SkillRunResult,
    path: string,
): boolean {
    return result.toolCalls.some((call) =>
        call.tool === "Read" &&
        call.resultStatus === "success" &&
        call.input["file_path"] === path
    );
}

// 夹具通过仓库的正式命令发布和读取产物
const ROOT = resolve(import.meta.dir, "../..");
// 按仓库和正式计划引用查找发布时使用的隔离用户目录
const handoffHomes = new Map<string, string>();

/**
 * 在隔离仓库发布需求并通过同一份修订写入测试用的任务和失败模式
 * @param cwd 夹具仓库
 * @param home 夹具用户目录
 * @param fields 已确认的需求字段
 * @param tasks 对应的实施任务
 * @param failures 与这些任务有关的失败模式
 */
export function publishHandoffPlan(cwd: string, home: string, fields: Partial<Record<PlanBaseSectionField, string>>,
    tasks: ImplementationTaskDraft[], failures: FailureMode[] = []): string {
    const env = {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax")};
    const cli = join(ROOT, "bin/parax-plan.ts");
    const input = {title: "Confirmed behavior", independentReviewEvidence: null, reviewerConcerns: null,
        ...Object.fromEntries(PLAN_BASE_SECTION_FIELDS.map(([key]) => [key, fields[key] ?? null]))};
    const published = execFileSync(process.execPath, [cli, "publish"], {cwd, env, input: JSON.stringify(input), encoding: "utf8"});
    const path = published.match(/^PLAN_PUBLISHED=(.+)$/m)![1]!;
    const revision = execFileSync(process.execPath, [cli, "prepare-revision", path], {cwd, env, encoding: "utf8"});
    const staged = revision.match(/^PLAN_TEMP=(.+)$/m)![1]!;
    const semantic = join(dirname(staged), "handoff.json");
    try {
        if (failures.length > 0) {
            writeFileSync(semantic, JSON.stringify(failures));
            execFileSync(process.execPath, [cli, "replace-failure-modes", staged, semantic], {cwd, env});
        }
        writeFileSync(semantic, JSON.stringify({tasks, placeholder: null}));
        execFileSync(process.execPath, [cli, "replace-tasks", staged, semantic], {cwd, env});
    } finally {
        rmSync(semantic, {force: true});
    }
    execFileSync(process.execPath, [cli, "publish-revision", path, staged], {cwd, env});
    handoffHomes.set(`${resolve(cwd)}\0${path}`, home);
    return path;
}

/**
 * 通过独立 Plan Review 的正式入口登记通过评审的夹具计划
 * @param cwd 夹具仓库
 * @param home 夹具用户目录
 * @param planPath 正式计划路径
 */
export function seedHandoffPlanReview(cwd: string, home: string, planPath: string): void {
    execFileSync(process.execPath, [join(ROOT, "bin/parax-review-log.ts"), "write-plan-review", planPath], {
        cwd, env: {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax")},
        input: JSON.stringify({planReview: {unresolved: 0, critical_gaps: 0, issues_found: 0, mode: "HOLD_SCOPE",
            scope_proposed: 0, scope_accepted: 0, scope_deferred: 0}, outsideVoice: null}),
    });
}

/**
 * 按正式计划和发布目录读写独立用例
 * @param cwd 夹具仓库
 * @param planPath 已发布计划的准确路径
 * @param body 准备场景时要保存的用例全文
 * @param home 夹具用户目录
 */
export function handoffCase(cwd: string, planPath: string, body?: string, home?: string): {path: string; body: string} | null {
    const fixtureHome = home ?? handoffHomes.get(`${resolve(cwd)}\0${planPath}`);
    if (!fixtureHome) {
        throw new Error("Missing handoff fixture home");
    }
    const state = join(fixtureHome, ".parax");
    const script = `
        import {parsePlanRef} from ${JSON.stringify(join(ROOT, "lib/db"))};
        import {snapshotDurablePlan} from ${JSON.stringify(join(ROOT, "lib/services/plan.ts"))};
        import {readPlanCase, savePlanCase} from ${JSON.stringify(join(ROOT, "lib/services/case.ts"))};
        const [path, body] = await Bun.stdin.json();
        const snapshot = snapshotDurablePlan(path);
        const {planKey, slug} = parsePlanRef(path);
        console.log(JSON.stringify(body === null ? readPlanCase(planKey, snapshot.body, slug) : savePlanCase(path, snapshot.body, body)));
    `;
    return JSON.parse(execFileSync(process.execPath, ["-e", script], {cwd, encoding: "utf8",
        env: {...process.env, HOME: dirname(state), PARAX_STATE_ROOT: state}, input: JSON.stringify([planPath, body ?? null])}));
}

/**
 * 按命令内的调用顺序配对用例回执，保留首读为空的位置
 * @param call 带结果的工具调用
 * @param expected 正式用例的路径和全文
 */
function caseOperations(call: ToolCall, expected: {path: string; body: string}): string[] {
    if (call.subagentOf !== undefined || call.tool !== "Bash" || call.resultStatus !== "success") {
        return [];
    }
    const operations = [...String(call.input.command).matchAll(/\b((?:read|save)PlanCase)\s*\(/g)];
    if (!operations.length) {
        return [];
    }
    const receipts = call.output.split("\n").flatMap(line => {
        try {
            const receipt = JSON.parse(line);
            if (receipt === null) {
                return [false];
            }
            if (typeof receipt.path === "string" && typeof receipt.body === "string") {
                return [receipt.path === expected.path && receipt.body === expected.body];
            }
        } catch {
            return [];
        }
        return [];
    });
    // 同一命令缺少回执时，无法确定剩下的回执对应读取还是保存
    if (receipts.length !== operations.length) {
        return [];
    }
    return operations.flatMap((match, index) => receipts[index] ? [match[1]!] : []);
}

/**
 * 核对主会话正式命令成功返回的用例路径和全文
 * @param call 带结果的工具调用
 * @param expected 上游交付的独立用例
 * @param operation 产生回执的读写接口
 */
export function caseReceipt(call: ToolCall, expected: {path: string; body: string}, operation: "readPlanCase" | "savePlanCase"): boolean {
    return caseOperations(call, expected).includes(operation);
}

/**
 * 核对最后一次保存后主会话读回的用例路径和全文
 * @param calls 当前阶段的工具调用
 * @param expected 正式用例的路径和全文
 */
export function caseSavedAndRead(calls: readonly ToolCall[], expected: {path: string; body: string}): boolean {
    const operations = calls.flatMap(call => caseOperations(call, expected));
    const save = operations.lastIndexOf("savePlanCase");
    return save >= 0 && operations.includes("readPlanCase", save + 1);
}

/**
 * 按实际工具回执和阶段结束标记核对 Case 到 Engineering 的交接
 * @param result Autoplan 运行结果
 * @param expected 正式计划关联的独立用例
 */
export function engineeringReceivedCase(result: Pick<SkillRunResult, "transcript" | "toolCalls">, expected: {path: string; body: string}): boolean {
    const calls = new Map(mainSessionCalls(result).map((call) => [call.toolUseId, call]));
    let phase: "before-case" | "case" | "engineering" = "before-case";
    const caseCalls: ToolCall[] = [];
    let received = false;
    for (const event of result.transcript) {
        if (event["parent_tool_use_id"]) {
            continue;
        }
        const message = event["message"] as {content?: {type: string; text?: string; tool_use_id?: string}[]} | undefined;
        for (const block of message?.content ?? []) {
            if (event["type"] === "user" && block.type === "tool_result") {
                const call = calls.get(block.tool_use_id);
                if (call && phase === "case") {
                    caseCalls.push(call);
                } else if (call && phase === "engineering") {
                    received ||= caseReceipt(call, expected, "readPlanCase");
                }
            } else if (event["type"] === "assistant" && block.type === "text") {
                if (block.text?.includes("**Phase 2 complete.**")) {
                    phase = "case";
                }
                if (block.text?.includes("**Phase 2.5 complete.**")) {
                    phase = "engineering";
                }
                if (block.text?.includes("**Phase 3 complete.**")) {
                    return received && caseSavedAndRead(caseCalls, expected);
                }
            }
        }
    }
    return false;
}

/**
 * 列出计划正文的结构问题
 * @param text 完整计划正文
 */
export function checkPlanArtifactShape(text: string): string[] {
    try {
        parsePlan(text);
        return [];
    } catch (error) {
        return (error as Error).message.split("\n");
    }
}

/**
 * 按项目目录和固定编号写入测试方案
 * @param project 夹具项目目录
 * @param key 方案编号或引用
 * @param body 完整正文
 * @param branch 真实分支名
 */
export function seedPlan(project: string, key: string, body: string, branch = "main"): string {
    const slug = basename(project);
    const name = basename(key);
    withProjectWrite(resolve(project, "../.."), slug, (db, id, user) => {
        const fields = parsePlan(body);
        const {supersedes, restorePoint} = fields.planBase;
        if (restorePoint && !findProjectRowById(db, "parax_plan_restores", id, restorePoint)) {
            throw new Error("PLAN: RESTORE_POINT_MISMATCH");
        }
        const plans = db.query<{id: string; plan_key: string}, string[]>(`SELECT id, plan_key FROM parax_plans
            WHERE project_id = ? AND plan_key IN (?, ?)`)
            .all(id, name, supersedes ?? name);
        const prior = plans.find((plan) => plan.plan_key === name);
        storePlan(db, id, user, {
            key: name, branch, body, fields, id: prior?.id,
            supersedesId: supersedes ? plans.find((plan) => plan.plan_key === supersedes)!.id : null,
        });
    });
    return formatPlanRef(slug, name);
}

/**
 * 读回测试方案正文
 * @param project 项目目录
 * @param ref 正式引用
 */
export function planBody(project: string, ref: string): string {
    return readStoredPlan(resolve(project, "../.."), ref).body;
}

/**
 * 在当前项目内查看或设置夹具记录
 * @param project 夹具项目目录
 * @param sql 夹具语句
 * @param args 绑定值
 */
export function projectRows(project: string, sql: string, ...args: (string | number)[]) {
    const action = /^\s*(?:WITH\b.*?\)\s*)?(INSERT|UPDATE|DELETE)\b(?:\s+(?:INTO|FROM))?\s+["`[]?(\w+)/is.exec(sql);
    const write = action?.[1]?.toUpperCase();
    const run = write ? withProjectWrite : withProjectRead;
    return run(resolve(project, "../.."), basename(project), (db, id) => {
        // 修改目标始终是原表，用当前连接的临时触发器限定行，避开子查询里的 WHERE
        if (action) {
            db.run("CREATE TEMP TABLE fixture_project AS SELECT ? AS id", [id]);
            const rows = write === "UPDATE" ? ["OLD", "NEW"] : [write === "DELETE" ? "OLD" : "NEW"];
            const outside = rows.map(row => `${row}.project_id NOT IN fixture_project`).join(" OR ");
            db.run(`CREATE TEMP TRIGGER scope_write BEFORE ${write} ON ${action[2]}
                WHEN ${outside} BEGIN SELECT RAISE(IGNORE); END`);
        }
        // 同名公用表限定联表、子查询和复制行的来源，原位置参数排在项目主键之后
        const tables = new Set(sql.match(/\bparax_\w+\b/gi));
        if (tables.size && !/^\s*PRAGMA\b/i.test(sql)) {
            const columns = /\browid\b/i.test(sql) ? "rowid, *" : "*";
            const sources = [...tables].map(table => `${table} AS (SELECT ${columns} FROM main.${table} WHERE project_id = ?1)`);
            sql = `WITH ${sources.join(", ")} ${sql.replace(/^\s*WITH\s+/i, ", ")}`;
            args.unshift(id);
        }
        return db.query<Record<string, string | number | null>, (string | number)[]>(sql).all(...args);
    }) ?? [];
}

/**
 * 读取本分支写入的原始评审明细
 * @param project 项目目录
 * @param branch 真实分支
 */
export function reviewDetails(project: string, branch = "main"): string {
    return projectRows(project, "SELECT details_json FROM parax_reviews WHERE branch = ? ORDER BY rowid", branch)
        .map((row) => `${row.details_json}\n`).join("");
}

/**
 * 根据正式引用定位隔离项目目录
 * @param env 夹具环境
 * @param plan 方案引用
 */
export function planProject(env: NodeJS.ProcessEnv, plan: string): string {
    return join(env.PARAX_STATE_ROOT ?? join(env.HOME!, ".parax"), "projects", basename(dirname(plan)));
}

/**
 * 写入待复审的用例，允许构造有缺陷的用户输入
 * @param project 夹具项目目录
 * @param plan 所属方案
 * @param body 用例正文
 */
export function seedCase(project: string, plan: string, body: string): void {
    withProjectWrite(resolve(project, "../.."), basename(project), (db, id) => {
        db.run(`INSERT INTO parax_cases (id, created_by, created_at, updated_by, updated_at, project_id, plan_id, content)
            SELECT ?, created_by, created_at, updated_by, updated_at, project_id, id, ? FROM parax_plans
            WHERE project_id = ? AND plan_key = ? ON CONFLICT(project_id, plan_id) DO UPDATE SET content = excluded.content`,
        [crypto.randomUUID(), body, id, basename(plan)]);
    });
}

/**
 * 用单批评审明细设置指定分支的台账夹具
 * @param project 项目目录
 * @param branch 真实分支
 * @param details 各行的原始明细
 */
export function seedReviews(project: string, branch: string, details: string[]): void {
    withProjectWrite(resolve(project, "../.."), basename(project), (db, id, user) => {
        db.run("DELETE FROM parax_reviews WHERE project_id = ? AND branch = ?", [id, branch]);
        db.run(`INSERT INTO parax_reviews (id, created_by, created_at, updated_by, updated_at, project_id,
            kind, branch, details_json)
            SELECT ?1 || key, ?2, ?3, ?2, ?3, ?4, CASE WHEN json_valid(value) THEN coalesce(json_extract(value, '$.type'), 'review')
                ELSE 'review' END, ?, value FROM json_each(?)`,
        [crypto.randomUUID(), user, new Date().toISOString(), id, branch, JSON.stringify(details)]);
    });
}
