import { NODE_STATUS, DECAY, ACTIVITY_TYPES } from '../shared/constants.js';
import { memoryStore } from './memoryStore.js';
import { createActivityLog } from '../shared/schema.js';
import { daysSince, chunk } from '../shared/utils.js';

class DecayEngine {
    constructor() {
        this.isRunning = false;
        this.lastRunTime = null;
        this.lambda = DECAY.MIN_SCORE;
    }

    async init() {
        const settings = await memoryStore.getSettings();
        if (settings) {
            this.lambda = settings.decayLambda || 0.1;
        }
    }

    // Formula: importance × log(access + 1) × exp(-λ × days)
    calculateDecayScore(node) {
        const { importanceScore, accessCount, lastAccessedAt } = node;
        const days = daysSince(lastAccessedAt);

        const accessFactor = Math.log(accessCount + 1) / Math.log(100);
        const timeFactor = Math.exp(-this.lambda * days);

        let score = importanceScore * (0.5 + 0.5 * accessFactor) * timeFactor;
        return Math.max(DECAY.MIN_SCORE, Math.min(DECAY.MAX_SCORE, score));
    }

    determineStatus(score, settings) {
        if (score <= settings.expireThreshold) return NODE_STATUS.EXPIRED;
        if (score <= settings.archiveThreshold) return NODE_STATUS.ARCHIVED;
        return NODE_STATUS.ACTIVE;
    }

    async runDecay() {
        if (this.isRunning) return { skipped: true };

        const settings = await memoryStore.getSettings();
        if (!settings.decayEnabled) return { disabled: true };

        this.isRunning = true;
        const startTime = performance.now();

        try {
            this.lambda = settings.decayLambda || 0.1;

            const nodes = await memoryStore.getAllNodes({
                includeArchived: true,
                includeExpired: false
            });

            const stats = {
                processed: 0,
                archived: 0,
                expired: 0,
                restored: 0,
                unchanged: 0
            };

            const batches = chunk(nodes, DECAY.BATCH_SIZE);

            for (const batch of batches) {
                const updates = [];

                for (const node of batch) {
                    const newScore = this.calculateDecayScore(node);
                    const newStatus = this.determineStatus(newScore, settings);
                    const currentStatus = node.status;

                    if (newStatus !== currentStatus) {
                        if (currentStatus === NODE_STATUS.ACTIVE && newStatus === NODE_STATUS.ARCHIVED) {
                            stats.archived++;
                        } else if (currentStatus === NODE_STATUS.ARCHIVED && newStatus === NODE_STATUS.EXPIRED) {
                            stats.expired++;
                        } else if (currentStatus === NODE_STATUS.ARCHIVED && newStatus === NODE_STATUS.ACTIVE) {
                            stats.restored++;
                        }

                        updates.push({
                            ...node,
                            status: newStatus,
                            _decayScore: newScore
                        });
                    } else {
                        stats.unchanged++;
                    }

                    stats.processed++;
                }

                if (updates.length > 0) {
                    await memoryStore.bulkUpdateNodes(updates);
                }

                await new Promise(resolve => setTimeout(resolve, 0));
            }

            const duration = performance.now() - startTime;
            this.lastRunTime = Date.now();

            await this.logDecayRun(stats, duration);

            return { success: true, stats, duration };

        } catch (error) {
            console.error('Decay run failed:', error);
            return { success: false, error: error.message };
        } finally {
            this.isRunning = false;
        }
    }

    async logDecayRun(stats, duration) {
        const activity = createActivityLog({
            type: ACTIVITY_TYPES.DECAY_RUN,
            details: {
                ...stats,
                duration: Math.round(duration),
                lambda: this.lambda
            }
        });

        const transaction = memoryStore.db.transaction('activityLog', 'readwrite');
        const store = transaction.objectStore('activityLog');
        store.add(activity);
    }

    async previewDecay() {
        const settings = await memoryStore.getSettings();
        if (!settings) return { error: 'Settings not found' };

        this.lambda = settings.decayLambda || 0.1;

        const nodes = await memoryStore.getAllNodes({
            includeArchived: true,
            includeExpired: true
        });

        const preview = {
            willArchive: [],
            willExpire: [],
            willRestore: [],
            scoreDistribution: { high: 0, medium: 0, low: 0, critical: 0 }
        };

        for (const node of nodes) {
            const score = this.calculateDecayScore(node);
            const newStatus = this.determineStatus(score, settings);
            const currentStatus = node.status;

            if (score > 0.7) preview.scoreDistribution.high++;
            else if (score > 0.3) preview.scoreDistribution.medium++;
            else if (score > 0.1) preview.scoreDistribution.low++;
            else preview.scoreDistribution.critical++;

            if (newStatus !== currentStatus) {
                const summary = {
                    id: node.id,
                    label: node.label,
                    currentStatus,
                    newStatus,
                    score: score.toFixed(4),
                    lastAccessedAt: node.lastAccessedAt,
                    daysSinceAccess: daysSince(node.lastAccessedAt).toFixed(1)
                };

                if (currentStatus === NODE_STATUS.ACTIVE && newStatus === NODE_STATUS.ARCHIVED) {
                    preview.willArchive.push(summary);
                } else if (newStatus === NODE_STATUS.EXPIRED) {
                    preview.willExpire.push(summary);
                } else if (newStatus === NODE_STATUS.ACTIVE) {
                    preview.willRestore.push(summary);
                }
            }
        }

        return preview;
    }

    async boostNode(nodeId, boost = 0.2) {
        const node = await memoryStore.getNode(nodeId);
        if (!node) throw new Error(`Node not found: ${nodeId}`);

        const newScore = Math.min(1, node.importanceScore + boost);
        return memoryStore.updateNode(nodeId, {
            importanceScore: newScore,
            status: NODE_STATUS.ACTIVE
        });
    }

    async protectNode(nodeId) {
        return memoryStore.updateNode(nodeId, {
            importanceScore: 1.0,
            status: NODE_STATUS.ACTIVE
        });
    }

    async getDecayStats() {
        const nodes = await memoryStore.getAllNodes({
            includeArchived: true,
            includeExpired: true
        });

        const settings = await memoryStore.getSettings();
        this.lambda = settings?.decayLambda || 0.1;

        const stats = {
            totalNodes: nodes.length,
            byStatus: { active: 0, archived: 0, expired: 0 },
            avgDecayScore: 0,
            atRiskCount: 0,
            lastRunTime: this.lastRunTime,
            lambda: this.lambda,
            settings: {
                decayEnabled: settings?.decayEnabled ?? true,
                archiveThreshold: settings?.archiveThreshold ?? 0.1,
                expireThreshold: settings?.expireThreshold ?? 0.01
            }
        };

        let totalScore = 0;

        for (const node of nodes) {
            stats.byStatus[node.status]++;

            const score = this.calculateDecayScore(node);
            totalScore += score;

            if (node.status === NODE_STATUS.ACTIVE &&
                score < (settings?.archiveThreshold || 0.1) * 2) {
                stats.atRiskCount++;
            }
        }

        stats.avgDecayScore = nodes.length > 0
            ? (totalScore / nodes.length).toFixed(4)
            : 0;

        return stats;
    }

    scheduleDecay() {
        chrome.alarms.create('decayRun', { periodInMinutes: 60 * 24 });
        setTimeout(() => this.runDecay(), 10000);
    }

    handleAlarm(alarm) {
        if (alarm.name === 'decayRun') {
            this.runDecay();
        }
    }
}

export const decayEngine = new DecayEngine();
export default decayEngine;
