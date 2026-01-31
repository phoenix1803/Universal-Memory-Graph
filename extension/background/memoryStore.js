import { DB_CONFIG, DEFAULT_SETTINGS, ACTIVITY_TYPES, NODE_STATUS } from '../shared/constants.js';
import { createNode, createEdge, createPermission, createNamespace, createActivityLog } from '../shared/schema.js';

class MemoryStore {
    constructor() {
        this.db = null;
        this.isInitialized = false;
        this.initPromise = null;
    }

    async init() {
        if (this.isInitialized) return;
        if (this.initPromise) return this.initPromise;

        this.initPromise = this._openDatabase();
        await this.initPromise;
        this.isInitialized = true;
        await this._initializeDefaults();
    }

    _openDatabase() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_CONFIG.NAME, DB_CONFIG.VERSION);

            request.onerror = () => reject(new Error('Failed to open database'));

            request.onsuccess = () => {
                this.db = request.result;
                resolve();
            };

            request.onupgradeneeded = (event) => {
                const db = event.target.result;
                this._createStores(db);
            };
        });
    }

    _createStores(db) {
        // Nodes
        if (!db.objectStoreNames.contains(DB_CONFIG.STORES.NODES)) {
            const nodesStore = db.createObjectStore(DB_CONFIG.STORES.NODES, { keyPath: 'id' });
            nodesStore.createIndex('namespace', 'namespace', { unique: false });
            nodesStore.createIndex('type', 'type', { unique: false });
            nodesStore.createIndex('status', 'status', { unique: false });
            nodesStore.createIndex('label', 'label', { unique: false });
            nodesStore.createIndex('createdAt', 'createdAt', { unique: false });
            nodesStore.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false });
            nodesStore.createIndex('importanceScore', 'importanceScore', { unique: false });
            nodesStore.createIndex('namespace_status', ['namespace', 'status'], { unique: false });
            nodesStore.createIndex('namespace_type', ['namespace', 'type'], { unique: false });
        }

        // Edges
        if (!db.objectStoreNames.contains(DB_CONFIG.STORES.EDGES)) {
            const edgesStore = db.createObjectStore(DB_CONFIG.STORES.EDGES, { keyPath: 'id' });
            edgesStore.createIndex('from', 'from', { unique: false });
            edgesStore.createIndex('to', 'to', { unique: false });
            edgesStore.createIndex('namespace', 'namespace', { unique: false });
            edgesStore.createIndex('relation', 'relation', { unique: false });
        }

        // Permissions
        if (!db.objectStoreNames.contains(DB_CONFIG.STORES.PERMISSIONS)) {
            const permissionsStore = db.createObjectStore(DB_CONFIG.STORES.PERMISSIONS, { keyPath: 'origin' });
            permissionsStore.createIndex('permissionLevel', 'permissionLevel', { unique: false });
        }

        // Namespaces
        if (!db.objectStoreNames.contains(DB_CONFIG.STORES.NAMESPACES)) {
            const namespacesStore = db.createObjectStore(DB_CONFIG.STORES.NAMESPACES, { keyPath: 'id' });
            namespacesStore.createIndex('name', 'name', { unique: true });
        }

        // Embeddings
        if (!db.objectStoreNames.contains(DB_CONFIG.STORES.EMBEDDINGS)) {
            db.createObjectStore(DB_CONFIG.STORES.EMBEDDINGS, { keyPath: 'nodeId' });
        }

        // Activity log
        if (!db.objectStoreNames.contains(DB_CONFIG.STORES.ACTIVITY_LOG)) {
            const activityStore = db.createObjectStore(DB_CONFIG.STORES.ACTIVITY_LOG, { keyPath: 'id' });
            activityStore.createIndex('timestamp', 'timestamp', { unique: false });
            activityStore.createIndex('type', 'type', { unique: false });
            activityStore.createIndex('origin', 'origin', { unique: false });
        }

        // Settings
        if (!db.objectStoreNames.contains(DB_CONFIG.STORES.SETTINGS)) {
            db.createObjectStore(DB_CONFIG.STORES.SETTINGS, { keyPath: 'key' });
        }
    }

    async _initializeDefaults() {
        const settings = await this.getSettings();
        if (!settings) {
            for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
                await this.setSetting(key, value);
            }
        }

        const defaultNs = await this.getNamespaceByName('default');
        if (!defaultNs) {
            await this.createNamespace({ name: 'default', description: 'Default namespace', isDefault: true });
        }
    }

    _promisifyRequest(request) {
        return new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    // Node operations

    async addNode(nodeData, origin = null) {
        await this.init();
        const node = createNode(nodeData);

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([DB_CONFIG.STORES.NODES, DB_CONFIG.STORES.ACTIVITY_LOG], 'readwrite');
            const nodesStore = transaction.objectStore(DB_CONFIG.STORES.NODES);
            const activityStore = transaction.objectStore(DB_CONFIG.STORES.ACTIVITY_LOG);

            nodesStore.add(node);
            activityStore.add(createActivityLog({
                type: ACTIVITY_TYPES.NODE_CREATED,
                origin,
                nodeId: node.id,
                namespace: node.namespace,
                details: { label: node.label, type: node.type }
            }));

            transaction.oncomplete = () => resolve(node);
            transaction.onerror = () => reject(transaction.error);
        });
    }

    async getNode(nodeId) {
        await this.init();
        const transaction = this.db.transaction(DB_CONFIG.STORES.NODES, 'readonly');
        const store = transaction.objectStore(DB_CONFIG.STORES.NODES);
        return this._promisifyRequest(store.get(nodeId));
    }

    async accessNode(nodeId, origin = null) {
        await this.init();
        const node = await this.getNode(nodeId);
        if (!node) return null;

        node.lastAccessedAt = Date.now();
        node.accessCount += 1;

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([DB_CONFIG.STORES.NODES, DB_CONFIG.STORES.ACTIVITY_LOG], 'readwrite');
            const nodesStore = transaction.objectStore(DB_CONFIG.STORES.NODES);
            const activityStore = transaction.objectStore(DB_CONFIG.STORES.ACTIVITY_LOG);

            nodesStore.put(node);
            activityStore.add(createActivityLog({
                type: ACTIVITY_TYPES.NODE_ACCESSED,
                origin,
                nodeId: node.id,
                namespace: node.namespace
            }));

            transaction.oncomplete = () => resolve(node);
            transaction.onerror = () => reject(transaction.error);
        });
    }

    async updateNode(nodeId, updates, origin = null) {
        await this.init();
        const node = await this.getNode(nodeId);
        if (!node) throw new Error(`Node not found: ${nodeId}`);

        const allowedUpdates = ['label', 'summary', 'metadata', 'importanceScore', 'status', 'type'];
        for (const key of allowedUpdates) {
            if (updates[key] !== undefined) {
                node[key] = updates[key];
            }
        }

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([DB_CONFIG.STORES.NODES, DB_CONFIG.STORES.ACTIVITY_LOG], 'readwrite');
            const nodesStore = transaction.objectStore(DB_CONFIG.STORES.NODES);
            const activityStore = transaction.objectStore(DB_CONFIG.STORES.ACTIVITY_LOG);

            nodesStore.put(node);
            activityStore.add(createActivityLog({
                type: ACTIVITY_TYPES.NODE_UPDATED,
                origin,
                nodeId: node.id,
                namespace: node.namespace,
                details: { updates: Object.keys(updates) }
            }));

            transaction.oncomplete = () => resolve(node);
            transaction.onerror = () => reject(transaction.error);
        });
    }

    async deleteNode(nodeId, origin = null) {
        await this.init();
        const node = await this.getNode(nodeId);
        if (!node) return false;

        const edges = await this.getEdgesForNode(nodeId);

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([
                DB_CONFIG.STORES.NODES,
                DB_CONFIG.STORES.EDGES,
                DB_CONFIG.STORES.EMBEDDINGS,
                DB_CONFIG.STORES.ACTIVITY_LOG
            ], 'readwrite');

            const nodesStore = transaction.objectStore(DB_CONFIG.STORES.NODES);
            const edgesStore = transaction.objectStore(DB_CONFIG.STORES.EDGES);
            const embeddingsStore = transaction.objectStore(DB_CONFIG.STORES.EMBEDDINGS);
            const activityStore = transaction.objectStore(DB_CONFIG.STORES.ACTIVITY_LOG);

            nodesStore.delete(nodeId);
            embeddingsStore.delete(nodeId);

            for (const edge of edges) {
                edgesStore.delete(edge.id);
            }

            activityStore.add(createActivityLog({
                type: ACTIVITY_TYPES.NODE_DELETED,
                origin,
                nodeId,
                namespace: node.namespace,
                details: { label: node.label, edgesDeleted: edges.length }
            }));

            transaction.oncomplete = () => resolve(true);
            transaction.onerror = () => reject(transaction.error);
        });
    }

    async archiveNode(nodeId) {
        return this.updateNode(nodeId, { status: NODE_STATUS.ARCHIVED });
    }

    async restoreNode(nodeId) {
        return this.updateNode(nodeId, { status: NODE_STATUS.ACTIVE });
    }

    async getNodesByNamespace(namespace, options = {}) {
        await this.init();
        const { includeArchived = false, types = null, limit = null } = options;

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(DB_CONFIG.STORES.NODES, 'readonly');
            const store = transaction.objectStore(DB_CONFIG.STORES.NODES);
            const index = store.index('namespace');
            const request = index.getAll(namespace);

            request.onsuccess = () => {
                let nodes = request.result;

                if (!includeArchived) {
                    nodes = nodes.filter(n => n.status === NODE_STATUS.ACTIVE);
                }

                if (types && types.length > 0) {
                    nodes = nodes.filter(n => types.includes(n.type));
                }

                nodes.sort((a, b) => b.lastAccessedAt - a.lastAccessedAt);

                if (limit) {
                    nodes = nodes.slice(0, limit);
                }

                resolve(nodes);
            };
            request.onerror = () => reject(request.error);
        });
    }

    async getAllNodes(options = {}) {
        await this.init();
        const { includeArchived = false, includeExpired = false, limit = null } = options;

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(DB_CONFIG.STORES.NODES, 'readonly');
            const store = transaction.objectStore(DB_CONFIG.STORES.NODES);
            const request = store.getAll();

            request.onsuccess = () => {
                let nodes = request.result;

                if (!includeArchived && !includeExpired) {
                    nodes = nodes.filter(n => n.status === NODE_STATUS.ACTIVE);
                } else if (!includeExpired) {
                    nodes = nodes.filter(n => n.status !== NODE_STATUS.EXPIRED);
                }

                nodes.sort((a, b) => b.lastAccessedAt - a.lastAccessedAt);

                if (limit) {
                    nodes = nodes.slice(0, limit);
                }

                resolve(nodes);
            };
            request.onerror = () => reject(request.error);
        });
    }

    async getNodeCounts(namespace = null) {
        await this.init();
        const nodes = namespace
            ? await this.getNodesByNamespace(namespace, { includeArchived: true })
            : await this.getAllNodes({ includeArchived: true, includeExpired: true });

        const counts = {
            total: nodes.length,
            active: 0,
            archived: 0,
            expired: 0,
            byType: {}
        };

        for (const node of nodes) {
            counts[node.status]++;
            counts.byType[node.type] = (counts.byType[node.type] || 0) + 1;
        }

        return counts;
    }

    // Edge operations

    async addEdge(edgeData, origin = null) {
        await this.init();

        const fromNode = await this.getNode(edgeData.from);
        const toNode = await this.getNode(edgeData.to);

        if (!fromNode) throw new Error(`Source node not found: ${edgeData.from}`);
        if (!toNode) throw new Error(`Target node not found: ${edgeData.to}`);

        const edge = createEdge({
            ...edgeData,
            namespace: edgeData.namespace || fromNode.namespace
        });

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([DB_CONFIG.STORES.EDGES, DB_CONFIG.STORES.ACTIVITY_LOG], 'readwrite');
            const edgesStore = transaction.objectStore(DB_CONFIG.STORES.EDGES);
            const activityStore = transaction.objectStore(DB_CONFIG.STORES.ACTIVITY_LOG);

            edgesStore.add(edge);
            activityStore.add(createActivityLog({
                type: ACTIVITY_TYPES.EDGE_CREATED,
                origin,
                edgeId: edge.id,
                namespace: edge.namespace,
                details: { from: edge.from, to: edge.to, relation: edge.relation }
            }));

            transaction.oncomplete = () => resolve(edge);
            transaction.onerror = () => reject(transaction.error);
        });
    }

    async getEdge(edgeId) {
        await this.init();
        const transaction = this.db.transaction(DB_CONFIG.STORES.EDGES, 'readonly');
        const store = transaction.objectStore(DB_CONFIG.STORES.EDGES);
        return this._promisifyRequest(store.get(edgeId));
    }

    async getEdgesForNode(nodeId) {
        await this.init();

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(DB_CONFIG.STORES.EDGES, 'readonly');
            const store = transaction.objectStore(DB_CONFIG.STORES.EDGES);
            const request = store.getAll();

            request.onsuccess = () => {
                const edges = request.result.filter(e => e.from === nodeId || e.to === nodeId);
                resolve(edges);
            };
            request.onerror = () => reject(request.error);
        });
    }

    async getEdgesByNamespace(namespace) {
        await this.init();
        const transaction = this.db.transaction(DB_CONFIG.STORES.EDGES, 'readonly');
        const store = transaction.objectStore(DB_CONFIG.STORES.EDGES);
        const index = store.index('namespace');
        return this._promisifyRequest(index.getAll(namespace));
    }

    async deleteEdge(edgeId, origin = null) {
        await this.init();
        const edge = await this.getEdge(edgeId);
        if (!edge) return false;

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([DB_CONFIG.STORES.EDGES, DB_CONFIG.STORES.ACTIVITY_LOG], 'readwrite');
            const edgesStore = transaction.objectStore(DB_CONFIG.STORES.EDGES);
            const activityStore = transaction.objectStore(DB_CONFIG.STORES.ACTIVITY_LOG);

            edgesStore.delete(edgeId);
            activityStore.add(createActivityLog({
                type: ACTIVITY_TYPES.EDGE_DELETED,
                origin,
                edgeId,
                namespace: edge.namespace
            }));

            transaction.oncomplete = () => resolve(true);
            transaction.onerror = () => reject(transaction.error);
        });
    }

    async getAllEdges() {
        await this.init();
        const transaction = this.db.transaction(DB_CONFIG.STORES.EDGES, 'readonly');
        const store = transaction.objectStore(DB_CONFIG.STORES.EDGES);
        return this._promisifyRequest(store.getAll());
    }

    // Permission operations

    async getPermission(origin) {
        await this.init();
        const transaction = this.db.transaction(DB_CONFIG.STORES.PERMISSIONS, 'readonly');
        const store = transaction.objectStore(DB_CONFIG.STORES.PERMISSIONS);
        return this._promisifyRequest(store.get(origin));
    }

    async setPermission(permissionData) {
        await this.init();
        const permission = createPermission(permissionData);

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([DB_CONFIG.STORES.PERMISSIONS, DB_CONFIG.STORES.ACTIVITY_LOG], 'readwrite');
            const permissionsStore = transaction.objectStore(DB_CONFIG.STORES.PERMISSIONS);
            const activityStore = transaction.objectStore(DB_CONFIG.STORES.ACTIVITY_LOG);

            permissionsStore.put(permission);
            activityStore.add(createActivityLog({
                type: ACTIVITY_TYPES.PERMISSION_GRANTED,
                origin: permission.origin,
                details: { level: permission.permissionLevel, namespaces: permission.namespaceAccess }
            }));

            transaction.oncomplete = () => resolve(permission);
            transaction.onerror = () => reject(transaction.error);
        });
    }

    async revokePermission(origin) {
        await this.init();

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([DB_CONFIG.STORES.PERMISSIONS, DB_CONFIG.STORES.ACTIVITY_LOG], 'readwrite');
            const permissionsStore = transaction.objectStore(DB_CONFIG.STORES.PERMISSIONS);
            const activityStore = transaction.objectStore(DB_CONFIG.STORES.ACTIVITY_LOG);

            permissionsStore.delete(origin);
            activityStore.add(createActivityLog({
                type: ACTIVITY_TYPES.PERMISSION_REVOKED,
                origin
            }));

            transaction.oncomplete = () => resolve(true);
            transaction.onerror = () => reject(transaction.error);
        });
    }

    async getAllPermissions() {
        await this.init();
        const transaction = this.db.transaction(DB_CONFIG.STORES.PERMISSIONS, 'readonly');
        const store = transaction.objectStore(DB_CONFIG.STORES.PERMISSIONS);
        return this._promisifyRequest(store.getAll());
    }

    // Namespace operations

    async createNamespace(data) {
        await this.init();
        const namespace = createNamespace(data);

        const transaction = this.db.transaction(DB_CONFIG.STORES.NAMESPACES, 'readwrite');
        const store = transaction.objectStore(DB_CONFIG.STORES.NAMESPACES);

        return new Promise((resolve, reject) => {
            const request = store.add(namespace);
            request.onsuccess = () => resolve(namespace);
            request.onerror = () => reject(request.error);
        });
    }

    async getNamespaceByName(name) {
        await this.init();
        const transaction = this.db.transaction(DB_CONFIG.STORES.NAMESPACES, 'readonly');
        const store = transaction.objectStore(DB_CONFIG.STORES.NAMESPACES);
        const index = store.index('name');
        return this._promisifyRequest(index.get(name));
    }

    async getAllNamespaces() {
        await this.init();
        const transaction = this.db.transaction(DB_CONFIG.STORES.NAMESPACES, 'readonly');
        const store = transaction.objectStore(DB_CONFIG.STORES.NAMESPACES);
        return this._promisifyRequest(store.getAll());
    }

    // Embedding operations

    async storeEmbedding(nodeId, embedding) {
        await this.init();
        const transaction = this.db.transaction(DB_CONFIG.STORES.EMBEDDINGS, 'readwrite');
        const store = transaction.objectStore(DB_CONFIG.STORES.EMBEDDINGS);

        return new Promise((resolve, reject) => {
            const request = store.put({ nodeId, embedding, updatedAt: Date.now() });
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    }

    async getEmbedding(nodeId) {
        await this.init();
        const transaction = this.db.transaction(DB_CONFIG.STORES.EMBEDDINGS, 'readonly');
        const store = transaction.objectStore(DB_CONFIG.STORES.EMBEDDINGS);
        const result = await this._promisifyRequest(store.get(nodeId));
        return result?.embedding || null;
    }

    async getAllEmbeddings() {
        await this.init();
        const transaction = this.db.transaction(DB_CONFIG.STORES.EMBEDDINGS, 'readonly');
        const store = transaction.objectStore(DB_CONFIG.STORES.EMBEDDINGS);
        return this._promisifyRequest(store.getAll());
    }

    // Activity log operations

    async getRecentActivity(limit = 50, origin = null) {
        await this.init();

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(DB_CONFIG.STORES.ACTIVITY_LOG, 'readonly');
            const store = transaction.objectStore(DB_CONFIG.STORES.ACTIVITY_LOG);
            const request = store.getAll();

            request.onsuccess = () => {
                let activities = request.result;

                if (origin) {
                    activities = activities.filter(a => a.origin === origin);
                }

                activities.sort((a, b) => b.timestamp - a.timestamp);
                resolve(activities.slice(0, limit));
            };
            request.onerror = () => reject(request.error);
        });
    }

    async clearOldActivity(maxAgeDays = 30) {
        await this.init();
        const cutoff = Date.now() - (maxAgeDays * 24 * 60 * 60 * 1000);

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(DB_CONFIG.STORES.ACTIVITY_LOG, 'readwrite');
            const store = transaction.objectStore(DB_CONFIG.STORES.ACTIVITY_LOG);
            const index = store.index('timestamp');
            const range = IDBKeyRange.upperBound(cutoff);

            let deleteCount = 0;
            const request = index.openCursor(range);

            request.onsuccess = (event) => {
                const cursor = event.target.result;
                if (cursor) {
                    cursor.delete();
                    deleteCount++;
                    cursor.continue();
                }
            };

            transaction.oncomplete = () => resolve(deleteCount);
            transaction.onerror = () => reject(transaction.error);
        });
    }

    // Settings operations

    async getSetting(key) {
        await this.init();
        const transaction = this.db.transaction(DB_CONFIG.STORES.SETTINGS, 'readonly');
        const store = transaction.objectStore(DB_CONFIG.STORES.SETTINGS);
        const result = await this._promisifyRequest(store.get(key));
        return result?.value;
    }

    async setSetting(key, value) {
        await this.init();
        const transaction = this.db.transaction(DB_CONFIG.STORES.SETTINGS, 'readwrite');
        const store = transaction.objectStore(DB_CONFIG.STORES.SETTINGS);

        return new Promise((resolve, reject) => {
            const request = store.put({ key, value });
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    }

    async getSettings() {
        await this.init();
        const transaction = this.db.transaction(DB_CONFIG.STORES.SETTINGS, 'readonly');
        const store = transaction.objectStore(DB_CONFIG.STORES.SETTINGS);
        const entries = await this._promisifyRequest(store.getAll());

        if (entries.length === 0) return null;

        const settings = {};
        for (const entry of entries) {
            settings[entry.key] = entry.value;
        }
        return settings;
    }

    // Utility operations

    async getStorageStats() {
        await this.init();

        const nodes = await this.getAllNodes({ includeArchived: true, includeExpired: true });
        const edges = await this.getAllEdges();
        const namespaces = await this.getAllNamespaces();
        const permissions = await this.getAllPermissions();

        const estimatedSize = JSON.stringify({ nodes, edges, namespaces, permissions }).length;

        return {
            nodeCount: nodes.length,
            edgeCount: edges.length,
            namespaceCount: namespaces.length,
            permissionCount: permissions.length,
            estimatedSizeBytes: estimatedSize
        };
    }

    async bulkUpdateNodes(nodes) {
        await this.init();

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(DB_CONFIG.STORES.NODES, 'readwrite');
            const store = transaction.objectStore(DB_CONFIG.STORES.NODES);

            for (const node of nodes) {
                store.put(node);
            }

            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
        });
    }

    async clearAllData() {
        await this.init();
        const stores = Object.values(DB_CONFIG.STORES);

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(stores, 'readwrite');

            for (const storeName of stores) {
                const store = transaction.objectStore(storeName);
                store.clear();
            }

            transaction.oncomplete = async () => {
                await this._initializeDefaults();
                resolve();
            };
            transaction.onerror = () => reject(transaction.error);
        });
    }

    async exportData() {
        await this.init();

        return {
            version: DB_CONFIG.VERSION,
            exportedAt: Date.now(),
            nodes: await this.getAllNodes({ includeArchived: true, includeExpired: true }),
            edges: await this.getAllEdges(),
            namespaces: await this.getAllNamespaces(),
            permissions: await this.getAllPermissions(),
            settings: await this.getSettings()
        };
    }

    close() {
        if (this.db) {
            this.db.close();
            this.db = null;
            this.isInitialized = false;
            this.initPromise = null;
        }
    }
}

export const memoryStore = new MemoryStore();
export default memoryStore;
