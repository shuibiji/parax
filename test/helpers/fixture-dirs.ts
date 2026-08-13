import {tmpdir} from "node:os";
import {join} from "node:path";

/**
 * Deliberately absent. If fixture setup fails before assigning a real directory,
 * child processes fail with ENOENT instead of inheriting the project cwd.
 */
export const UNINITIALIZED_DIR = join(tmpdir(), "parax-fixture-dir-not-initialized");
