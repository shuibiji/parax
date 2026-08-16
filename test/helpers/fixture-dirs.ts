/** Shared constants for fixtures that build and install the real npm package. */
import {tmpdir} from "node:os";
import {join} from "node:path";

/**
 * Deliberately absent. If fixture setup fails before assigning a real directory,
 * child processes fail with ENOENT instead of inheriting the project cwd.
 */
export const UNINITIALIZED_DIR = join(tmpdir(), "parax-fixture-dir-not-initialized");

/**
 * Hook budget for fixtures that run `npm pack` plus a real install. Those take
 * seconds of disk and network work, so the 5s default hook timeout fails them
 * whenever the cache is cold or the suite runs them concurrently. The ceiling is
 * still low enough that an npm process hanging outright fails the run.
 */
export const PACK_INSTALL_TIMEOUT_MS = 120_000;
