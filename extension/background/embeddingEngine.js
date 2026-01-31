import { EMBEDDING } from '../shared/constants.js';
import { memoryStore } from './memoryStore.js';
import { normalizeVector, chunk } from '../shared/utils.js';

class EmbeddingEngine {
    constructor() {
        this.isAvailable = false;
        this.provider = null;
        this.dimension = EMBEDDING.DIMENSION;
        this.cache = new Map();
        this.pendingGenerations = new Map();
    }

    async init() {
        const settings = await memoryStore.getSettings();

        if (!settings?.embeddingsEnabled) {
            this.isAvailable = false;
            return;
        }

        const providerName = settings.embeddingProvider || 'local';

        try {
            await this.initProvider(providerName);
            this.isAvailable = true;
        } catch (error) {
            console.warn('Failed to initialize embedding provider:', error);
            this.isAvailable = false;
        }
    }

    async initProvider(providerName) {
        // Currently only local provider is available
        this.provider = new LocalEmbeddingProvider(this.dimension);
    }

    checkAvailability() {
        return this.isAvailable && this.provider !== null;
    }

    async generateEmbedding(node, connectedNodes = []) {
        if (!this.checkAvailability()) return null;

        const cacheKey = this.getCacheKey(node);
        if (this.cache.has(cacheKey)) {
            return this.cache.get(cacheKey);
        }

        if (this.pendingGenerations.has(node.id)) {
            return this.pendingGenerations.get(node.id);
        }

        const input = this.createEmbeddingInput(node, connectedNodes);
        const generatePromise = this._generate(input, node.id);
        this.pendingGenerations.set(node.id, generatePromise);

        try {
            const embedding = await generatePromise;
            this.cache.set(cacheKey, embedding);
            await memoryStore.storeEmbedding(node.id, embedding);
            return embedding;
        } finally {
            this.pendingGenerations.delete(node.id);
        }
    }

    async _generate(input, nodeId) {
        try {
            const embedding = await this.provider.embed(input);
            return normalizeVector(embedding);
        } catch (error) {
            console.error(`Failed to generate embedding for node ${nodeId}:`, error);
            return null;
        }
    }

    createEmbeddingInput(node, connectedNodes) {
        const parts = [node.label];

        if (node.summary) {
            parts.push(node.summary);
        }

        if (connectedNodes.length > 0) {
            const connectedLabels = connectedNodes
                .slice(0, 5)
                .map(n => n.label)
                .join(' ');
            parts.push(connectedLabels);
        }

        let input = parts.join(' ');
        if (input.length > EMBEDDING.MAX_INPUT_LENGTH) {
            input = input.slice(0, EMBEDDING.MAX_INPUT_LENGTH);
        }

        return input;
    }

    getCacheKey(node) {
        return `${node.id}:${node.label}:${node.summary || ''}`.slice(0, 200);
    }

    async getEmbedding(nodeId) {
        const stored = await memoryStore.getEmbedding(nodeId);
        if (stored) return stored;

        const node = await memoryStore.getNode(nodeId);
        if (!node) return null;

        return this.generateEmbedding(node);
    }

    async generateQueryEmbedding(query) {
        if (!this.checkAvailability()) return null;

        try {
            const embedding = await this.provider.embed(query);
            return normalizeVector(embedding);
        } catch (error) {
            console.error('Failed to generate query embedding:', error);
            return null;
        }
    }

    async batchGenerateEmbeddings(nodes) {
        if (!this.checkAvailability()) return new Map();

        const results = new Map();
        const batches = chunk(nodes, EMBEDDING.BATCH_SIZE);

        for (const batch of batches) {
            const promises = batch.map(async (node) => {
                const embedding = await this.generateEmbedding(node);
                if (embedding) {
                    results.set(node.id, embedding);
                }
            });

            await Promise.all(promises);
            await new Promise(resolve => setTimeout(resolve, 0));
        }

        return results;
    }

    invalidateCache(nodeId) {
        for (const [key] of this.cache.entries()) {
            if (key.startsWith(nodeId + ':')) {
                this.cache.delete(key);
            }
        }
    }

    clearCache() {
        this.cache.clear();
    }

    async getStats() {
        const allEmbeddings = await memoryStore.getAllEmbeddings();

        return {
            isAvailable: this.isAvailable,
            provider: this.provider?.name || 'none',
            dimension: this.dimension,
            storedCount: allEmbeddings.length,
            cachedCount: this.cache.size,
            pendingCount: this.pendingGenerations.size
        };
    }
}

// Simple bag-of-words embedding provider (always available as fallback)
class LocalEmbeddingProvider {
    constructor(dimension) {
        this.name = 'local';
        this.dimension = dimension;
    }

    async embed(text) {
        const tokens = text
            .toLowerCase()
            .replace(/[^\w\s]/g, ' ')
            .split(/\s+/)
            .filter(t => t.length > 1);

        const vector = new Array(this.dimension).fill(0);

        for (const token of tokens) {
            const hash = this.hashString(token);
            const index = Math.abs(hash) % this.dimension;
            vector[index] += 1;
        }

        const maxCount = Math.max(...vector, 1);
        for (let i = 0; i < vector.length; i++) {
            if (vector[i] > 0) {
                vector[i] = 0.5 + 0.5 * (vector[i] / maxCount);
            }
        }

        return vector;
    }

    hashString(str) {
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            const char = str.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash;
        }
        return hash;
    }
}

export const embeddingEngine = new EmbeddingEngine();
export default embeddingEngine;
