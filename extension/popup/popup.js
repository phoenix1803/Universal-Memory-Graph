class PopupController {
    constructor() {
        this.selectedNode = null;
        this.namespaces = [];
        this.stats = null;
        this.pendingOrigin = null;
        this.init();
    }

    async init() {
        this.setupEventListeners();
        await this.loadData();
        await this.checkPendingRequests();
    }

    async sendMessage(action, payload = {}) {
        return new Promise((resolve, reject) => {
            chrome.runtime.sendMessage({ source: 'POPUP', action, payload }, (response) => {
                if (chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message));
                } else {
                    resolve(response);
                }
            });
        });
    }

    async loadData() {
        try {
            this.stats = await this.sendMessage('getStats');
            this.updateStatsDisplay();

            this.namespaces = await this.sendMessage('getNamespaces');
            this.updateNamespaceSelectors();

            const settings = await this.sendMessage('getSettings');
            this.updateSettingsDisplay(settings);

            await this.loadNodes();
            await this.loadPermissions();
            await this.loadActivity();
        } catch (error) {
            console.error('Failed to load data:', error);
            this.showToast('Failed to load data', 'error');
        }
    }

    setupEventListeners() {
        // Tab navigation
        document.querySelectorAll('.tab').forEach(tab => {
            tab.addEventListener('click', (e) => this.switchTab(e.target.dataset.tab));
        });

        // Buttons
        document.getElementById('refreshBtn').addEventListener('click', () => this.loadData());
        document.getElementById('settingsBtn').addEventListener('click', () => {
            document.getElementById('settings-modal').classList.remove('hidden');
        });
        document.getElementById('close-settings').addEventListener('click', () => {
            document.getElementById('settings-modal').classList.add('hidden');
        });
        document.getElementById('add-node-btn').addEventListener('click', () => this.openAddNodeModal());
        document.getElementById('export-btn').addEventListener('click', () => this.exportData());
        document.getElementById('run-decay-btn').addEventListener('click', () => this.runDecay());

        // Search
        const searchInput = document.getElementById('search-input');
        let searchTimeout;
        searchInput.addEventListener('input', (e) => {
            clearTimeout(searchTimeout);
            searchTimeout = setTimeout(() => this.performSearch(e.target.value), 300);
        });

        document.getElementById('search-type').addEventListener('change', () => {
            if (searchInput.value) this.performSearch(searchInput.value);
        });

        // Filters
        ['filter-type', 'filter-namespace', 'filter-status', 'sort-by'].forEach(id => {
            document.getElementById(id).addEventListener('change', () => this.loadNodes());
        });

        // Inspector
        document.getElementById('close-inspector').addEventListener('click', () => this.closeInspector());
        document.getElementById('edit-node-btn').addEventListener('click', () => this.editSelectedNode());
        document.getElementById('archive-node-btn').addEventListener('click', () => this.archiveSelectedNode());
        document.getElementById('delete-node-btn').addEventListener('click', () => this.deleteSelectedNode());

        // Add node form
        document.getElementById('add-node-form').addEventListener('submit', (e) => {
            e.preventDefault();
            this.addNode();
        });
        document.getElementById('close-add-node').addEventListener('click', () => {
            document.getElementById('add-node-modal').classList.add('hidden');
        });
        document.getElementById('cancel-add-node').addEventListener('click', () => {
            document.getElementById('add-node-modal').classList.add('hidden');
        });

        // Edit node form
        document.getElementById('edit-node-form').addEventListener('submit', (e) => {
            e.preventDefault();
            this.saveNodeEdit();
        });
        document.getElementById('close-edit-node').addEventListener('click', () => {
            document.getElementById('edit-node-modal').classList.add('hidden');
        });
        document.getElementById('cancel-edit-node').addEventListener('click', () => {
            document.getElementById('edit-node-modal').classList.add('hidden');
        });

        // Importance sliders
        document.getElementById('node-importance').addEventListener('input', (e) => {
            document.getElementById('importance-value').textContent = e.target.value;
        });
        document.getElementById('edit-node-importance').addEventListener('input', (e) => {
            document.getElementById('edit-importance-value').textContent = e.target.value;
        });

        // Settings
        document.getElementById('setting-decay-enabled').addEventListener('change', (e) => {
            this.updateSetting('decayEnabled', e.target.checked);
        });
        document.getElementById('setting-decay-lambda').addEventListener('input', (e) => {
            document.getElementById('decay-lambda-value').textContent = e.target.value;
        });
        document.getElementById('setting-decay-lambda').addEventListener('change', (e) => {
            this.updateSetting('decayLambda', parseFloat(e.target.value));
        });
        document.getElementById('setting-archive-threshold').addEventListener('input', (e) => {
            document.getElementById('archive-threshold-value').textContent = e.target.value;
        });
        document.getElementById('setting-archive-threshold').addEventListener('change', (e) => {
            this.updateSetting('archiveThreshold', parseFloat(e.target.value));
        });
        document.getElementById('setting-embeddings-enabled').addEventListener('change', (e) => {
            this.updateSetting('embeddingsEnabled', e.target.checked);
        });

        document.getElementById('reset-all-btn').addEventListener('click', () => this.resetAllData());
        document.getElementById('clear-activity').addEventListener('click', () => this.clearOldActivity());

        // Permission modal
        document.getElementById('grant-permission').addEventListener('click', () => this.grantPendingPermission());
        document.getElementById('deny-permission').addEventListener('click', () => this.denyPendingPermission());
    }

    switchTab(tabName) {
        document.querySelectorAll('.tab').forEach(tab => {
            tab.classList.toggle('active', tab.dataset.tab === tabName);
        });
        document.querySelectorAll('.panel').forEach(panel => {
            panel.classList.toggle('active', panel.id === `${tabName}-panel`);
        });
    }

    updateStatsDisplay() {
        if (!this.stats) return;

        document.getElementById('stat-total').textContent = this.stats.nodes?.total || 0;
        document.getElementById('stat-active').textContent = this.stats.nodes?.active || 0;
        document.getElementById('stat-archived').textContent = this.stats.nodes?.archived || 0;

        const sizeBytes = this.stats.storage?.estimatedSizeBytes || 0;
        document.getElementById('stat-storage').textContent = this.formatBytes(sizeBytes);

        const typeContainer = document.getElementById('type-distribution');
        typeContainer.innerHTML = '';

        if (this.stats.nodes?.byType) {
            for (const [type, count] of Object.entries(this.stats.nodes.byType)) {
                const badge = document.createElement('div');
                badge.className = `type-badge ${type.toLowerCase()}`;
                badge.innerHTML = `<span>${type}</span><span class="type-count">${count}</span>`;
                typeContainer.appendChild(badge);
            }
        }

        const decayEnabled = this.stats.decay?.settings?.decayEnabled;
        const decayBadge = document.getElementById('decay-enabled');
        decayBadge.textContent = decayEnabled ? 'Enabled' : 'Disabled';
        decayBadge.className = `badge ${decayEnabled ? 'enabled' : 'disabled'}`;
        document.getElementById('decay-at-risk').textContent = this.stats.decay?.atRiskCount || 0;
    }

    updateNamespaceSelectors() {
        const selectors = [
            document.getElementById('filter-namespace'),
            document.getElementById('node-namespace'),
            document.getElementById('grant-namespace-access')
        ];

        selectors.forEach(selector => {
            if (!selector) return;
            const isFilter = selector.id === 'filter-namespace';
            const firstOption = isFilter ? '<option value="">All Namespaces</option>' : '';
            selector.innerHTML = firstOption + this.namespaces.map(ns =>
                `<option value="${ns.name}">${ns.name}${ns.isDefault ? ' (default)' : ''}</option>`
            ).join('');
        });
    }

    updateSettingsDisplay(settings) {
        if (!settings) return;
        document.getElementById('setting-decay-enabled').checked = settings.decayEnabled;
        document.getElementById('setting-decay-lambda').value = settings.decayLambda;
        document.getElementById('decay-lambda-value').textContent = settings.decayLambda;
        document.getElementById('setting-archive-threshold').value = settings.archiveThreshold;
        document.getElementById('archive-threshold-value').textContent = settings.archiveThreshold;
        document.getElementById('setting-embeddings-enabled').checked = settings.embeddingsEnabled;
    }

    async loadNodes() {
        const filterType = document.getElementById('filter-type').value;
        const filterNamespace = document.getElementById('filter-namespace').value;
        const filterStatus = document.getElementById('filter-status').value;

        const options = {
            includeArchived: filterStatus === 'archived' || filterStatus === 'all'
        };

        try {
            let nodes = await this.sendMessage('getAllNodes', options);

            if (filterType) nodes = nodes.filter(n => n.type === filterType);
            if (filterNamespace) nodes = nodes.filter(n => n.namespace === filterNamespace);
            if (filterStatus === 'active') nodes = nodes.filter(n => n.status === 'active');
            else if (filterStatus === 'archived') nodes = nodes.filter(n => n.status === 'archived');

            this.displayNodes(nodes);
        } catch (error) {
            console.error('Failed to load nodes:', error);
        }
    }

    async performSearch(query) {
        if (!query || query.length < 2) {
            await this.loadNodes();
            return;
        }

        const searchType = document.getElementById('search-type').value;
        const filterNamespace = document.getElementById('filter-namespace').value;
        const filterType = document.getElementById('filter-type').value;

        try {
            const action = searchType === 'semantic' ? 'semanticSearch' : 'search';
            const results = await this.sendMessage(action, {
                text: query,
                namespace: filterNamespace || null,
                types: filterType ? [filterType] : null,
                limit: 50
            });
            this.displayNodes(results.results || []);
        } catch (error) {
            console.error('Search failed:', error);
            this.showToast('Search failed', 'error');
        }
    }

    displayNodes(nodes) {
        const container = document.getElementById('search-results');

        if (nodes.length === 0) {
            container.innerHTML = '<div class="empty-state"><p>No nodes found</p></div>';
            return;
        }

        container.innerHTML = nodes.map(node => `
            <div class="node-item" data-id="${node.id}">
                <div class="node-type-indicator ${node.type.toLowerCase()}"></div>
                <div class="node-content">
                    <div class="node-label">${this.escapeHtml(node.label)}</div>
                    <div class="node-meta">
                        <span>${node.type}</span>
                        <span>${node.namespace}</span>
                        ${node._score ? `<span class="node-score">Score: ${node._score.toFixed(2)}</span>` : ''}
                    </div>
                </div>
            </div>
        `).join('');

        container.querySelectorAll('.node-item').forEach(item => {
            item.addEventListener('click', () => this.selectNode(item.dataset.id));
        });
    }

    async selectNode(nodeId) {
        try {
            const node = await this.sendMessage('getNode', { nodeId });
            if (!node) return;

            this.selectedNode = node;

            const inspector = document.getElementById('node-inspector');
            const content = document.getElementById('inspector-content');

            document.getElementById('inspector-title').textContent = node.label;

            const edges = await this.sendMessage('getEdgesForNode', { nodeId });

            content.innerHTML = `
                <div class="inspector-field"><label>Type</label><div class="value">${node.type}</div></div>
                <div class="inspector-field"><label>Namespace</label><div class="value">${node.namespace}</div></div>
                <div class="inspector-field"><label>Summary</label><div class="value">${node.summary || '-'}</div></div>
                <div class="inspector-field"><label>Status</label><div class="value"><span class="badge ${node.status}">${node.status}</span></div></div>
                <div class="inspector-field"><label>Importance</label><div class="value">${node.importanceScore.toFixed(2)}</div></div>
                <div class="inspector-field"><label>Access Count</label><div class="value">${node.accessCount}</div></div>
                <div class="inspector-field"><label>Last Accessed</label><div class="value">${this.formatRelativeTime(node.lastAccessedAt)}</div></div>
                <div class="inspector-field"><label>Created</label><div class="value">${this.formatDate(node.createdAt)}</div></div>
                <div class="inspector-field"><label>Relations</label><div class="value">${edges.length} connection${edges.length !== 1 ? 's' : ''}</div></div>
            `;

            document.getElementById('archive-node-btn').textContent = node.status === 'archived' ? 'Restore' : 'Archive';
            inspector.classList.remove('hidden');

            document.querySelectorAll('.node-item').forEach(item => {
                item.classList.toggle('selected', item.dataset.id === nodeId);
            });
        } catch (error) {
            console.error('Failed to load node:', error);
        }
    }

    closeInspector() {
        document.getElementById('node-inspector').classList.add('hidden');
        document.querySelectorAll('.node-item').forEach(item => item.classList.remove('selected'));
        this.selectedNode = null;
    }

    openAddNodeModal() {
        document.getElementById('add-node-form').reset();
        document.getElementById('importance-value').textContent = '0.5';
        document.getElementById('add-node-modal').classList.remove('hidden');
    }

    async addNode() {
        const nodeData = {
            type: document.getElementById('node-type').value,
            label: document.getElementById('node-label').value,
            summary: document.getElementById('node-summary').value,
            namespace: document.getElementById('node-namespace').value,
            importanceScore: parseFloat(document.getElementById('node-importance').value)
        };

        try {
            await this.sendMessage('addNode', nodeData);
            document.getElementById('add-node-modal').classList.add('hidden');
            this.showToast('Node added successfully', 'success');
            await this.loadData();
        } catch (error) {
            console.error('Failed to add node:', error);
            this.showToast('Failed to add node', 'error');
        }
    }

    editSelectedNode() {
        if (!this.selectedNode) return;

        document.getElementById('edit-node-id').value = this.selectedNode.id;
        document.getElementById('edit-node-type').value = this.selectedNode.type;
        document.getElementById('edit-node-label').value = this.selectedNode.label;
        document.getElementById('edit-node-summary').value = this.selectedNode.summary || '';
        document.getElementById('edit-node-importance').value = this.selectedNode.importanceScore;
        document.getElementById('edit-importance-value').textContent = this.selectedNode.importanceScore;

        document.getElementById('edit-node-modal').classList.remove('hidden');
    }

    async saveNodeEdit() {
        const nodeId = document.getElementById('edit-node-id').value;
        const updates = {
            type: document.getElementById('edit-node-type').value,
            label: document.getElementById('edit-node-label').value,
            summary: document.getElementById('edit-node-summary').value,
            importanceScore: parseFloat(document.getElementById('edit-node-importance').value)
        };

        try {
            await this.sendMessage('updateNode', { nodeId, updates });
            document.getElementById('edit-node-modal').classList.add('hidden');
            this.showToast('Node updated successfully', 'success');
            await this.loadData();
            this.closeInspector();
        } catch (error) {
            console.error('Failed to update node:', error);
            this.showToast('Failed to update node', 'error');
        }
    }

    async archiveSelectedNode() {
        if (!this.selectedNode) return;

        const action = this.selectedNode.status === 'archived' ? 'restoreNode' : 'archiveNode';

        try {
            await this.sendMessage(action, { nodeId: this.selectedNode.id });
            this.showToast(`Node ${action === 'archiveNode' ? 'archived' : 'restored'}`, 'success');
            await this.loadData();
            this.closeInspector();
        } catch (error) {
            console.error('Failed to archive/restore node:', error);
            this.showToast('Operation failed', 'error');
        }
    }

    async deleteSelectedNode() {
        if (!this.selectedNode) return;

        if (!confirm(`Are you sure you want to delete "${this.selectedNode.label}"? This cannot be undone.`)) {
            return;
        }

        try {
            await this.sendMessage('deleteNode', { nodeId: this.selectedNode.id });
            this.showToast('Node deleted', 'success');
            await this.loadData();
            this.closeInspector();
        } catch (error) {
            console.error('Failed to delete node:', error);
            this.showToast('Failed to delete node', 'error');
        }
    }

    async loadPermissions() {
        try {
            const permissions = await this.sendMessage('getPermissions');
            const container = document.getElementById('permissions-list');

            if (permissions.length === 0) {
                container.innerHTML = '<div class="empty-state"><p>No permissions granted yet</p></div>';
                return;
            }

            container.innerHTML = permissions.map(perm => `
                <div class="permission-item" data-origin="${perm.origin}">
                    <div class="permission-info">
                        <div class="permission-origin">${this.escapeHtml(perm.origin)}</div>
                        <div class="permission-details">
                            <span class="badge ${perm.permissionLevel.toLowerCase().replace('_', '-')}">${perm.permissionLevel}</span>
                            ${perm.namespaceAccess.length > 0 ? `<span>Namespaces: ${perm.namespaceAccess.join(', ')}</span>` : '<span>All namespaces</span>'}
                        </div>
                    </div>
                    <div class="permission-actions">
                        <button class="btn btn-danger btn-sm revoke-btn" data-origin="${perm.origin}">Revoke</button>
                    </div>
                </div>
            `).join('');

            container.querySelectorAll('.revoke-btn').forEach(btn => {
                btn.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    await this.revokePermission(btn.dataset.origin);
                });
            });
        } catch (error) {
            console.error('Failed to load permissions:', error);
        }
    }

    async revokePermission(origin) {
        if (!confirm(`Revoke access for ${origin}?`)) return;

        try {
            await this.sendMessage('revokePermission', { origin });
            this.showToast('Permission revoked', 'success');
            await this.loadPermissions();
        } catch (error) {
            console.error('Failed to revoke permission:', error);
            this.showToast('Failed to revoke permission', 'error');
        }
    }

    async checkPendingRequests() {
        try {
            const pending = await this.sendMessage('getPendingRequests');
            const container = document.getElementById('pending-permissions');
            const list = document.getElementById('pending-list');

            if (pending.length === 0) {
                container.classList.add('hidden');
                return;
            }

            container.classList.remove('hidden');
            list.innerHTML = pending.map(req => `
                <div class="pending-item" data-origin="${req.origin}">
                    <div class="permission-info">
                        <div class="permission-origin">${this.escapeHtml(req.origin)}</div>
                        <div class="permission-details">Requesting access</div>
                    </div>
                    <div class="pending-actions">
                        <button class="btn btn-secondary btn-sm deny-btn" data-origin="${req.origin}">Deny</button>
                        <button class="btn btn-primary btn-sm grant-btn" data-origin="${req.origin}">Grant</button>
                    </div>
                </div>
            `).join('');

            list.querySelectorAll('.grant-btn').forEach(btn => {
                btn.addEventListener('click', () => this.showPermissionModal(btn.dataset.origin));
            });

            list.querySelectorAll('.deny-btn').forEach(btn => {
                btn.addEventListener('click', () => this.respondToPermission(btn.dataset.origin, false));
            });
        } catch (error) {
            console.error('Failed to check pending requests:', error);
        }
    }

    showPermissionModal(origin) {
        this.pendingOrigin = origin;
        document.getElementById('permission-origin').textContent = origin;
        document.getElementById('permission-modal').classList.remove('hidden');
    }

    async grantPendingPermission() {
        if (!this.pendingOrigin) return;

        const level = document.getElementById('grant-permission-level').value;
        const namespaceSelect = document.getElementById('grant-namespace-access');
        const namespaces = Array.from(namespaceSelect.selectedOptions).map(opt => opt.value);

        await this.respondToPermission(this.pendingOrigin, true, { level, namespaces });
        document.getElementById('permission-modal').classList.add('hidden');
        this.pendingOrigin = null;
    }

    async denyPendingPermission() {
        if (!this.pendingOrigin) return;

        await this.respondToPermission(this.pendingOrigin, false);
        document.getElementById('permission-modal').classList.add('hidden');
        this.pendingOrigin = null;
    }

    async respondToPermission(origin, granted, options = {}) {
        try {
            await this.sendMessage('respondToRequest', { origin, granted, options });
            this.showToast(granted ? 'Permission granted' : 'Permission denied', granted ? 'success' : 'warning');
            await this.checkPendingRequests();
            await this.loadPermissions();
        } catch (error) {
            console.error('Failed to respond to permission:', error);
            this.showToast('Failed to respond to permission', 'error');
        }
    }

    async loadActivity() {
        try {
            const activities = await this.sendMessage('getRecentActivity', { limit: 50 });
            const container = document.getElementById('activity-list');

            if (activities.length === 0) {
                container.innerHTML = '<div class="empty-state"><p>No recent activity</p></div>';
                return;
            }

            container.innerHTML = activities.map(activity => {
                const iconClass = this.getActivityIconClass(activity.type);
                const icon = this.getActivityIcon(activity.type);
                const text = this.formatActivityText(activity);

                return `
                    <div class="activity-item">
                        <div class="activity-icon ${iconClass}">${icon}</div>
                        <div class="activity-content">
                            <div class="activity-text">${text}</div>
                            <div class="activity-time">${this.formatRelativeTime(activity.timestamp)}</div>
                        </div>
                    </div>
                `;
            }).join('');
        } catch (error) {
            console.error('Failed to load activity:', error);
        }
    }

    getActivityIconClass(type) {
        if (type.includes('CREATED')) return 'create';
        if (type.includes('UPDATED')) return 'update';
        if (type.includes('DELETED')) return 'delete';
        if (type.includes('ACCESSED')) return 'access';
        if (type.includes('PERMISSION')) return 'permission';
        return 'access';
    }

    getActivityIcon(type) {
        if (type.includes('CREATED')) {
            return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';
        }
        if (type.includes('DELETED')) {
            return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
        }
        if (type.includes('UPDATED')) {
            return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>';
        }
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/></svg>';
    }

    formatActivityText(activity) {
        const { type, details, origin, nodeId } = activity;

        switch (type) {
            case 'NODE_CREATED': return `Created node: ${details?.label || nodeId}`;
            case 'NODE_UPDATED': return `Updated node: ${details?.label || nodeId}`;
            case 'NODE_DELETED': return `Deleted node: ${details?.label || nodeId}`;
            case 'NODE_ACCESSED': return `Accessed node: ${nodeId?.slice(0, 8)}...`;
            case 'NODE_ARCHIVED': return `Archived node: ${nodeId?.slice(0, 8)}...`;
            case 'NODE_RESTORED': return `Restored node: ${nodeId?.slice(0, 8)}...`;
            case 'EDGE_CREATED': return `Created edge: ${details?.relation}`;
            case 'EDGE_DELETED': return `Deleted edge`;
            case 'PERMISSION_GRANTED': return `Granted permission to ${origin}`;
            case 'PERMISSION_REVOKED': return `Revoked permission from ${origin}`;
            case 'DECAY_RUN': return `Decay run: ${details?.processed} nodes processed`;
            case 'SEARCH_PERFORMED': return `Search: "${details?.query?.slice(0, 30)}..."`;
            default: return type;
        }
    }

    async clearOldActivity() {
        try {
            await this.sendMessage('clearOldActivity', { maxAgeDays: 7 });
            this.showToast('Old activity cleared', 'success');
            await this.loadActivity();
        } catch (error) {
            console.error('Failed to clear activity:', error);
        }
    }

    async runDecay() {
        try {
            const result = await this.sendMessage('runDecay');
            if (result.success) {
                this.showToast(`Decay completed: ${result.stats?.archived || 0} archived`, 'success');
                await this.loadData();
            } else {
                this.showToast(result.error || 'Decay failed', 'error');
            }
        } catch (error) {
            console.error('Failed to run decay:', error);
            this.showToast('Failed to run decay', 'error');
        }
    }

    async updateSetting(key, value) {
        try {
            await this.sendMessage('setSetting', { key, value });
            this.showToast('Setting updated', 'success');
        } catch (error) {
            console.error('Failed to update setting:', error);
            this.showToast('Failed to update setting', 'error');
        }
    }

    async exportData() {
        try {
            const data = await this.sendMessage('exportData');
            const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);

            const a = document.createElement('a');
            a.href = url;
            a.download = `memory-graph-export-${new Date().toISOString().split('T')[0]}.json`;
            a.click();

            URL.revokeObjectURL(url);
            this.showToast('Data exported', 'success');
        } catch (error) {
            console.error('Failed to export data:', error);
            this.showToast('Failed to export data', 'error');
        }
    }

    async resetAllData() {
        const confirmText = 'DELETE ALL DATA';
        const input = prompt(`This will permanently delete all data. Type "${confirmText}" to confirm:`);

        if (input !== confirmText) {
            this.showToast('Reset cancelled', 'warning');
            return;
        }

        try {
            await this.sendMessage('clearAllData');
            this.showToast('All data has been reset', 'success');
            document.getElementById('settings-modal').classList.add('hidden');
            await this.loadData();
        } catch (error) {
            console.error('Failed to reset data:', error);
            this.showToast('Failed to reset data', 'error');
        }
    }

    showToast(message, type = 'info') {
        const container = document.getElementById('toast-container');
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.textContent = message;
        container.appendChild(toast);
        setTimeout(() => toast.remove(), 3000);
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    formatBytes(bytes) {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
    }

    formatDate(timestamp) {
        return new Date(timestamp).toLocaleDateString();
    }

    formatRelativeTime(timestamp) {
        const now = Date.now();
        const diff = now - timestamp;
        const seconds = Math.floor(diff / 1000);
        const minutes = Math.floor(seconds / 60);
        const hours = Math.floor(minutes / 60);
        const days = Math.floor(hours / 24);

        if (days > 0) return `${days}d ago`;
        if (hours > 0) return `${hours}h ago`;
        if (minutes > 0) return `${minutes}m ago`;
        return 'just now';
    }
}

document.addEventListener('DOMContentLoaded', () => new PopupController());
