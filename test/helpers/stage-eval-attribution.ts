import type {SkillRunResult} from "./session-runner.ts";

export interface TrackedRun {
    name: string;
    result: SkillRunResult;
    completed: boolean;
}

export type EvalRecorder = (
    run: TrackedRun,
    passed: boolean,
    error?: unknown,
) => void;

export async function measureStages<T>(
    body: (
        track: (name: string, result: SkillRunResult) => () => void,
    ) => Promise<T>,
    onTrack: (name: string, result: SkillRunResult) => void,
    record: EvalRecorder,
): Promise<T> {
    const runs: TrackedRun[] = [];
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
