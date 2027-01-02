function normalizeInsertId(value, stringifyBigIntIds) {
    if (typeof value !== 'bigint')
        return value;
    return stringifyBigIntIds ? value.toString() : Number(value);
}
function createTransaction(handle, options) {
    return {
        async query(statement, parameters = []) {
            return handle.prepare(statement).all(...parameters);
        },
        async execute(statement, parameters = []) {
            const result = handle.prepare(statement).run(...parameters);
            return {
                affectedRows: result.changes ?? 0,
                insertId: normalizeInsertId(result.lastInsertRowid, options.stringifyBigIntIds ?? true),
            };
        },
    };
}
/**
 * Wraps a better-sqlite3-compatible handle without bundling or importing a
 * SQLite driver. This keeps the core Fetch/browser build portable while making
 * the Node integration explicit and easy to replace with another driver.
 */
function createSQLiteAdapter(handle, options = {}) {
    const transaction = createTransaction(handle, options);
    return {
        query: transaction.query,
        execute: transaction.execute,
        async transaction(work) {
            await transaction.execute('BEGIN');
            try {
                const value = await work(transaction);
                await transaction.execute('COMMIT');
                return value;
            }
            catch (error) {
                try {
                    await transaction.execute('ROLLBACK');
                }
                catch {
                    // Preserve the original transaction failure.
                }
                throw error;
            }
        },
        async close() {
            await handle.close?.();
        },
    };
}

export { createSQLiteAdapter };
//# sourceMappingURL=sqlite.js.map
