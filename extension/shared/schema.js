import { NODE_TYPES, NODE_STATUS, PERMISSION_LEVEL } from './constants.js';

export function generateUUID() {
    return crypto.randomUUID();
}

export function timestamp() {
    return Date.now();
}

export function createNode(data) {
    const now = timestamp();

    const node = {
        id: data.id || generateUUID(),
        type: data.type,
        label: data.label,
        summary: data.summary || '',
        metadata: data.metadata || {},
        namespace: data.namespace,
        createdAt: data.createdAt || now,
        lastAccessedAt: data.lastAccessedAt || now,
        accessCount: data.accessCount || 0,
        importanceScore: data.importanceScore ?? 0.5,
        status: data.status || NODE_STATUS.ACTIVE,
        embedding: data.embedding || null,
        sourceOrigin: data.sourceOrigin || null
    };

    const validation = validateNode(node);
    if (!validation.valid) {
        throw new Error(`Invalid node: ${validation.errors.join(', ')}`);
    }

    return node;
}

export function createEdge(data) {
    const edge = {
        id: data.id || generateUUID(),
        from: data.from,
        to: data.to,
        relation: data.relation,
        confidence: data.confidence ?? 1.0,
        createdAt: data.createdAt || timestamp(),
        namespace: data.namespace,
        metadata: data.metadata || {}
    };

    const validation = validateEdge(edge);
    if (!validation.valid) {
        throw new Error(`Invalid edge: ${validation.errors.join(', ')}`);
    }

    return edge;
}

export function createPermission(data) {
    const permission = {
        origin: data.origin,
        permissionLevel: data.permissionLevel || PERMISSION_LEVEL.NONE,
        namespaceAccess: data.namespaceAccess || [],
        createdAt: data.createdAt || timestamp(),
        lastUsedAt: data.lastUsedAt || null,
        grantedBy: 'user'
    };

    const validation = validatePermission(permission);
    if (!validation.valid) {
        throw new Error(`Invalid permission: ${validation.errors.join(', ')}`);
    }

    return permission;
}

export function createNamespace(data) {
    return {
        id: data.id || generateUUID(),
        name: data.name,
        description: data.description || '',
        createdAt: data.createdAt || timestamp(),
        nodeCount: data.nodeCount || 0,
        isDefault: data.isDefault || false
    };
}

export function createActivityLog(data) {
    return {
        id: generateUUID(),
        type: data.type,
        timestamp: timestamp(),
        origin: data.origin || null,
        nodeId: data.nodeId || null,
        edgeId: data.edgeId || null,
        namespace: data.namespace || null,
        details: data.details || {},
        success: data.success !== false
    };
}

export function validateNode(node) {
    const errors = [];

    if (!node.id || typeof node.id !== 'string') {
        errors.push('id is required and must be a string');
    }

    if (!node.type || !Object.values(NODE_TYPES).includes(node.type)) {
        errors.push(`type must be one of: ${Object.values(NODE_TYPES).join(', ')}`);
    }

    if (!node.label || typeof node.label !== 'string' || node.label.trim().length === 0) {
        errors.push('label is required and must be a non-empty string');
    }

    if (node.label && node.label.length > 500) {
        errors.push('label must be 500 characters or less');
    }

    if (node.summary && typeof node.summary !== 'string') {
        errors.push('summary must be a string');
    }

    if (node.summary && node.summary.length > 5000) {
        errors.push('summary must be 5000 characters or less');
    }

    if (!node.namespace || typeof node.namespace !== 'string') {
        errors.push('namespace is required and must be a string');
    }

    if (typeof node.importanceScore !== 'number' || node.importanceScore < 0 || node.importanceScore > 1) {
        errors.push('importanceScore must be a number between 0 and 1');
    }

    if (!Object.values(NODE_STATUS).includes(node.status)) {
        errors.push(`status must be one of: ${Object.values(NODE_STATUS).join(', ')}`);
    }

    if (node.embedding !== null && !Array.isArray(node.embedding)) {
        errors.push('embedding must be null or an array');
    }

    return { valid: errors.length === 0, errors };
}

export function validateEdge(edge) {
    const errors = [];

    if (!edge.id || typeof edge.id !== 'string') {
        errors.push('id is required and must be a string');
    }

    if (!edge.from || typeof edge.from !== 'string') {
        errors.push('from is required and must be a string (nodeId)');
    }

    if (!edge.to || typeof edge.to !== 'string') {
        errors.push('to is required and must be a string (nodeId)');
    }

    if (edge.from === edge.to) {
        errors.push('from and to cannot be the same node');
    }

    if (!edge.relation || typeof edge.relation !== 'string' || edge.relation.trim().length === 0) {
        errors.push('relation is required and must be a non-empty string');
    }

    if (typeof edge.confidence !== 'number' || edge.confidence < 0 || edge.confidence > 1) {
        errors.push('confidence must be a number between 0 and 1');
    }

    if (!edge.namespace || typeof edge.namespace !== 'string') {
        errors.push('namespace is required and must be a string');
    }

    return { valid: errors.length === 0, errors };
}

export function validatePermission(permission) {
    const errors = [];

    if (!permission.origin || typeof permission.origin !== 'string') {
        errors.push('origin is required and must be a string');
    }

    if (!Object.values(PERMISSION_LEVEL).includes(permission.permissionLevel)) {
        errors.push(`permissionLevel must be one of: ${Object.values(PERMISSION_LEVEL).join(', ')}`);
    }

    if (!Array.isArray(permission.namespaceAccess)) {
        errors.push('namespaceAccess must be an array');
    }

    return { valid: errors.length === 0, errors };
}

export function validateQuery(query) {
    const errors = [];

    if (query.text !== undefined && typeof query.text !== 'string') {
        errors.push('text must be a string');
    }

    if (query.namespace !== undefined && typeof query.namespace !== 'string') {
        errors.push('namespace must be a string');
    }

    if (query.types !== undefined) {
        if (!Array.isArray(query.types)) {
            errors.push('types must be an array');
        } else {
            const invalidTypes = query.types.filter(t => !Object.values(NODE_TYPES).includes(t));
            if (invalidTypes.length > 0) {
                errors.push(`Invalid types: ${invalidTypes.join(', ')}`);
            }
        }
    }

    if (query.limit !== undefined && (typeof query.limit !== 'number' || query.limit < 1)) {
        errors.push('limit must be a positive number');
    }

    if (query.includeArchived !== undefined && typeof query.includeArchived !== 'boolean') {
        errors.push('includeArchived must be a boolean');
    }

    return { valid: errors.length === 0, errors };
}

export function sanitizeInput(input) {
    if (typeof input !== 'string') return '';
    return input.trim().slice(0, 10000);
}

export function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
}
