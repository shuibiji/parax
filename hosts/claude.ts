/**
 * @fileoverview Claude Code 宿主配置。
 *
 * npm 包由显式 setup 建立 ~/.parax/runtime，并把 collision-safe 的 parax-* 技能
 * 注册到个人 skills 目录。模板保留宿主中立的 ${PARAX_ROOT}；安装器把 Claude
 * canonical skill 固化到实际运行时根，不依赖官方插件环境变量。
 */
import type {HostConfig} from "../scripts/host-config.ts";

const claude: HostConfig = {
    name: "claude",
    displayName: "Claude Code",
    cliCommand: "claude",
    cliAliases: [],

    globalRoot: ".parax/runtime",
    localSkillRoot: ".claude/skills",
    hostSubdir: ".claude",
    usesEnvVars: false,

    frontmatter: {
        mode: "denylist",
        stripFields: [],
        descriptionLimit: null,
    },

    generation: {
        generateMetadata: false,
        skipSkills: [],
    },

    pathRewrites: [],
    toolRewrites: {},
    suppressedResolvers: [],

    runtimeRoot: {
        globalSymlinks: ["assets", "bin", "docs", "hosts", "lib", "scripts", "skills", "package.json"],
    },

    install: {
        prefixable: true,
        linkingStrategy: "real-dir-symlink",
    },

    coAuthorTrailer: "Co-Authored-By: Claude <noreply@anthropic.com>",
};

export default claude;
