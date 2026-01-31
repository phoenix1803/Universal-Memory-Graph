import { MESSAGE_TYPES, ERROR_CODES, PERMISSION_LEVEL, MESSAGE_SOURCE } from '../shared/constants.js';
import { validateQuery, sanitizeInput } from '../shared/schema.js';
import { memoryStore } from './memoryStore.js';
import { permissionManager } from './permissionManager.js';
import { decayEngine } from './decayEngine.js';
import { searchEngine } from './searchEngine.js';
import { embeddingEngine } from './embeddingEngine.js';
import { createNamespaceFromOrigin, extractOrigin } from '../shared/utils.js';

async function initialize() {
    try {
        await memoryStore.init();
        await decayEngine.init();
        decayEngine.scheduleDecay();
        await embeddingEngine.init();
        console.log('Universal Memory Graph: Ready');
    } catch (error) {
        console.error('Initialization failed:', error);
    }
}

// Handle messages from content scripts
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.source !== MESSAGE_SOURCE) return false;

    const origin = sender.tab?.url ? extractOrigin(sender.tab.url) : null;
    if (!origin) {
        sendResponse(createError(ERROR_CODES.INVALID_REQUEST, 'Unable to determine origin'));
        return false;
    }

    handleMessage(message, origin, sender.tab)
        .then(response => sendResponse(response))
        .catch(error => {
            console.error('Message handling error:', error);
            sendResponse(createError(ERROR_CODES.UNKNOWN_ERROR, error.message));
        });

    return true;
});

// Handle messages from popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.source === 'POPUP') {
        handlePopupMessage(message)
            .then(response => sendResponse(response))
            .catch(error => {
                console.error('Popup message error:', error);
                sendResponse({ error: error.message });
            });
        return true;
    }
    return false;
});

async function handleMessage(message, origin, tab) {
    const { type, payload } = message;

    switch (type) {
        case MESSAGE_TYPES.REQUEST_MEMORY_ACCESS:
            return handlePermissionRequest(origin, payload);
        case MESSAGE_TYPES.ADD_NODE:
            return handleAddNode(origin, payload);
        case MESSAGE_TYPES.ADD_EDGE:
            return handleAddEdge(origin, payload);
        case MESSAGE_TYPES.QUERY_GRAPH:
            return handleQueryGraph(origin, payload);
        case MESSAGE_TYPES.QUERY_SEMANTIC:
            return handleSemanticQuery(origin, payload);
        case MESSAGE_TYPES.UPDATE_NODE:
            return handleUpdateNode(origin, payload);
        case MESSAGE_TYPES.DELETE_NODE:
            return handleDeleteNode(origin, payload);
        case MESSAGE_TYPES.GET_NODE:
            return handleGetNode(origin, payload);
        default:
            return createError(ERROR_CODES.INVALID_REQUEST, `Unknown message type: ${type}`);
    }
}

async function handlePermissionRequest(origin, payload) {
    const { requestedLevel = PERMISSION_LEVEL.READ_ONLY, namespaces = [] } = payload || {};

    const existing = await permissionManager.getPermission(origin);
    if (existing && existing.permissionLevel !== PERMISSION_LEVEL.NONE) {
        return { success: true, granted: true, permission: existing };
    }

    try {
        const result = await permissionManager.requestPermission(origin, {
            requestedLevel,
            namespaces,
            timestamp: Date.now()
        });

        return { success: true, granted: result.granted, permission: result.permission };
    } catch (error) {
        return { success: false, granted: false, error: error.message };
    }
}

async function handleAddNode(origin, payload) {
    const validation = await permissionManager.validateRequest(origin, 'write', payload.namespace);
    if (!validation.allowed) {
        return createError(validation.reason, validation.message);
    }

    const nodeData = {
        type: payload.type,
        label: sanitizeInput(payload.label),
        summary: payload.summary ? sanitizeInput(payload.summary) : '',
        metadata: payload.metadata || {},
        namespace: payload.namespace || createNamespaceFromOrigin(origin),
        importanceScore: payload.importanceScore ?? 0.5,
        sourceOrigin: origin
    };

    try {
        const node = await memoryStore.addNode(nodeData, origin);

        if (embeddingEngine.checkAvailability()) {
            embeddingEngine.generateEmbedding(node).catch(console.warn);
        }

        return {
            success: true,
            node: { id: node.id, label: node.label, type: node.type, namespace: node.namespace }
        };
    } catch (error) {
        return createError(ERROR_CODES.VALIDATION_ERROR, error.message);
    }
}

async function handleAddEdge(origin, payload) {
    const { from, to, relation, confidence, namespace } = payload;

    const fromNode = await memoryStore.getNode(from);
    if (!fromNode) {
        return createError(ERROR_CODES.NODE_NOT_FOUND, `Source node not found: ${from}`);
    }

    const targetNamespace = namespace || fromNode.namespace;

    const validation = await permissionManager.validateRequest(origin, 'write', targetNamespace);
    if (!validation.allowed) {
        return createError(validation.reason, validation.message);
    }

    try {
        const edge = await memoryStore.addEdge({
            from,
            to,
            relation: sanitizeInput(relation),
            confidence: confidence ?? 1.0,
            namespace: targetNamespace
        }, origin);

        return {
            success: true,
            edge: { id: edge.id, from: edge.from, to: edge.to, relation: edge.relation }
        };
    } catch (error) {
        return createError(ERROR_CODES.VALIDATION_ERROR, error.message);
    }
}

async function handleQueryGraph(origin, payload) {
    const { text, namespace, types, limit, includeArchived } = payload;

    const validation = await permissionManager.validateRequest(origin, 'read', namespace);
    if (!validation.allowed) {
        return createError(validation.reason, validation.message);
    }

    const queryValidation = validateQuery(payload);
    if (!queryValidation.valid) {
        return createError(ERROR_CODES.VALIDATION_ERROR, queryValidation.errors.join(', '));
    }

    try {
        const results = await searchEngine.lexicalSearch({ text, namespace, types, limit, includeArchived });

        for (const node of results.results) {
            memoryStore.accessNode(node.id, origin).catch(console.warn);
        }

        return {
            success: true,
            results: results.results.map(sanitizeNodeForResponse),
            total: results.total,
            query: results.query,
            duration: results.duration
        };
    } catch (error) {
        return createError(ERROR_CODES.STORAGE_ERROR, error.message);
    }
}

async function handleSemanticQuery(origin, payload) {
    const { text, namespace, types, limit } = payload;

    const validation = await permissionManager.validateRequest(origin, 'read', namespace);
    if (!validation.allowed) {
        return createError(validation.reason, validation.message);
    }

    try {
        const results = await searchEngine.semanticSearch({ text, namespace, types, limit });

        for (const node of results.results) {
            memoryStore.accessNode(node.id, origin).catch(console.warn);
        }

        return {
            success: true,
            results: results.results.map(sanitizeNodeForResponse),
            total: results.total,
            query: results.query,
            duration: results.duration,
            searchType: results.type
        };
    } catch (error) {
        if (error.message?.includes('embedding')) {
            return createError(ERROR_CODES.EMBEDDING_UNAVAILABLE, 'Semantic search unavailable');
        }
        return createError(ERROR_CODES.STORAGE_ERROR, error.message);
    }
}

async function handleUpdateNode(origin, payload) {
    const { nodeId, updates } = payload;

    const node = await memoryStore.getNode(nodeId);
    if (!node) {
        return createError(ERROR_CODES.NODE_NOT_FOUND, `Node not found: ${nodeId}`);
    }

    const validation = await permissionManager.validateRequest(origin, 'write', node.namespace);
    if (!validation.allowed) {
        return createError(validation.reason, validation.message);
    }

    const sanitizedUpdates = {};
    if (updates.label !== undefined) sanitizedUpdates.label = sanitizeInput(updates.label);
    if (updates.summary !== undefined) sanitizedUpdates.summary = sanitizeInput(updates.summary);
    if (updates.metadata !== undefined) sanitizedUpdates.metadata = updates.metadata;
    if (updates.importanceScore !== undefined) sanitizedUpdates.importanceScore = updates.importanceScore;
    if (updates.type !== undefined) sanitizedUpdates.type = updates.type;

    try {
        const updatedNode = await memoryStore.updateNode(nodeId, sanitizedUpdates, origin);

        if (sanitizedUpdates.label || sanitizedUpdates.summary) {
            embeddingEngine.invalidateCache(nodeId);
        }

        return { success: true, node: sanitizeNodeForResponse(updatedNode) };
    } catch (error) {
        return createError(ERROR_CODES.VALIDATION_ERROR, error.message);
    }
}

async function handleDeleteNode(origin, payload) {
    const { nodeId } = payload;

    const node = await memoryStore.getNode(nodeId);
    if (!node) {
        return createError(ERROR_CODES.NODE_NOT_FOUND, `Node not found: ${nodeId}`);
    }

    const validation = await permissionManager.validateRequest(origin, 'full', node.namespace);
    if (!validation.allowed) {
        return createError(validation.reason, validation.message);
    }

    try {
        await memoryStore.deleteNode(nodeId, origin);
        embeddingEngine.invalidateCache(nodeId);
        return { success: true, deleted: nodeId };
    } catch (error) {
        return createError(ERROR_CODES.STORAGE_ERROR, error.message);
    }
}

async function handleGetNode(origin, payload) {
    const { nodeId, includeRelations = false } = payload;

    const node = await memoryStore.getNode(nodeId);
    if (!node) {
        return createError(ERROR_CODES.NODE_NOT_FOUND, `Node not found: ${nodeId}`);
    }

    const validation = await permissionManager.validateRequest(origin, 'read', node.namespace);
    if (!validation.allowed) {
        return createError(validation.reason, validation.message);
    }

    const accessedNode = await memoryStore.accessNode(nodeId, origin);

    const response = { success: true, node: sanitizeNodeForResponse(accessedNode) };

    if (includeRelations) {
        const edges = await memoryStore.getEdgesForNode(nodeId);
        response.edges = edges.map(e => ({
            id: e.id,
            from: e.from,
            to: e.to,
            relation: e.relation,
            confidence: e.confidence
        }));
    }

    return response;
}

async function handlePopupMessage(message) {
    const { action, payload } = message;

    switch (action) {
        case 'getStats':
            return getExtensionStats();
        case 'getAllNodes':
            return memoryStore.getAllNodes(payload || {});
        case 'getNode':
            return memoryStore.getNode(payload.nodeId);
        case 'addNode':
            return memoryStore.addNode(payload);
        case 'updateNode':
            return memoryStore.updateNode(payload.nodeId, payload.updates);
        case 'deleteNode':
            return memoryStore.deleteNode(payload.nodeId);
        case 'archiveNode':
            return memoryStore.archiveNode(payload.nodeId);
        case 'restoreNode':
            return memoryStore.restoreNode(payload.nodeId);
        case 'getEdgesForNode':
            return memoryStore.getEdgesForNode(payload.nodeId);
        case 'addEdge':
            return memoryStore.addEdge(payload);
        case 'deleteEdge':
            return memoryStore.deleteEdge(payload.edgeId);
        case 'search':
            return searchEngine.lexicalSearch(payload);
        case 'semanticSearch':
            return searchEngine.semanticSearch(payload);
        case 'findRelated':
            return searchEngine.findRelated(payload.nodeId, payload);
        case 'getPermissions':
            return permissionManager.getAllPermissions();
        case 'getPendingRequests':
            return permissionManager.getPendingRequests();
        case 'grantPermission':
            return permissionManager.grantPermission(payload.origin, payload.level, payload.namespaces);
        case 'revokePermission':
            return permissionManager.revokePermission(payload.origin);
        case 'respondToRequest':
            return permissionManager.respondToRequest(payload.origin, payload.granted, payload.options);
        case 'getNamespaces':
            return memoryStore.getAllNamespaces();
        case 'createNamespace':
            return memoryStore.createNamespace(payload);
        case 'getRecentActivity':
            return memoryStore.getRecentActivity(payload?.limit || 50);
        case 'getDecayStats':
            return decayEngine.getDecayStats();
        case 'previewDecay':
            return decayEngine.previewDecay();
        case 'runDecay':
            return decayEngine.runDecay();
        case 'boostNode':
            return decayEngine.boostNode(payload.nodeId, payload.boost);
        case 'protectNode':
            return decayEngine.protectNode(payload.nodeId);
        case 'getSettings':
            return memoryStore.getSettings();
        case 'setSetting':
            return memoryStore.setSetting(payload.key, payload.value);
        case 'exportData':
            return memoryStore.exportData();
        case 'clearAllData':
            return memoryStore.clearAllData();
        default:
            return { error: `Unknown action: ${action}` };
    }
}

async function getExtensionStats() {
    const [storageStats, nodeCounts, decayStats, searchStats, embeddingStats] = await Promise.all([
        memoryStore.getStorageStats(),
        memoryStore.getNodeCounts(),
        decayEngine.getDecayStats(),
        searchEngine.getSearchStats(),
        embeddingEngine.getStats()
    ]);

    return {
        storage: storageStats,
        nodes: nodeCounts,
        decay: decayStats,
        search: searchStats,
        embeddings: embeddingStats
    };
}

function createError(code, message) {
    return { success: false, error: { code, message } };
}

function sanitizeNodeForResponse(node) {
    return {
        id: node.id,
        type: node.type,
        label: node.label,
        summary: node.summary,
        metadata: node.metadata,
        namespace: node.namespace,
        createdAt: node.createdAt,
        lastAccessedAt: node.lastAccessedAt,
        accessCount: node.accessCount,
        importanceScore: node.importanceScore,
        status: node.status,
        _score: node._score
    };
}

chrome.alarms.onAlarm.addListener((alarm) => {
    decayEngine.handleAlarm(alarm);
});

chrome.runtime.onInstalled.addListener((details) => {
    initialize();
});

chrome.runtime.onStartup.addListener(() => {
    initialize();
});

initialize();
