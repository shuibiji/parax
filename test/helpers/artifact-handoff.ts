/**
 * @fileoverview 准备正式交接产物并提取主会话的读取证据
 */
import {execFileSync} from "node:child_process";
import {writeFileSync} from "node:fs";
import {dirname, join, resolve} from "node:path";
import {PLAN_BASE_SECTION_FIELDS, type FailureMode, type ImplementationTaskDraft, type PlanBaseSectionField} from "../../lib/plan-artifact.ts";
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
 * 读取正式计划对应的独立用例，提供正文时通过正式接口保存并读回
 * @param cwd 夹具仓库
 * @param planPath 已发布计划的准确路径
 * @param body 准备场景时要保存的用例全文
 */
export function handoffCase(cwd: string, planPath: string, body?: string): {path: string; body: string} | null {
    const state = resolve(dirname(planPath), "../..");
    const script = `
        import {basename, dirname} from "node:path";
        import {snapshotDurablePlan} from "${ROOT}/bin/parax-plan.ts";
        import {readPlanCase} from "${ROOT}/bin/parax-review-log.ts";
        import {savePlanCase} from "${ROOT}/lib/case-artifact.ts";
        const [path, body] = await Bun.stdin.json();
        const snapshot = snapshotDurablePlan(path);
        console.log(JSON.stringify(body === null ? readPlanCase(basename(path), snapshot.body, basename(dirname(path))) : savePlanCase(path, snapshot.body, body)));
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
