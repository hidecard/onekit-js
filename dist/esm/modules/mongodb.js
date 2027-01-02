/**
 * Creates a document-native MongoDB adapter around a mongodb-compatible client.
 * MongoDB is intentionally not forced into the relational DatabaseAdapter contract.
 */
function createMongoDBAdapter(client, databaseName) {
    const database = client.db(databaseName);
    return {
        collection(name) {
            return database.collection(name);
        },
        async close() {
            await client.close?.();
        },
    };
}

export { createMongoDBAdapter };
//# sourceMappingURL=mongodb.js.map
