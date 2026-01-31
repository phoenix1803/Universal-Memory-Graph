// Node types
export const NODE_TYPES = Object.freeze({
    CONCEPT: 'Concept',
    PERSON: 'Person',
    PROJECT: 'Project',
    NOTE: 'Note',
    EVENT: 'Event'
});

export const NODE_STATUS = Object.freeze({
    ACTIVE: 'active',
    ARCHIVED: 'archived',
    EXPIRED: 'expired'
});

export const PERMISSION_LEVEL = Object.freeze({
    NONE: 'NONE',
    READ_ONLY: 'READ_ONLY',
    WRITE_ONLY: 'WRITE_ONLY',
    FULL: 'FULL'
});

export const MESSAGE_TYPES = Object.freeze({
    REQUEST_MEMORY_ACCESS: 'REQUEST_MEMORY_ACCESS',
    ADD_NODE: 'ADD_NODE',
    ADD_EDGE: 'ADD_EDGE',
    QUERY_GRAPH: 'QUERY_GRAPH',
    QUERY_SEMANTIC: 'QUERY_SEMANTIC',
    UPDATE_NODE: 'UPDATE_NODE',
    DELETE_NODE: 'DELETE_NODE',
    GET_NODE: 'GET_NODE',
    PERMISSION_RESPONSE: 'PERMISSION_RESPONSE',
    MEMORY_RESPONSE: 'MEMORY_RESPONSE',
    ERROR_RESPONSE: 'ERROR_RESPONSE'
});

export const ERROR_CODES = Object.freeze({
    PERMISSION_DENIED: 'PERMISSION_DENIED',
    PERMISSION_REQUIRED: 'PERMISSION_REQUIRED',
    INVALID_REQUEST: 'INVALID_REQUEST',
    NODE_NOT_FOUND: 'NODE_NOT_FOUND',
    EDGE_NOT_FOUND: 'EDGE_NOT_FOUND',
    NAMESPACE_MISMATCH: 'NAMESPACE_MISMATCH',
    STORAGE_ERROR: 'STORAGE_ERROR',
    VALIDATION_ERROR: 'VALIDATION_ERROR',
    EMBEDDING_UNAVAILABLE: 'EMBEDDING_UNAVAILABLE',
    UNKNOWN_ERROR: 'UNKNOWN_ERROR'
});

export const DB_CONFIG = Object.freeze({
    NAME: 'UniversalMemoryGraph',
    VERSION: 1,
    STORES: {
        NODES: 'nodes',
        EDGES: 'edges',
        PERMISSIONS: 'permissions',
        NAMESPACES: 'namespaces',
        EMBEDDINGS: 'embeddings',
        ACTIVITY_LOG: 'activityLog',
        SETTINGS: 'settings'
    }
});

export const DEFAULT_SETTINGS = Object.freeze({
    decayEnabled: true,
    decayLambda: 0.1,
    decayIntervalHours: 24,
    embeddingsEnabled: false,
    embeddingProvider: 'local',
    maxNodes: 10000,
    maxSearchResults: 50,
    archiveThreshold: 0.1,
    expireThreshold: 0.01,
    debugMode: false
});

export const PERFORMANCE = Object.freeze({
    MAX_NODES: 10000,
    LEXICAL_SEARCH_TARGET_MS: 200,
    SEMANTIC_SEARCH_TARGET_MS: 400,
    POPUP_OPEN_TARGET_MS: 100
});

export const DECAY = Object.freeze({
    MIN_SCORE: 0.001,
    MAX_SCORE: 1.0,
    BATCH_SIZE: 100,
    ARCHIVE_AFTER_DAYS: 30,
    EXPIRE_AFTER_DAYS: 90
});

export const SEARCH = Object.freeze({
    MIN_QUERY_LENGTH: 2,
    MAX_RESULTS: 50,
    SEMANTIC_TOP_K: 20,
    FUZZY_THRESHOLD: 0.6
});

export const EMBEDDING = Object.freeze({
    DIMENSION: 384,
    MAX_INPUT_LENGTH: 512,
    BATCH_SIZE: 10
});

export const ACTIVITY_TYPES = Object.freeze({
    NODE_CREATED: 'NODE_CREATED',
    NODE_UPDATED: 'NODE_UPDATED',
    NODE_DELETED: 'NODE_DELETED',
    NODE_ACCESSED: 'NODE_ACCESSED',
    NODE_ARCHIVED: 'NODE_ARCHIVED',
    NODE_RESTORED: 'NODE_RESTORED',
    EDGE_CREATED: 'EDGE_CREATED',
    EDGE_DELETED: 'EDGE_DELETED',
    PERMISSION_GRANTED: 'PERMISSION_GRANTED',
    PERMISSION_REVOKED: 'PERMISSION_REVOKED',
    DECAY_RUN: 'DECAY_RUN',
    SEARCH_PERFORMED: 'SEARCH_PERFORMED'
});

export const MESSAGE_SOURCE = 'UNIVERSAL_MEMORY_GRAPH';
