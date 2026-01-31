import { PERMISSION_LEVEL, ERROR_CODES } from '../shared/constants.js';
import { memoryStore } from './memoryStore.js';

class PermissionManager {
    constructor() {
        this.pendingRequests = new Map();
        this.requestTimeout = 5 * 60 * 1000; // 5 minutes
    }

    async hasAnyPermission(origin) {
        const permission = await memoryStore.getPermission(origin);
        return permission && permission.permissionLevel !== PERMISSION_LEVEL.NONE;
    }

    async canRead(origin) {
        const permission = await memoryStore.getPermission(origin);
        if (!permission) return false;
        return [PERMISSION_LEVEL.READ_ONLY, PERMISSION_LEVEL.FULL].includes(permission.permissionLevel);
    }

    async canWrite(origin) {
        const permission = await memoryStore.getPermission(origin);
        if (!permission) return false;
        return [PERMISSION_LEVEL.WRITE_ONLY, PERMISSION_LEVEL.FULL].includes(permission.permissionLevel);
    }

    async canAccessNamespace(origin, namespace) {
        const permission = await memoryStore.getPermission(origin);
        if (!permission) return false;
        if (permission.permissionLevel === PERMISSION_LEVEL.NONE) return false;

        // Empty array = access to all namespaces
        if (permission.namespaceAccess.length === 0) return true;
        return permission.namespaceAccess.includes(namespace);
    }

    async validateRequest(origin, operation, namespace) {
        const permission = await memoryStore.getPermission(origin);

        if (!permission || permission.permissionLevel === PERMISSION_LEVEL.NONE) {
            return {
                allowed: false,
                reason: ERROR_CODES.PERMISSION_REQUIRED,
                message: 'Permission required. Website must request access first.'
            };
        }

        let operationAllowed = false;
        switch (operation) {
            case 'read':
                operationAllowed = await this.canRead(origin);
                break;
            case 'write':
                operationAllowed = await this.canWrite(origin);
                break;
            case 'full':
                operationAllowed = permission.permissionLevel === PERMISSION_LEVEL.FULL;
                break;
            default:
                operationAllowed = await this.hasAnyPermission(origin);
        }

        if (!operationAllowed) {
            return {
                allowed: false,
                reason: ERROR_CODES.PERMISSION_DENIED,
                message: `Permission denied for operation: ${operation}`
            };
        }

        if (namespace) {
            const namespaceAllowed = await this.canAccessNamespace(origin, namespace);
            if (!namespaceAllowed) {
                return {
                    allowed: false,
                    reason: ERROR_CODES.NAMESPACE_MISMATCH,
                    message: `Access denied to namespace: ${namespace}`
                };
            }
        }

        await this.updateLastUsed(origin);

        return { allowed: true, permission };
    }

    async requestPermission(origin, requestDetails = {}) {
        if (this.pendingRequests.has(origin)) {
            const pending = this.pendingRequests.get(origin);
            if (Date.now() - pending.timestamp < this.requestTimeout) {
                return pending.promise;
            }
            this.pendingRequests.delete(origin);
        }

        let resolveRequest, rejectRequest;
        const promise = new Promise((resolve, reject) => {
            resolveRequest = resolve;
            rejectRequest = reject;
        });

        this.pendingRequests.set(origin, {
            resolve: resolveRequest,
            reject: rejectRequest,
            timestamp: Date.now(),
            promise,
            details: requestDetails
        });

        setTimeout(() => {
            if (this.pendingRequests.has(origin)) {
                const pending = this.pendingRequests.get(origin);
                pending.reject(new Error('Permission request timed out'));
                this.pendingRequests.delete(origin);
            }
        }, this.requestTimeout);

        this.notifyPopup(origin, requestDetails);

        return promise;
    }

    async respondToRequest(origin, granted, options = {}) {
        const pending = this.pendingRequests.get(origin);

        if (!pending) {
            console.warn('No pending request for origin:', origin);
            return false;
        }

        this.pendingRequests.delete(origin);

        if (granted) {
            const permission = await memoryStore.setPermission({
                origin,
                permissionLevel: options.level || PERMISSION_LEVEL.READ_ONLY,
                namespaceAccess: options.namespaces || []
            });
            pending.resolve({ granted: true, permission });
        } else {
            await memoryStore.setPermission({
                origin,
                permissionLevel: PERMISSION_LEVEL.NONE,
                namespaceAccess: []
            });
            pending.resolve({ granted: false, reason: 'User denied permission' });
        }

        return true;
    }

    getPendingRequests() {
        const requests = [];
        for (const [origin, data] of this.pendingRequests.entries()) {
            requests.push({
                origin,
                timestamp: data.timestamp,
                details: data.details
            });
        }
        return requests;
    }

    hasPendingRequests() {
        return this.pendingRequests.size > 0;
    }

    async grantPermission(origin, level, namespaces = []) {
        if (!Object.values(PERMISSION_LEVEL).includes(level)) {
            throw new Error(`Invalid permission level: ${level}`);
        }

        return memoryStore.setPermission({
            origin,
            permissionLevel: level,
            namespaceAccess: namespaces
        });
    }

    async updatePermission(origin, updates) {
        const existing = await memoryStore.getPermission(origin);
        if (!existing) {
            throw new Error(`No permission found for origin: ${origin}`);
        }

        return memoryStore.setPermission({
            ...existing,
            ...updates,
            origin
        });
    }

    async revokePermission(origin) {
        if (this.pendingRequests.has(origin)) {
            const pending = this.pendingRequests.get(origin);
            pending.reject(new Error('Permission revoked'));
            this.pendingRequests.delete(origin);
        }

        return memoryStore.revokePermission(origin);
    }

    async getAllPermissions() {
        return memoryStore.getAllPermissions();
    }

    async getPermission(origin) {
        return memoryStore.getPermission(origin);
    }

    async updateLastUsed(origin) {
        const permission = await memoryStore.getPermission(origin);
        if (permission) {
            permission.lastUsedAt = Date.now();
            await memoryStore.setPermission(permission);
        }
    }

    notifyPopup(origin, details) {
        chrome.action.setBadgeText({ text: '!' });
        chrome.action.setBadgeBackgroundColor({ color: '#F59E0B' });
    }

    clearBadge() {
        chrome.action.setBadgeText({ text: '' });
    }

    async getPermissionSummary() {
        const permissions = await this.getAllPermissions();

        const summary = {
            total: permissions.length,
            byLevel: {
                [PERMISSION_LEVEL.NONE]: 0,
                [PERMISSION_LEVEL.READ_ONLY]: 0,
                [PERMISSION_LEVEL.WRITE_ONLY]: 0,
                [PERMISSION_LEVEL.FULL]: 0
            },
            recent: []
        };

        for (const perm of permissions) {
            summary.byLevel[perm.permissionLevel]++;
        }

        summary.recent = permissions
            .filter(p => p.lastUsedAt)
            .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
            .slice(0, 5);

        return summary;
    }

    validateOrigin(claimedOrigin, actualOrigin) {
        return claimedOrigin === actualOrigin;
    }

    async getAllowedNamespaces(origin) {
        const permission = await memoryStore.getPermission(origin);
        if (!permission || permission.permissionLevel === PERMISSION_LEVEL.NONE) {
            return [];
        }

        if (permission.namespaceAccess.length === 0) {
            const namespaces = await memoryStore.getAllNamespaces();
            return namespaces.map(ns => ns.name);
        }

        return permission.namespaceAccess;
    }
}

export const permissionManager = new PermissionManager();
export default permissionManager;
