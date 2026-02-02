# Universal Memory Graph Chrome Extension

A production-quality Chrome Extension providing a universal, local-first, app-agnostic memory graph usable by any website or web app.

## Features 

- **Universal Memory Graph**: Nodes (Concept, Person, Project, Note, Event) and typed edges
- **User-Controlled Permissions**: No website has access by default; all access is user-approved
- **Local-First**: All data stored in IndexedDB, no cloud dependencies
- **Dual Search**: Lexical and semantic search with graceful fallback
- **Memory Decay**: Automatic memory management while preserving high-value information
- **Namespace Isolation**: Logical isolation per website or user-defined scope
- **Full Inspection UI**: Complete visibility into what's stored and why

## Installation

### Development Mode

1. Clone this repository
2. Open Chrome and navigate to `chrome://extensions/`
3. Enable "Developer mode" in the top right
4. Click "Load unpacked" and select the `extension` folder
5. The extension icon should appear in your toolbar

## Usage

### For End Users

1. Click the extension icon to open the popup
2. Use the **Overview** tab to see memory statistics
3. Use the **Explorer** tab to search and browse nodes
4. Use the **Permissions** tab to manage website access
5. Use the **Activity** tab to audit all operations

### For Website Developers

Websites can integrate with the Memory Graph using the injected API:

```javascript
// Wait for the API to be ready
window.addEventListener('UniversalMemoryGraphReady', async () => {
  
  // Request access (user will be prompted)
  const access = await UniversalMemoryGraph.requestAccess({
    requestedLevel: 'FULL'  // 'READ_ONLY', 'WRITE_ONLY', or 'FULL'
  });
  
  if (!access.granted) {
    console.log('Access denied');
    return;
  }
  
  // Add a node
  const node = await UniversalMemoryGraph.addNode({
    type: 'Concept',  // Concept, Person, Project, Note, Event
    label: 'Machine Learning',
    summary: 'A branch of AI focused on learning from data',
    namespace: 'my-app',
    importanceScore: 0.8
  });
  
  // Add an edge between nodes
  await UniversalMemoryGraph.addEdge({
    from: node.node.id,
    to: otherNodeId,
    relation: 'relates_to',
    confidence: 0.9
  });
  
  // Query the graph (lexical search)
  const results = await UniversalMemoryGraph.query({
    text: 'machine learning',
    namespace: 'my-app',
    types: ['Concept'],
    limit: 10
  });
  
  // Semantic search
  const semanticResults = await UniversalMemoryGraph.semanticQuery({
    text: 'artificial intelligence algorithms',
    limit: 20
  });
  
  // Get a specific node
  const nodeData = await UniversalMemoryGraph.getNode(nodeId, {
    includeRelations: true
  });
  
  // Update a node
  await UniversalMemoryGraph.updateNode(nodeId, {
    summary: 'Updated summary',
    importanceScore: 0.9
  });
  
  // Delete a node (requires FULL permission)
  await UniversalMemoryGraph.deleteNode(nodeId);
});

// Check if API is available
if (window.UniversalMemoryGraph?.isAvailable()) {
  console.log('Memory Graph API version:', UniversalMemoryGraph.version);
}
```

## Architecture

```
Website / Web App
  └── window.postMessage API
        │
Content Script (bridge.js)
  └── Message validation + forwarding
        │
Background Service Worker (index.js)
  ├── Core logic, storage, permissions, decay, search
  │
  ├── memoryStore.js    → IndexedDB operations
  ├── permissionManager.js → Access control
  ├── decayEngine.js    → Memory decay
  ├── embeddingEngine.js → Vector embeddings
  └── searchEngine.js   → Lexical & semantic search
        │
IndexedDB
  ├── Nodes
  ├── Edges
  ├── Permissions
  ├── Namespaces
  ├── Embeddings
  ├── Activity Log
  └── Settings
```

## Data Model

### Node
```typescript
{
  id: string,           // UUID
  type: 'Concept' | 'Person' | 'Project' | 'Note' | 'Event',
  label: string,
  summary?: string,
  metadata: object,
  namespace: string,
  createdAt: number,
  lastAccessedAt: number,
  accessCount: number,
  importanceScore: number,  // 0-1
  status: 'active' | 'archived' | 'expired',
  embedding?: number[]
}
```

### Edge
```typescript
{
  id: string,
  from: string,      // nodeId
  to: string,        // nodeId
  relation: string,
  confidence: number,  // 0-1
  createdAt: number,
  namespace: string
}
```

### Permission
```typescript
{
  origin: string,
  permissionLevel: 'NONE' | 'READ_ONLY' | 'WRITE_ONLY' | 'FULL',
  namespaceAccess: string[],
  createdAt: number
}
```

## Memory Decay

The decay engine prevents uncontrolled memory growth:

```
decayScore = importanceScore × log(accessCount + 1) × exp(-λ × daysSinceLastAccess)
```

- **Active**: Score > archiveThreshold (visible, searchable)
- **Archived**: Score > expireThreshold (hidden by default)
- **Expired**: Score ≤ expireThreshold (excluded unless restored)

Configure decay in Settings:
- Enable/disable decay
- Adjust decay strength (λ)
- Set archive threshold

## Security

- No website has access by default
- Every access request requires user approval
- Permissions are origin-specific
- All reads/writes are logged
- Namespace isolation prevents cross-site data access

## Settings

- **Decay Enabled**: Toggle automatic memory decay
- **Decay Strength (λ)**: How aggressively memories fade
- **Archive Threshold**: Score below which nodes are archived
- **Embeddings Enabled**: Enable/disable semantic search

## License

MIT License
