/**
 * @fileoverview 按连接管理同步写事务和嵌套保存点
 */
import type {Database} from "bun:sqlite";

const depths = new WeakMap<Database, number>();

/**
 * 在同一连接上提交同步操作，出错时回滚当前层
 * @param db 写连接
 * @param fn 事务内的同步操作
 */
export function withTransaction<T>(db: Database, fn: (db: Database) => T): T {
    const depth = depths.get(db) ?? 0;
    const point = `parax_${depth}`;
    db.exec(depth === 0 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${point}`);
    depths.set(db, depth + 1);
    try {
        const result = fn(db);
        db.exec(depth === 0 ? "COMMIT" : `RELEASE ${point}`);
        return result;
    } catch (error) {
        if (depth === 0) {
            db.exec("ROLLBACK");
        } else {
            db.exec(`ROLLBACK TO ${point}; RELEASE ${point}`);
        }
        throw error;
    } finally {
        if (depth === 0) {
            depths.delete(db);
        } else {
            depths.set(db, depth);
        }
    }
}
