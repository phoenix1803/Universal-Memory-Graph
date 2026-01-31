(function () {
    'use strict';

    const MESSAGE_SOURCE = 'UNIVERSAL_MEMORY_GRAPH';
    const BRIDGE_SOURCE = 'UMG_BRIDGE';

    const VALID_MESSAGE_TYPES = [
        'REQUEST_MEMORY_ACCESS',
        'ADD_NODE',
        'ADD_EDGE',
        'QUERY_GRAPH',
        'QUERY_SEMANTIC',
        'UPDATE_NODE',
        'DELETE_NODE',
        'GET_NODE'
    ];

    const pendingRequests = new Map();
    let requestCounter = 0;

    function generateRequestId() {
        return `${Date.now()}-${++requestCounter}`;
    }

    function validateMessage(message) {
        if (!message || typeof message.type !== 'string') {
            return { valid: false, error: 'Invalid message format' };
        }
        if (!VALID_MESSAGE_TYPES.includes(message.type)) {
            return { valid: false, error: `Unknown message type: ${message.type}` };
        }
        if (message.payload !== undefined && typeof message.payload !== 'object') {
            return { valid: false, error: 'Payload must be an object' };
        }
        return { valid: true };
    }

    async function forwardToBackground(message) {
        return new Promise((resolve, reject) => {
            const requestId = generateRequestId();

            const timeout = setTimeout(() => {
                pendingRequests.delete(requestId);
                reject(new Error('Request timeout'));
            }, 30000);

            pendingRequests.set(requestId, { resolve, reject, timeout });

            chrome.runtime.sendMessage({
                source: MESSAGE_SOURCE,
                type: message.type,
                payload: message.payload,
                requestId
            }, (response) => {
                clearTimeout(timeout);
                pendingRequests.delete(requestId);

                if (chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message));
                } else {
                    resolve(response);
                }
            });
        });
    }

    function sendResponse(requestId, response) {
        window.postMessage({
            source: BRIDGE_SOURCE,
            type: 'RESPONSE',
            requestId,
            response
        }, window.location.origin);
    }

    function sendError(requestId, error) {
        window.postMessage({
            source: BRIDGE_SOURCE,
            type: 'ERROR',
            requestId,
            error: {
                message: error.message || error,
                code: error.code || 'UNKNOWN_ERROR'
            }
        }, window.location.origin);
    }

    async function handleWebpageMessage(event) {
        if (event.origin !== window.location.origin) return;
        if (event.source !== window) return;

        const message = event.data;
        if (!message || message.source !== 'WEBPAGE_UMG_REQUEST') return;

        const requestId = message.requestId;
        const validation = validateMessage(message);

        if (!validation.valid) {
            sendError(requestId, { message: validation.error, code: 'INVALID_REQUEST' });
            return;
        }

        try {
            const response = await forwardToBackground(message);
            sendResponse(requestId, response);
        } catch (error) {
            sendError(requestId, error);
        }
    }

    window.addEventListener('message', handleWebpageMessage, false);

    function injectClientAPI() {
        const script = document.createElement('script');
        script.textContent = `
(function() {
    'use strict';

    const BRIDGE_SOURCE = 'UMG_BRIDGE';
    const pendingRequests = new Map();
    let requestCounter = 0;

    function generateRequestId() {
        return 'req_' + Date.now() + '_' + (++requestCounter);
    }

    function sendRequest(type, payload) {
        return new Promise((resolve, reject) => {
            const requestId = generateRequestId();
            
            const timeout = setTimeout(() => {
                pendingRequests.delete(requestId);
                reject(new Error('Request timeout'));
            }, 30000);

            pendingRequests.set(requestId, { resolve, reject, timeout });

            window.postMessage({
                source: 'WEBPAGE_UMG_REQUEST',
                type,
                payload,
                requestId
            }, window.location.origin);
        });
    }

    window.addEventListener('message', function(event) {
        if (event.origin !== window.location.origin) return;
        if (!event.data || event.data.source !== BRIDGE_SOURCE) return;

        const { type, requestId, response, error } = event.data;
        const pending = pendingRequests.get(requestId);
        
        if (!pending) return;

        clearTimeout(pending.timeout);
        pendingRequests.delete(requestId);

        if (type === 'ERROR') {
            pending.reject(error);
        } else {
            pending.resolve(response);
        }
    });

    window.UniversalMemoryGraph = {
        requestAccess: function(options = {}) {
            return sendRequest('REQUEST_MEMORY_ACCESS', options);
        },

        addNode: function(node) {
            if (!node.type || !node.label) {
                return Promise.reject(new Error('Node must have type and label'));
            }
            return sendRequest('ADD_NODE', node);
        },

        addEdge: function(edge) {
            if (!edge.from || !edge.to || !edge.relation) {
                return Promise.reject(new Error('Edge must have from, to, and relation'));
            }
            return sendRequest('ADD_EDGE', edge);
        },

        query: function(query) {
            return sendRequest('QUERY_GRAPH', query);
        },

        semanticQuery: function(query) {
            return sendRequest('QUERY_SEMANTIC', query);
        },

        getNode: function(nodeId, options = {}) {
            return sendRequest('GET_NODE', { nodeId, ...options });
        },

        updateNode: function(nodeId, updates) {
            return sendRequest('UPDATE_NODE', { nodeId, updates });
        },

        deleteNode: function(nodeId) {
            return sendRequest('DELETE_NODE', { nodeId });
        },

        isAvailable: function() {
            return true;
        },

        version: '1.0.0'
    };

    Object.freeze(window.UniversalMemoryGraph);

    window.dispatchEvent(new CustomEvent('UniversalMemoryGraphReady', {
        detail: { version: '1.0.0' }
    }));
})();
`;
        (document.head || document.documentElement).appendChild(script);
        script.remove();
    }

    injectClientAPI();
})();
