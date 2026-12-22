/**
 * @fileoverview 准备正式交接产物并提取主会话的读取证据
 */
import {execFileSync} from "node:child_process";
import {writeFileSync} from "node:fs";
import {basename, dirname, join, resolve} from "node:path";
import {findProjectRowById, formatPlanRef} from "../../lib/db";
import {parsePlanArtifact, readPlanning, readStoredPlan, storePlan, writePlanning, PLAN_BASE_SECTION_FIELDS, type FailureMode, type ImplementationTaskDraft, type PlanBaseSectionField} from "../../lib/artifacts/plan-artifact.ts";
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
// 同一仓库的不同方案可由各自的隔离目录发布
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
    if (failures.length > 0) {
        writeFileSync(semantic, JSON.stringify(failures));
        execFileSync(process.execPath, [cli, "replace-failure-modes", staged, semantic], {cwd, env});
    }
    writeFileSync(semantic, JSON.stringify({tasks, placeholder: null}));
    execFileSync(process.execPath, [cli, "replace-tasks", staged, semantic], {cwd, env});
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
    handoffHomes.set(`${resolve(cwd)}\0${planPath}`, home);
}

/**
 * 读取正式计划对应的独立用例，提供正文时通过正式接口保存并读回
 * @param cwd 夹具仓库
 * @param planPath 已发布计划的准确路径
 * @param body 准备场景时要保存的用例全文
 * @param home 夹具用户目录
 */
export function handoffCase(cwd: string, planPath: string, body?: string, home?: string): {path: string; body: string} | null {
    const fixtureHome = home ?? handoffHomes.get(`${resolve(cwd)}\0${planPath}`);
    const state = fixtureHome ? join(fixtureHome, ".parax") : process.env.PARAX_STATE_ROOT ?? join(process.env.HOME!, ".parax");
    const script = `
        import {parsePlanRef} from "${ROOT}/lib/db";
        import {snapshotDurablePlan} from "${ROOT}/bin/parax-plan.ts";
        import {readPlanCase} from "${ROOT}/bin/parax-review-log.ts";
        import {savePlanCase} from "${ROOT}/lib/artifacts/case-artifact.ts";
        const [path, body] = await Bun.stdin.json();
        const snapshot = snapshotDurablePlan(path);
        const {planKey, slug} = parsePlanRef(path);
        console.log(JSON.stringify(body === null ? readPlanCase(planKey, snapshot.body, slug) : savePlanCase(path, snapshot.body, body)));
    `;
    return JSON.parse(execFileSync(process.execPath, ["-e", script], {cwd, encoding: "utf8",
        env: {...process.env, HOME: dirname(state), PARAX_STATE_ROOT: state}, input: JSON.stringify([planPath, body ?? null])}));
}

/**
 * 核对主会话正式命令成功返回的用例路径和全文
 * @param call 带结果的工具调用
 * @param expected 上游交付的独立用例
 * @param operation 产生回执的读写接口
 */
export function caseReceipt(call: ToolCall, expected: {path: string; body: string}, operation: "readPlanCase" | "savePlanCase"): boolean {
    if (call.subagentOf !== undefined || call.tool !== "Bash" || call.resultStatus !== "success" ||
        !String(call.input["command"] ?? "").includes(`${operation}(`)) {
        return false;
    }
    return call.output.split("\n").some((line) => {
        try {
            const receipt = JSON.parse(line);
            return receipt?.path === expected.path && receipt.body === expected.body;
        } catch {
            return false;
        }
    });
}

/**
 * 核对宿主从准确路径读出的完整用例，忽略显示用的行号和末尾换行
 * @param call 宿主读取回执
 * @param expected 本阶段收到的独立用例
 */
export function caseFileRead(call: ToolCall, expected: {path: string; body: string}): boolean {
    if (call.tool !== "Read" || call.resultStatus !== "success" || call.subagentOf !== undefined ||
        call.input["file_path"] !== expected.path) {
        return false;
    }
    const content = call.output.split("\n<system-reminder>", 1)[0]!.replace(/^ *\d+[\t→]/gm, "");
    return content.replace(/\n$/, "") === expected.body.replace(/\n$/, "");
}

/**
 * 按实际工具回执和阶段结束标记核对 Case 到 Engineering 的交接
 * @param result Autoplan 运行结果
 * @param expected 正式计划关联的独立用例
 */
export function engineeringReceivedCase(result: Pick<SkillRunResult, "transcript" | "toolCalls">, expected: {path: string; body: string}): boolean {
    const calls = new Map(mainSessionCalls(result).map((call) => [call.toolUseId, call]));
    let phase: "before-case" | "case" | "engineering" = "before-case";
    let saved = false;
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
                    saved ||= caseReceipt(call, expected, "savePlanCase");
                } else if (call && phase === "engineering") {
                    received ||= caseFileRead(call, expected) || caseReceipt(call, expected, "readPlanCase");
                }
            } else if (event["type"] === "assistant" && block.type === "text") {
                if (block.text?.includes("**Phase 2 complete.**")) {
                    phase = "case";
                }
                if (block.text?.includes("**Phase 2.5 complete.**")) {
                    phase = "engineering";
                }
                if (block.text?.includes("**Phase 3 complete.**")) {
                    return saved && received;
                }
            }
        }
    }
    return false;
}

/**
 * 判断严格计划快照是否返回准确路径
 * @param result 运行结果
 * @param planPath 计划路径
 * @returns 是否读取成功
 */
export function successfulPlanSnapshot(result: SkillRunResult, planPath: string): boolean {
    return mainSessionCalls(result).some((call) => {
        if (call.tool !== "Bash" || call.resultStatus !== "success" ||
            !String(call.input["command"] ?? "").includes("read-published")) {
            return false;
        }
        return call.output.split("\n").some((line) => {
            try {
                return JSON.parse(line)["planPath"] === planPath;
            } catch {
                return false;
            }
        });
    });
}

/**
 * 列出计划正文的结构问题
 * @param text 完整计划正文
 */
export function checkPlanArtifactShape(text: string): string[] {
    try {
        parsePlanArtifact(text);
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
    writePlanning(resolve(project, "../.."), slug, (db, id, user) => {
        const fields = parsePlanArtifact(body);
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
    const action = /^\s*(?:WITH\b.*?\)\s*)?(INSERT|UPDATE|DELETE|CREATE)\b(?:\s+(?:INTO|FROM))?\s+["`[]?(\w+)/is.exec(sql);
    const write = action?.[1]?.toUpperCase();
    const run = write ? writePlanning : readPlanning;
    return run(resolve(project, "../.."), basename(project), (db, id) => {
        // 修改目标始终是原表，用当前连接的临时触发器限定行，避开子查询里的 WHERE
        if (action && write !== "CREATE") {
            db.run("CREATE TEMP TABLE fixture_project AS SELECT ? AS id", [id]);
            const rows = write === "UPDATE" ? ["OLD", "NEW"] : [write === "DELETE" ? "OLD" : "NEW"];
            const outside = rows.map(row => `${row}.project_id NOT IN fixture_project`).join(" OR ");
            db.run(`CREATE TEMP TRIGGER scope_write BEFORE ${write} ON ${action[2]}
                WHEN ${outside} BEGIN SELECT RAISE(IGNORE); END`);
        }
        // 同名公用表限定联表、子查询和复制行的来源，原位置参数排在项目主键之后
        const tables = new Set(sql.match(/\bparax_\w+\b/gi));
        if (tables.size && write !== "CREATE" && !/^\s*PRAGMA\b/i.test(sql)) {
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
    writePlanning(resolve(project, "../.."), basename(project), (db, id) => {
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
    writePlanning(resolve(project, "../.."), basename(project), (db, id, user) => {
        db.run("DELETE FROM parax_reviews WHERE project_id = ? AND branch = ?", [id, branch]);
        db.run(`INSERT INTO parax_reviews (id, created_by, created_at, updated_by, updated_at, project_id,
            kind, branch, details_json)
            SELECT ?1 || key, ?2, ?3, ?2, ?3, ?4, CASE WHEN json_valid(value) THEN coalesce(json_extract(value, '$.type'), 'review')
                ELSE 'review' END, ?, value FROM json_each(?)`,
        [crypto.randomUUID(), user, new Date().toISOString(), id, branch, JSON.stringify(details)]);
    });
}
