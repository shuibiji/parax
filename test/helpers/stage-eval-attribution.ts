/**
 * @fileoverview 记录付费测试各阶段的完成状态和归因
 */
import type {SkillRunResult} from "./session-runner.ts";

/**
 * 单个测试阶段的运行记录
 */
export interface TrackedRun {
    name: string;
    result: SkillRunResult;
    completed: boolean;
}

/**
 * 阶段评测记录器
 */
export type EvalRecorder = (
    run: TrackedRun,
    passed: boolean,
    error?: unknown,
) => void;

/**
 * 跟踪测试阶段并在结束时逐项记录结果
 * @param body 使用阶段跟踪函数执行的测试正文
 * @param onTrack 开始跟踪阶段时的回调
 * @param record 写入阶段评测结果的回调
 * @returns 测试正文的返回值
 */
export async function measureStages<T>(
    body: (
        track: (name: string, result: SkillRunResult) => () => void,
    ) => Promise<T>,
    onTrack: (name: string, result: SkillRunResult) => void,
    record: EvalRecorder,
): Promise<T> {
    const runs: TrackedRun[] = [];

    /**
     * 登记一个待完成的测试阶段
     * @param name 阶段名称
     * @param result Skill 运行结果
     * @returns 标记阶段完成的回调
     */
    const track = (
        name: string,
        result: SkillRunResult,
    ): (() => void) => {
        const run = {name, result, completed: false};
        runs.push(run);
        onTrack(name, result);
        return () => {
            run.completed = true;
        };
    };
    const outcome = await body(track).then(
        (value) => ({ok: true as const, value}),
        (error: unknown) => ({ok: false as const, error}),
    );
    const incomplete = runs.find((run) => !run.completed);
    const error = outcome.ok
        ? incomplete === undefined
            ? undefined
            : new Error(
                `stage assertions not completed: ${incomplete.name}`,
            )
        : outcome.error;
    for (const run of runs) {
        record(
            run,
            run.completed,
            run.completed ? undefined : error,
        );
    }
    if (!outcome.ok) {
        throw outcome.error;
    }
    if (error !== undefined) {
        throw error;
    }
    return outcome.value;
}
