/**
 * @fileoverview 定义 Claude Code 宿主配置
 */

import {type HostConfig, RUNTIME_ASSETS} from "../scripts/host-config.ts";

// Claude 先复制文档，再复制宿主和库目录
const [assets, bin, hosts, lib, docs, ...rest] = RUNTIME_ASSETS;

// Claude Code 宿主配置
const claude: HostConfig = {
    name: "claude",
    skillPrefix: "/parax:",
    displayName: "Claude Code",
    cliCommand: "claude",
    cliAliases: [],
    defaultModel: "claude",

    globalRoot: ".parax/runtime",
    hostSubdir: ".claude",

    frontmatter: {
        mode: "denylist",
        stripFields: ["preamble-tier"],
        descriptionLimit: null,
    },

    generation: {
        generateMetadata: false,
    },

    pathRewrites: [],
    toolRewrites: {},

    runtimeRoot: {
        globalSymlinks: [assets, bin, docs, hosts, lib, ...rest],
    },

    install: {
        prefixable: true,
        linkingStrategy: "real-dir-symlink",
    },

    coAuthorTrailer: "Co-Authored-By: Claude <noreply@anthropic.com>",
};

export default claude;
