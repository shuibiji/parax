/**
 * @fileoverview 定义 Claude Code 宿主配置
 */

import {type HostConfig, RUNTIME_ASSETS} from "../scripts/host-config.ts";

// Claude Code 宿主配置
const claude: HostConfig = {
    name: "claude",
    skillPrefix: "/parax:",
    displayName: "Claude Code",
    cliCommand: "claude",
    defaultModel: "claude",

    globalRoot: ".parax/runtimes/claude",
    hostSubdir: ".claude",

    frontmatter: {
        mode: "denylist",
        stripFields: ["preamble-tier"],
    },

    generation: {
        generateMetadata: false,
    },

    pathRewrites: [],

    runtimeRoot: {
        globalSymlinks: [...RUNTIME_ASSETS],
    },

    install: {
        linkingStrategy: "real-dir-symlink",
    },

    coAuthorTrailer: "Co-Authored-By: Claude <noreply@anthropic.com>",
};

export default claude;
