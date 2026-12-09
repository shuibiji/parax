/**
 * @fileoverview 提供 Autoplan 串联测试的台账读取和断言助手
 */
import {spawnSync} from "node:child_process";
import {join} from "node:path";

/**
 * Autoplan 台账记录的测试读取形状
 */
export interface AutoplanLedgerRecord {
    type?: string;
    phase?: string;
    ts?: string;
    via?: string;
}

/**
 * 判断无 UI 的 Autoplan 是否已记全三个主审和两条复核记录
 * @param records 台账记录
 * @returns 台账是否完整
 */
export function autoplanLedgerComplete(
    records: readonly AutoplanLedgerRecord[],
): boolean {
    const phases = ["plan-review", "plan-eng-review"] as const;
    return phases.every((phase) =>
        records.some(
            (record) => record.type === phase && record.via === "autoplan",
        ) && records.some(
            (record) => record.type === "autoplan-voices" &&
                record.phase === phase && record.via === "autoplan",
        )
    ) && records.some((record) => record.type === "plan-case-review" && record.via === "autoplan");
}

/**
 * 从生产命令读取 Autoplan 台账记录
 * @param projectRoot 隔离项目根目录
 * @param runtimeRoot ParaX 运行时根目录
 * @returns 解析后的台账记录
 */
export function readAutoplanLedgerRecords(
    projectRoot: string,
    runtimeRoot: string,
): AutoplanLedgerRecord[] {
    const result = spawnSync(
        "bun",
        [join(runtimeRoot, "bin", "parax-review-log.ts"), "read"],
        {
            cwd: projectRoot,
            encoding: "utf8",
            timeout: 20_000,
            env: {
                ...process.env,
                HOME: projectRoot,
                PARAX_STATE_ROOT: join(projectRoot, ".parax"),
            },
        },
    );
    if (result.error || result.status !== 0) {
        throw new Error(`review log read failed (${result.error?.message ?? result.status}): ${result.stderr?.trim() ?? ""}`);
    }
    const body = result.stdout.split("---HEAD---")[0]?.trim() ?? "";
    if (!body) {
        return [];
    }
    const parsed: unknown = JSON.parse(body);
    if (!Array.isArray(parsed)) {
        throw new Error(
            `review log output is not a JSON array: ${body.slice(0, 200)}`,
        );
    }
    return parsed as AutoplanLedgerRecord[];
}
