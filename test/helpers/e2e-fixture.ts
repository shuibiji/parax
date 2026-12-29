/**
 * @fileoverview 创建隔离的真实代理测试仓库并记录付费评测结果
 */
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {execFileSync} from "node:child_process";
import {applyConfigChanges} from "../../lib/config/store.ts";
import {countTools, EvalCollector, type EvalTier} from "./eval-store.ts";

/**
 * 真实代理测试使用的隔离仓库
 */
export interface SkillFixture {
    root: string;
    skillPath: string;
    sectionsDir: string | null;
    logDir: string;
    cleanup(): void;
}

/**
 * 复制 Skill、运行时资产和夹具并初始化临时仓库
 * @param options 隔离仓库配置
 * @returns 可清理的测试夹具
 */
export function setupSkillFixture(options: {
    repoRoot: string;
    skillName: string;
    extraSkills?: string[];
    runtimePaths?: string[];
    skillStartHeading?: string;
    skillAppendPaths?: string[];
    fixtures?: Record<string, string>;
    tmpPrefix?: string;
}): SkillFixture {
    const root = mkdtempSync(join(
        tmpdir(),
        options.tmpPrefix ?? `parax-e2e-${options.skillName}-`,
    ));

    /**
     * 复制一份指定 Skill
     * @param name Skill 名称
     * @returns 目标 Skill 目录
     */
    const copySkill = (name: string): string => {
        const sourceSkill = join(options.repoRoot, "skills", name, "SKILL.md");
        if (!existsSync(sourceSkill)) {
            throw new Error(`Cannot create fixture: ${sourceSkill} is missing; run bun run build first`);
        }
        const targetSkillDir = join(root, "skills", name);
        cpSync(join(options.repoRoot, "skills", name), targetSkillDir, {recursive: true});
        return targetSkillDir;
    };

    const stagedPaths = ["skills"];
    const targetSkillDir = copySkill(options.skillName);
    if (options.skillStartHeading) {
        // 仅保留当前场景会执行的生成后 Skill 正文
        const targetSkill = join(targetSkillDir, "SKILL.md");
        const source = readFileSync(targetSkill, "utf8");
        const frontmatterEnd = source.indexOf("\n---\n", 4);
        const bodyStart = source.indexOf(`\n${options.skillStartHeading}\n`);
        if (frontmatterEnd < 0 || bodyStart < 0) {
            throw new Error(
                `Cannot extract ${options.skillName}: heading not found: ${options.skillStartHeading}`,
            );
        }
        writeFileSync(
            targetSkill,
            `${source.slice(0, frontmatterEnd + 4)}\n\n${source.slice(bodyStart + 1)}`,
        );
    }
    if ((options.skillAppendPaths?.length ?? 0) > 0) {
        // 将场景需要的生产分段合并成一次可读输入
        const targetSkill = join(targetSkillDir, "SKILL.md");
        const excerpts = options.skillAppendPaths!.map((relativePath) => {
            const source = join(options.repoRoot, relativePath);
            return `<!-- Source excerpt: ${relativePath} -->\n${readFileSync(source, "utf8")}`;
        });
        writeFileSync(
            targetSkill,
            `${readFileSync(targetSkill, "utf8").trimEnd()}\n\n${excerpts.join("\n\n")}\n`,
        );
    }
    for (const extra of new Set(options.extraSkills ?? [])) {
        if (extra !== options.skillName) {
            copySkill(extra);
        }
    }
    const sectionsDir = existsSync(join(targetSkillDir, "sections"))
        ? join(targetSkillDir, "sections")
        : null;
    for (const relativePath of new Set(options.runtimePaths ?? [])) {
        const source = join(options.repoRoot, relativePath);
        if (!existsSync(source)) {
            throw new Error(`Fixture runtime asset is missing: ${source}`);
        }
        const dst = join(root, relativePath);
        mkdirSync(dirname(dst), {recursive: true});
        cpSync(source, dst, {recursive: true});
        stagedPaths.push(relativePath);
    }

    for (const [relativePath, content] of Object.entries(options.fixtures ?? {})) {
        const path = join(root, relativePath);
        mkdirSync(dirname(path), {recursive: true});
        writeFileSync(path, content);
        stagedPaths.push(relativePath);
    }

    /**
     * 在夹具仓库运行 Git 命令
     * @param args Git 参数
     */
    const git = (...args: string[]): void => {
        execFileSync("git", args, {cwd: root, stdio: "pipe", timeout: 10_000});
    };
    git("init", "-b", "main");
    git("config", "user.email", "e2e@parax.test");
    git("config", "user.name", "parax e2e");
    git("add", "--", ...stagedPaths);
    git("commit", "-m", "fixture");

    // 转录目录保留在夹具根之外供失败后检查
    const logDir = `${root}-logs`;
    mkdirSync(logDir, {recursive: true});

    return {
        root,
        skillPath: join(targetSkillDir, "SKILL.md"),
        sectionsDir,
        logDir,
        /**
         * 清理 Skill 测试夹具目录
         */
        cleanup: () => rmSync(root, {recursive: true, force: true}),
    };
}

/**
 * 用夹具中的配置命令设置当前用户的偏好
 * @param root 运行时根目录
 * @param settings 要设置的键值对
 * @param env 夹具的用户目录和状态目录
 */
export function seedConfig(root: string, settings: Record<string, string>, env: NodeJS.ProcessEnv = {}) {
    for (const [key, value] of Object.entries(settings)) {
        execFileSync(process.execPath, [join(root, "bin/parax-config.ts"), "set", key, value], {
            cwd: root, env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax"), ...env},
        });
    }
}

/**
 * 在隔离库中设置规划外审和更新检查
 * @param state 隔离状态根目录
 * @param reviews 外审开关
 */
export function configurePlanning(state: string, reviews: "enabled" | "disabled"): void {
    applyConfigChanges([
        {action: "set", key: "external_reviews", value: reviews, label: "Reviews", previous: "enabled"},
        {action: "set", key: "update_check", value: "false", label: "Updates", previous: "true"},
    ], {PARAX_STATE_ROOT: state});
}

/**
 * 从正式列表提取当前仓库的方案引用
 * @param cwd 夹具仓库
 * @param state 隔离状态根目录
 */
export function publishedPlans(cwd: string, state = join(cwd, ".parax")): string[] {
    const output = execFileSync(process.execPath, [join(import.meta.dir, "../../bin/parax-plan.ts"), "list"], {
        cwd, env: {...process.env, HOME: dirname(state), PARAX_STATE_ROOT: state, PARAX_PROJECT_SLUG: ""}, encoding: "utf8",
    });
    return [...output.matchAll(/^PLAN_CANDIDATE=(.+)$/gm)].map((match) => match[1]!);
}

export type EvalsTier = "gate" | "periodic";

/**
 * 判断是否请求了付费评测
 * @returns 付费评测开关状态
 */
function paidEvalsRequested(): boolean {
    return process.env["PARAX_EVALS"] === "1";
}

/**
 * 判断指定评测层级是否启用
 * @param tier 评测层级
 * @returns 是否启用
 */
export function evalsEnabled(tier: EvalsTier): boolean {
    if (!paidEvalsRequested()) {
        return false;
    }
    if (process.env["PARAX_EVALS_ALL"] === "1") {
        return true;
    }
    const selected = process.env["PARAX_EVALS_TIER"];
    return selected ? selected === tier : tier === "gate";
}

/**
 * 读取显式评测模型
 * @returns 模型名称或未配置
 */
export function evalsModel(): string | undefined {
    const configured = process.env["PARAX_EVALS_MODEL"]?.trim();
    return configured || undefined;
}

/**
 * 按当前套件实际运行的档位创建评测收集器
 * @param tier 套件记账档位
 * @returns 未启用时返回空值
 */
export function createEvalCollector(tier: EvalTier = "periodic"): EvalCollector | null {
    return paidEvalsRequested() ? new EvalCollector(tier) : null;
}

/**
 * 记录一次真实 Skill 运行结果
 * @param collector 评测收集器
 * @param options 运行结果和断言状态
 */
export function recordEval(
    collector: EvalCollector | null,
    options: {
        name: string;
        suite: string;
        passed: boolean;
        result: {
            costUsd: number;
            duration: number;
            turnsUsed: number;
            usageReported?: boolean;
            exitReason: string;
            model: string;
            toolCalls: readonly {tool: string}[];
        };
        transcriptDir?: string;
        error?: string;
    },
): void {
    if (!collector) {
        return;
    }
    collector.add({
        name: options.name,
        suite: options.suite,
        passed: options.passed,
        durationMs: options.result.duration,
        costUsd: options.result.costUsd,
        turnsUsed: options.result.turnsUsed,
        usageReported: options.result.usageReported !== false,
        model: options.result.model,
        exitReason: options.result.exitReason,
        toolCounts: countTools(options.result.toolCalls),
        ...(options.transcriptDir ? {transcriptDir: options.transcriptDir} : {}),
        ...(options.error ? {error: options.error} : {}),
    });
}

/**
 * 定稿收集到的评测结果
 * @param collector 评测收集器
 */
export function finalizeEvalCollector(collector: EvalCollector | null): void {
    collector?.finalize();
}
