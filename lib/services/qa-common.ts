/**
 * @fileoverview 统一 QA 运行和视觉比较的标识、字段与证据路径规则
 */
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from "node:path";

// 项目下存放 QA 运行的目录名
export const QA_RUNS_DIR = "qa-runs";
// 缺少验证结果的状态
export const QA_UNVERIFIED = "UNVERIFIED";
// 运行内部标识格式
export const QA_INTERNAL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// Git 提交号格式
export const COMMIT_ID = /^[a-f0-9]{40}$/;

/**
 * 判断值是否为普通键值记录
 * @param value 待检查的值
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 判断对象是否恰好包含指定字段
 * @param value 待检查对象
 * @param fields 固定字段集合
 */
export function exactFields(value: Record<string, unknown>, fields: readonly string[]): boolean {
    const actual = Object.keys(value).sort();
    const expected = [...fields].sort();
    return actual.length === expected.length
        && actual.every((field, index) => field === expected[index]);
}

/**
 * 判断子路径是否位于指定父目录内
 * @param parent 父目录的绝对路径
 * @param child 待检查的子路径
 */
export function inside(parent: string, child: string): boolean {
    const relativePath = relative(parent, child);
    return relativePath !== ".." && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath);
}

/**
 * 定位一次 QA 运行的视觉证据目录
 * @param runDir QA 运行目录
 */
export function visualEvidenceDir(runDir: string): string {
    return join(runDir, "evidence", "visual");
}

/**
 * 从视觉证据目录解析项目和运行标识
 * @param runDir 视觉证据目录
 */
export function visualLocation(runDir: string) {
    const directory = resolve(runDir);
    const qaDir = dirname(dirname(directory));
    const project = dirname(dirname(qaDir));
    return {root: dirname(dirname(project)), slug: basename(project), id: basename(qaDir), directory};
}
