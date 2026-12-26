/**
 * @fileoverview 统一 QA 运行和视觉比较的标识、字段与证据路径规则
 */
import path, {basename, dirname, join, resolve, sep} from "node:path";

// 项目下存放 QA 运行的目录名
export const QA_RUNS_DIR = "qa-runs";
// 缺少验证结果的状态
export const QA_UNVERIFIED = "UNVERIFIED";
// 运行内部标识格式
export const QA_INTERNAL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// Git 提交号格式
export const COMMIT_ID = /^[a-f0-9]{40}$/;
// 正式计划引用的前缀
export const PLAN_REF_PREFIX = "parax-plan://";
// QA 交给视觉比较命令的环境变量名
export const VISUAL_COMPARISON_ENV = {
    RUN_DIR: "VISUAL_COMPARISON_RUN_DIR",
    PLAN_FILE: "VISUAL_COMPARISON_PLAN_FILE",
    OWNER_TYPE: "VISUAL_COMPARISON_OWNER_TYPE",
    OWNER_ID: "VISUAL_COMPARISON_OWNER_ID",
    INPUTS: "VISUAL_COMPARISON_INPUTS",
} as const;

/**
 * 从已核对的计划引用生成对应的 CASE 引用
 * @param planRef 正式计划引用
 */
export function caseRefForPlan(planRef: string): string {
    return planRef.replace(PLAN_REF_PREFIX, "parax-case://");
}

/**
 * 生成 QA 运行中报告或视觉比较的引用
 * @param id 运行主键
 * @param kind 引用的记录类型
 */
export function formatQaRef(id: string, kind: "report" | "visual"): string {
    return `parax-qa://${id}/${kind}`;
}

/**
 * 读取必填环境变量
 * @param name 环境变量名
 * @returns 非空环境变量值
 */
export function requiredEnv(name: string): string {
    const value = process.env[name]?.trim() ?? "";
    if (!value) {
        throw new Error(`${name} is required`);
    }
    return value;
}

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
    const relativePath = path.relative(parent, child);
    return relativePath !== ".." && !relativePath.startsWith(`..${sep}`) && !path.isAbsolute(relativePath);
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
