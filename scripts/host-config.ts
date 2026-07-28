/**
 * @fileoverview 宿主配置的接口与校验器(声明式宿主体系的地基)。
 *
 * 每个受支持的宿主(Claude、Codex,将来更多)在 hosts/*.ts 各有一份带类型的
 * HostConfig。本文件只放两样:接口定义、校验函数。注册与查找在 hosts/index.ts。
 *
 * 架构:
 *   hosts/*.ts  →  hosts/index.ts  →  host-config.ts(本文件)
 *        │                                    │
 *        └── 带类型的配置 ──────────────────→ 消费方:scripts/gen-skill-docs.ts、
 *                                              setup.ts、bin/parax-platform-detect.ts、
 *                                              bin/parax-uninstall.ts、
 *                                              scripts/host-config-export.ts
 *
 * 字段是骨架(加宿主只填表,机器不改);哪些字段今天真有机器在读,见各消费方。
 */

export interface HostConfig {
    /** 宿主唯一标识(如 'codex')。必须与 hosts/ 下的文件名一致。 */
    name: string;
    /** 给人看的名字(界面/日志用,如 'OpenAI Codex CLI')。 */
    displayName: string;
    /** 探测宿主装没装的命令名(`command -v` 用,如 'codex')。 */
    cliCommand: string;
    /** 命令别名(有的宿主二进制不止一个名字)。 */
    cliAliases?: string[];

    // --- 路径配置 ---
    /** 全局安装根,相对 $HOME(如 '.codex/skills/parax')。 */
    globalRoot: string;
    /** 项目内安装根,相对仓库根(如 '.agents/skills/parax')。 */
    localSkillRoot: string;
    /** 本仓库内该宿主产物的生成目录(如 '.agents')。 */
    hostSubdir: string;
    /** 是否依赖 $PARAX_ROOT 类环境变量定位运行时资产(非 Claude 宿主为 true)。 */
    usesEnvVars: boolean;

    // --- frontmatter 变换 ---
    frontmatter: {
        /** 'allowlist':只留 keepFields;'denylist':剥掉 stripFields。 */
        mode: "allowlist" | "denylist";
        /** 保留字段(allowlist 模式)。 */
        keepFields?: string[];
        /** 剥除字段(denylist 模式)。 */
        stripFields?: string[];
        /** description 字段的最大字符数;null = 不限。 */
        descriptionLimit?: number | null;
        /** 超限时的处置。默认 'error'。 */
        descriptionLimitBehavior?: "error" | "truncate" | "warn";
        /** 额外注入的 frontmatter 字段(宿主级)。 */
        extraFields?: Record<string, unknown>;
        /** 字段名映射(模板字段名 → 该宿主字段名)。 */
        renameFields?: Record<string, string>;
        /** 按模板 frontmatter 值条件加字段。 */
        conditionalFields?: Array<{ if: Record<string, unknown>; add: Record<string, unknown> }>;
    };

    // --- 生成 ---
    generation: {
        /** 是否生成伴生元数据文件(如 Codex 的 openai.yaml)。 */
        generateMetadata: boolean;
        /** 元数据文件格式(如 'openai.yaml')。 */
        metadataFormat?: string | null;
        /** 不给这个宿主生成的技能目录(denylist)。 */
        skipSkills?: string[];
        /** 只给这个宿主生成的技能目录(allowlist;并集逻辑:include 减 skip)。 */
        includeSkills?: string[];
    };

    // --- 内容改写 ---
    /** 渲染后按字面替换的路径(顺序执行,replaceAll)。 */
    pathRewrites: Array<{ from: string; to: string }>;
    /** 工具名替换。 */
    toolRewrites?: Record<string, string>;
    /** 这个宿主要清空的解析器名(RESOLVERS 注册表里的占位符名)。 */
    suppressedResolvers?: string[];

    // --- 运行时资产 ---
    runtimeRoot: {
        /** 全局安装时要链接进宿主根的目录/文件(显式名单,不用 glob)。 */
        globalSymlinks: string[];
        /** 目录 → 显式文件名单(只链个别文件时用)。 */
        globalFiles?: Record<string, string[]>;
    };
    /** 项目内伴生目录(如 Codex 读 .agents/skills/parax)。 */
    sidecar?: {
        /** 伴生路径,相对仓库根。 */
        path: string;
        /** 要链进伴生目录的资产(与全局名单可不同)。 */
        symlinks: string[];
    };

    // --- 安装行为 ---
    install: {
        /** 技能名是否加 parax- 前缀。 */
        prefixable: boolean;
        /** 链接方式:'real-dir-symlink' = 真目录里放 SKILL.md 链接;'symlink-generated' = 整目录链接生成物。 */
        linkingStrategy: "real-dir-symlink" | "symlink-generated";
    };

    // --- 宿主级行为配置 ---
    /** git 提交合著者签名行。 */
    coAuthorTrailer?: string;
    /** 防串台边界提示词(跨模型调用时喂给对方)。 */
    boundaryInstruction?: string;
    /** 经验库形态:'full' = 跨项目检索,'basic' = 单项目。 */
    learningsMode?: "full" | "basic";
    /** 随生成技能一起拷贝的静态文件(目标相对路径 → 源相对路径)。 */
    staticFiles?: Record<string, string>;
    /** 复杂变换的宿主适配器模块路径(声明位,按需实现)。 */
    adapter?: string;
}

// --- 校验 ---

const NAME_REGEX = /^[a-z][a-z0-9-]*$/;
const PATH_REGEX = /^[a-zA-Z0-9_.\/${}~-]+$/;
const CLI_REGEX = /^[a-z][a-z0-9_-]*$/;

/**
 * 路径遍历防护:hostSubdir/globalRoot/localSkillRoot 都会拼进 symlink/write/rmSync
 * 的目标(setup/build/uninstall)。字符集正则放行 . 和 ..,不足以防"删到仓库外"或
 * "删源目录"——这里额外要求:非空、无 . 或 .. 段、不以 / 打头。命中返回错误串,否则 null。
 */
function pathTraversalError(field: string, value: string): string | null {
    const segs = value.split("/");
    if (!value || segs.includes("..") || segs.includes(".") || value.startsWith("/")) {
        return `${field} '${value}' must be a non-empty repo-relative path without '.'/'..' segments or a leading '/'`;
    }
    return null;
}

/** 单份配置的字段合法性(报错清单;空数组 = 合法)。 */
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
    // 三个路径字段:先字符集,再遍历防护(两道都过才合法)。
    for (const [field, value] of [["globalRoot", config.globalRoot], ["localSkillRoot", config.localSkillRoot], ["hostSubdir", config.hostSubdir]] as const) {
        if (!PATH_REGEX.test(value)) {
            errors.push(`${field} '${value}' contains invalid characters`);
        }
        const traversal = pathTraversalError(field, value);
        if (traversal) {
            errors.push(traversal);
        }
    }
    // 运行时资产名单也拼进 symlink 源/目标(setup 建运行时根),同样防遍历。
    for (const asset of config.runtimeRoot.globalSymlinks) {
        const err = pathTraversalError("runtimeRoot.globalSymlinks entry", asset);
        if (err) {
            errors.push(err);
        }
    }
    for (const [dir, files] of Object.entries(config.runtimeRoot.globalFiles ?? {})) {
        const dirErr = pathTraversalError("runtimeRoot.globalFiles dir", dir);
        if (dirErr) {
            errors.push(dirErr);
        }
        for (const f of files) {
            const fErr = pathTraversalError("runtimeRoot.globalFiles file", f);
            if (fErr) {
                errors.push(fErr);
            }
        }
    }
    if (!["allowlist", "denylist"].includes(config.frontmatter.mode)) {
        errors.push("frontmatter.mode must be 'allowlist' or 'denylist'");
    }
    if (!["real-dir-symlink", "symlink-generated"].includes(config.install.linkingStrategy)) {
        errors.push("install.linkingStrategy must be 'real-dir-symlink' or 'symlink-generated'");
    }

    return errors;
}

/** 全体配置的交叉校验:字段合法 + name/hostSubdir/globalRoot 三键唯一。 */
export function validateAllConfigs(configs: HostConfig[]): string[] {
    const errors: string[] = [];

    for (const config of configs) {
        errors.push(...validateHostConfig(config).map((e) => `[${config.name}] ${e}`));
    }

    const seen: Record<"name" | "hostSubdir" | "globalRoot", Map<string, string>> = {
        name: new Map(),
        hostSubdir: new Map(),
        globalRoot: new Map(),
    };
    for (const config of configs) {
        for (const key of ["name", "hostSubdir", "globalRoot"] as const) {
            const val = config[key];
            const prior = seen[key].get(val);
            if (prior) {
                errors.push(`Duplicate ${key} '${val}' (${config.name} and ${prior})`);
            }
            seen[key].set(val, config.name);
        }
    }

    return errors;
}
