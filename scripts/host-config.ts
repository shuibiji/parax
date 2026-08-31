/**
 * @fileoverview 定义并校验声明式宿主配置
 */

import type {Model} from "./models.ts";

/**
 * ParaX 支持的单个宿主配置
 */
export interface HostConfig {
    // 宿主唯一标识
    name: string;
    // 面向用户的宿主名称
    displayName: string;
    // 探测宿主安装状态的命令
    cliCommand: string;
    // 可选命令别名
    cliAliases?: string[];
    // 未显式指定时使用的模型行为族
    defaultModel: Model;

    // 全局安装根目录
    globalRoot: string;
    // 项目内 Skill 安装根目录
    localSkillRoot: string;
    // 仓库内宿主产物目录
    hostSubdir: string;
    // 是否使用环境变量定位运行时资产
    usesEnvVars: boolean;

    // 宿主 frontmatter 变换配置
    frontmatter: {
        // 字段保留或剥除模式
        mode: "allowlist" | "denylist";
        // 白名单模式保留字段
        keepFields?: string[];
        // 黑名单模式剥除字段
        stripFields?: string[];
        // 描述字段最大字符数
        descriptionLimit?: number | null;
        // 描述超限处理方式
        descriptionLimitBehavior?: "error" | "truncate" | "warn";
        // 额外注入字段
        extraFields?: Record<string, unknown>;
        // 模板字段到宿主字段的映射
        renameFields?: Record<string, string>;
        // 按 frontmatter 值注入字段的规则
        conditionalFields?: Array<{if: Record<string, unknown>; add: Record<string, unknown>}>;
    };

    // 宿主产物生成配置
    generation: {
        // 是否生成伴生元数据文件
        generateMetadata: boolean;
        // 元数据文件格式
        metadataFormat?: string | null;
        // 不生成的 Skill 目录
        skipSkills?: string[];
        // 只生成的 Skill 目录
        includeSkills?: string[];
    };

    // 渲染后按顺序执行的路径替换
    pathRewrites: Array<{from: string; to: string}>;
    // 工具名称替换
    toolRewrites?: Record<string, string>;
    // 需要清空的动态构建占位符
    suppressedResolvers?: string[];

    // 运行时资产配置
    runtimeRoot: {
        // 全局运行时链接资产
        globalSymlinks: string[];
        // 目录对应的显式文件清单
        globalFiles?: Record<string, string[]>;
    };
    // 项目内伴生资产目录
    sidecar?: {
        // 仓库相对路径
        path: string;
        // 伴生目录链接资产
        symlinks: string[];
    };

    // 宿主安装行为
    install: {
        // Skill 名称是否添加 parax 前缀
        prefixable: boolean;
        // 全局 Skill 发现目录
        globalSkillRoot?: string;
        // Skill 目录安装方式
        linkingStrategy: "real-dir-symlink" | "symlink-generated" | "marketplace-plugin";
        // 宿主原生插件身份
        plugin?: {
            // 插件命名空间
            name: string;
            // 本地市场名称
            marketplace: string;
        };
    };

    // Git 提交合著者签名行
    coAuthorTrailer?: string;
    // 跨模型调用的边界提示
    boundaryInstruction?: string;
    // 经验库功能级别
    learningsMode?: "full" | "basic";
    // 随宿主产物复制的静态文件
    staticFiles?: Record<string, string>;
    // 可选宿主适配器模块路径
    adapter?: string;
}

// 宿主名称格式
const NAME_REGEX = /^[a-z][a-z0-9-]*$/;

// 宿主路径字段格式
const PATH_REGEX = /^[a-zA-Z0-9_.\/${}~-]+$/;

// 宿主命令格式
const CLI_REGEX = /^[a-z][a-z0-9_-]*$/;

/**
 * 检查宿主路径字段是否可能逃出目标目录
 * @param field 字段名称
 * @param value 字段值
 * @returns 路径错误或空值
 */
function pathTraversalError(field: string, value: string): string | null {
    const segments = value.split("/");
    if (!value || segments.includes("..") || segments.includes(".") || value.startsWith("/")) {
        return `${field} '${value}' must be a non-empty repo-relative path without '.'/'..' segments or a leading '/'`;
    }
    return null;
}

/**
 * 校验单个宿主配置
 * @param config 宿主配置
 * @returns 字段错误列表
 */
export function validateHostConfig(config: HostConfig): string[] {
    const errors: string[] = [];

    if (!NAME_REGEX.test(config.name)) {
        errors.push(`name '${config.name}' must be lowercase alphanumeric with hyphens`);
    }
    if (!config.displayName) {
        errors.push("displayName is required");
    }
    if (!CLI_REGEX.test(config.cliCommand)) {
        errors.push(`cliCommand '${config.cliCommand}' contains invalid characters`);
    }
    for (const alias of config.cliAliases ?? []) {
        if (!CLI_REGEX.test(alias)) {
            errors.push(`cliAlias '${alias}' contains invalid characters`);
        }
    }
    // 路径字段同时接受字符集和目录遍历校验
    for (const [field, value] of [
        ["globalRoot", config.globalRoot],
        ["localSkillRoot", config.localSkillRoot],
        ["hostSubdir", config.hostSubdir],
        ...(config.install.globalSkillRoot
            ? [["install.globalSkillRoot", config.install.globalSkillRoot] as const]
            : []),
    ] as const) {
        if (!PATH_REGEX.test(value)) {
            errors.push(`${field} '${value}' contains invalid characters`);
        }
        const traversal = pathTraversalError(field, value);
        if (traversal) {
            errors.push(traversal);
        }
    }
    // 运行时链接资产同样限制在相对路径内
    for (const asset of config.runtimeRoot.globalSymlinks) {
        const error = pathTraversalError("runtimeRoot.globalSymlinks entry", asset);
        if (error) {
            errors.push(error);
        }
    }
    for (const [directory, files] of Object.entries(config.runtimeRoot.globalFiles ?? {})) {
        const directoryError = pathTraversalError("runtimeRoot.globalFiles dir", directory);
        if (directoryError) {
            errors.push(directoryError);
        }
        for (const file of files) {
            const fileError = pathTraversalError("runtimeRoot.globalFiles file", file);
            if (fileError) {
                errors.push(fileError);
            }
        }
    }
    if (!["allowlist", "denylist"].includes(config.frontmatter.mode)) {
        errors.push("frontmatter.mode must be 'allowlist' or 'denylist'");
    }
    if (![
        "real-dir-symlink",
        "symlink-generated",
        "marketplace-plugin",
    ].includes(config.install.linkingStrategy)) {
        errors.push("install.linkingStrategy must be 'real-dir-symlink', 'symlink-generated', or 'marketplace-plugin'");
    }
    if (config.install.linkingStrategy === "marketplace-plugin") {
        if (!config.install.plugin) {
            errors.push("install.plugin is required for marketplace-plugin");
        } else {
            if (!NAME_REGEX.test(config.install.plugin.name)) {
                errors.push(`install.plugin.name '${config.install.plugin.name}' must be lowercase alphanumeric with hyphens`);
            }
            if (!NAME_REGEX.test(config.install.plugin.marketplace)) {
                errors.push(`install.plugin.marketplace '${config.install.plugin.marketplace}' must be lowercase alphanumeric with hyphens`);
            }
        }
    } else if (config.install.plugin) {
        errors.push("install.plugin requires marketplace-plugin");
    }

    return errors;
}

/**
 * 校验全部宿主配置及唯一字段
 * @param configs 宿主配置列表
 * @returns 字段和唯一性错误列表
 */
export function validateAllConfigs(configs: HostConfig[]): string[] {
    const errors: string[] = [];

    for (const config of configs) {
        errors.push(...validateHostConfig(config).map((error) => `[${config.name}] ${error}`));
    }

    const seen: Record<"name" | "hostSubdir" | "globalRoot", Map<string, string>> = {
        name: new Map(),
        hostSubdir: new Map(),
        globalRoot: new Map(),
    };
    for (const config of configs) {
        for (const key of ["name", "hostSubdir", "globalRoot"] as const) {
            const value = config[key];
            const prior = seen[key].get(value);
            if (prior) {
                errors.push(`Duplicate ${key} '${value}' (${config.name} and ${prior})`);
            }
            seen[key].set(value, config.name);
        }
    }

    return errors;
}
