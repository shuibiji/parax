/**
 * @fileoverview 定义 Claude Code 宿主配置
 */

import type {HostConfig} from "../scripts/host-config.ts";

// Claude Code 宿主配置
const claude: HostConfig = {
    name: "claude",
    displayName: "Claude Code",
    cliCommand: "claude",
    cliAliases: [],
    defaultModel: "claude",

    globalRoot: ".parax/runtime",
    localSkillRoot: ".claude/skills",
    hostSubdir: ".claude",
    usesEnvVars: false,

    frontmatter: {
        mode: "denylist",
        stripFields: ["preamble-tier"],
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
        globalSymlinks: ["assets", "bin", "docs", "hosts", "lib", "locales", "scripts", "skills", "package.json", "PARAX.md"],
    },

    install: {
        prefixable: true,
        linkingStrategy: "real-dir-symlink",
    },

    coAuthorTrailer: "Co-Authored-By: Claude <noreply@anthropic.com>",
};

export default claude;
