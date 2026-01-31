import { SEARCH, NODE_STATUS, ACTIVITY_TYPES } from '../shared/constants.js';
import { memoryStore } from './memoryStore.js';
import { embeddingEngine } from './embeddingEngine.js';
import { createActivityLog } from '../shared/schema.js';
import { tokenize, stringSimilarity, cosineSimilarity, createTimer } from '../shared/utils.js';

class SearchEngine {
    constructor() {
        this.lastSearchTime = null;
    }

    async lexicalSearch(query) {
        const timer = createTimer();

        const {
            text = '',
            namespace = null,
            types = null,
            status = [NODE_STATUS.ACTIVE],
            limit = SEARCH.MAX_RESULTS,
            sortBy = 'relevance'
        } = query;

        if (!text || text.trim().length < SEARCH.MIN_QUERY_LENGTH) {
            return {
                results: [],
                total: 0,
                query: text,
                duration: timer.stop(),
                error: 'Query too short'
            };
        }

        const searchText = text.toLowerCase().trim();
        const queryTokens = tokenize(searchText);

        let nodes;
        if (namespace) {
            nodes = await memoryStore.getNodesByNamespace(namespace, {
                includeArchived: status.includes(NODE_STATUS.ARCHIVED)
            });
        } else {
            nodes = await memoryStore.getAllNodes({
                includeArchived: status.includes(NODE_STATUS.ARCHIVED),
                includeExpired: status.includes(NODE_STATUS.EXPIRED)
            });
        }

        if (types && types.length > 0) {
            nodes = nodes.filter(n => types.includes(n.type));
        }

        nodes = nodes.filter(n => status.includes(n.status));

        const scored = nodes.map(node => {
            const score = this.calculateLexicalScore(node, searchText, queryTokens);
            return { node, score };
        });

        let results = scored
            .filter(item => item.score > 0)
            .sort((a, b) => {
                if (sortBy === 'recency') return b.node.lastAccessedAt - a.node.lastAccessedAt;
                if (sortBy === 'importance') return b.node.importanceScore - a.node.importanceScore;
                return b.score - a.score;
            });

        const total = results.length;
        results = results.slice(0, limit);

        const duration = timer.stop();
        this.lastSearchTime = Date.now();

        await this.logSearch('lexical', text, results.length, duration);

        return {
            results: results.map(r => ({ ...r.node, _score: r.score })),
            total,
            query: text,
            duration,
            type: 'lexical'
        };
    }

    calculateLexicalScore(node, searchText, queryTokens) {
        let score = 0;

        const label = node.label.toLowerCase();
        const summary = (node.summary || '').toLowerCase();

        if (label === searchText) {
            score += 100;
        } else if (label.includes(searchText)) {
            score += 50;
        } else if (searchText.includes(label)) {
            score += 30;
        }

        if (summary.includes(searchText)) {
            score += 20;
        }

        const labelTokens = tokenize(label);
        const summaryTokens = tokenize(summary);

        for (const queryToken of queryTokens) {
            for (const labelToken of labelTokens) {
                if (labelToken === queryToken) {
                    score += 10;
                } else if (labelToken.includes(queryToken) || queryToken.includes(labelToken)) {
                    score += 5;
                } else {
                    const similarity = stringSimilarity(labelToken, queryToken);
                    if (similarity > SEARCH.FUZZY_THRESHOLD) {
                        score += similarity * 3;
                    }
                }
            }

            for (const summaryToken of summaryTokens) {
                if (summaryToken === queryToken) {
                    score += 3;
                } else if (summaryToken.includes(queryToken)) {
                    score += 1;
                }
            }
        }

        if (node.metadata) {
            const metaStr = JSON.stringify(node.metadata).toLowerCase();
            if (metaStr.includes(searchText)) {
                score += 5;
            }
        }

        score *= (0.5 + node.importanceScore * 0.5);

        const daysSinceAccess = (Date.now() - node.lastAccessedAt) / (1000 * 60 * 60 * 24);
        if (daysSinceAccess < 7) {
            score *= 1.1;
        }

        return score;
    }

    async semanticSearch(query) {
        const timer = createTimer();

        const {
            text = '',
            namespace = null,
            types = null,
            limit = SEARCH.SEMANTIC_TOP_K,
            minSimilarity = 0.3
        } = query;

        if (!embeddingEngine.checkAvailability()) {
            const lexicalResults = await this.lexicalSearch(query);
            return {
                ...lexicalResults,
                type: 'lexical-fallback',
                fallbackReason: 'Embeddings unavailable'
            };
        }

        const queryEmbedding = await embeddingEngine.generateQueryEmbedding(text);
        if (!queryEmbedding) {
            const lexicalResults = await this.lexicalSearch(query);
            return {
                ...lexicalResults,
                type: 'lexical-fallback',
                fallbackReason: 'Failed to generate query embedding'
            };
        }

        let nodes;
        if (namespace) {
            nodes = await memoryStore.getNodesByNamespace(namespace, { includeArchived: false });
        } else {
            nodes = await memoryStore.getAllNodes({ includeArchived: false });
        }

        if (types && types.length > 0) {
            nodes = nodes.filter(n => types.includes(n.type));
        }

        const scored = [];
        for (const node of nodes) {
            let embedding = await memoryStore.getEmbedding(node.id);

            if (!embedding) {
                embedding = await embeddingEngine.generateEmbedding(node);
            }

            if (embedding) {
                const similarity = cosineSimilarity(queryEmbedding, embedding);
                if (similarity >= minSimilarity) {
                    scored.push({ node, similarity });
                }
            }
        }

        scored.sort((a, b) => b.similarity - a.similarity);

        const total = scored.length;
        const results = scored.slice(0, limit);

        const duration = timer.stop();
        this.lastSearchTime = Date.now();

        await this.logSearch('semantic', text, results.length, duration);

        return {
            results: results.map(r => ({
                ...r.node,
                _score: r.similarity,
                _similarity: r.similarity
            })),
            total,
            query: text,
            duration,
            type: 'semantic'
        };
    }

    async hybridSearch(query) {
        const timer = createTimer();

        const [lexicalResults, semanticResults] = await Promise.all([
            this.lexicalSearch({ ...query, limit: query.limit * 2 }),
            this.semanticSearch({ ...query, limit: query.limit * 2 })
        ]);

        const scoreMap = new Map();

        const maxLexical = Math.max(...lexicalResults.results.map(r => r._score), 1);
        for (const result of lexicalResults.results) {
            scoreMap.set(result.id, {
                node: result,
                lexicalScore: result._score / maxLexical,
                semanticScore: 0
            });
        }

        for (const result of semanticResults.results) {
            if (scoreMap.has(result.id)) {
                scoreMap.get(result.id).semanticScore = result._similarity || 0;
            } else {
                scoreMap.set(result.id, {
                    node: result,
                    lexicalScore: 0,
                    semanticScore: result._similarity || 0
                });
            }
        }

        const results = Array.from(scoreMap.values())
            .map(item => ({
                ...item.node,
                _score: item.lexicalScore * 0.4 + item.semanticScore * 0.6,
                _lexicalScore: item.lexicalScore,
                _semanticScore: item.semanticScore
            }))
            .sort((a, b) => b._score - a._score)
            .slice(0, query.limit || SEARCH.MAX_RESULTS);

        const duration = timer.stop();

        return {
            results,
            total: scoreMap.size,
            query: query.text,
            duration,
            type: 'hybrid',
            components: {
                lexical: lexicalResults.total,
                semantic: semanticResults.total
            }
        };
    }

    async findRelated(nodeId, options = {}) {
        const { depth = 1, limit = 20, includeEdges = true } = options;

        const node = await memoryStore.getNode(nodeId);
        if (!node) return { results: [], error: 'Node not found' };

        const visited = new Set([nodeId]);
        const results = [];
        let currentLevel = [nodeId];

        for (let d = 0; d < depth; d++) {
            const nextLevel = [];

            for (const currentNodeId of currentLevel) {
                const edges = await memoryStore.getEdgesForNode(currentNodeId);

                for (const edge of edges) {
                    const relatedId = edge.from === currentNodeId ? edge.to : edge.from;

                    if (!visited.has(relatedId)) {
                        visited.add(relatedId);
                        nextLevel.push(relatedId);

                        const relatedNode = await memoryStore.getNode(relatedId);
                        if (relatedNode) {
                            results.push({
                                node: relatedNode,
                                edge: includeEdges ? edge : undefined,
                                depth: d + 1,
                                relation: edge.relation
                            });
                        }
                    }
                }
            }

            currentLevel = nextLevel;
            if (results.length >= limit) break;
        }

        return {
            sourceNode: node,
            results: results.slice(0, limit),
            total: results.length
        };
    }

    async getSuggestions(partial, options = {}) {
        const { limit = 10, namespace = null } = options;

        if (!partial || partial.length < 2) return [];

        const lowerPartial = partial.toLowerCase();

        let nodes;
        if (namespace) {
            nodes = await memoryStore.getNodesByNamespace(namespace);
        } else {
            nodes = await memoryStore.getAllNodes({ limit: 1000 });
        }

        return nodes
            .filter(n => n.label.toLowerCase().startsWith(lowerPartial))
            .sort((a, b) => b.accessCount - a.accessCount)
            .slice(0, limit)
            .map(n => ({
                id: n.id,
                label: n.label,
                type: n.type,
                namespace: n.namespace
            }));
    }

    async logSearch(type, query, resultCount, duration) {
        try {
            const activity = createActivityLog({
                type: ACTIVITY_TYPES.SEARCH_PERFORMED,
                details: {
                    searchType: type,
                    query: query.slice(0, 100),
                    resultCount,
                    duration
                }
            });

            const transaction = memoryStore.db.transaction('activityLog', 'readwrite');
            const store = transaction.objectStore('activityLog');
            store.add(activity);
        } catch (e) {
            // Non-critical, ignore
        }
    }

    getSearchStats() {
        return {
            lastSearchTime: this.lastSearchTime,
            embeddingsAvailable: embeddingEngine.checkAvailability()
        };
    }
}

export const searchEngine = new SearchEngine();
export default searchEngine;
