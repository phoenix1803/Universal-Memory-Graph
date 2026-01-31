/**
 * Example usage of Universal Memory Graph API
 * This file demonstrates how websites can integrate with the extension
 */

// Wait for the Memory Graph API to be available
function initMemoryGraph() {
    return new Promise((resolve, reject) => {
        // Check if already available
        if (window.UniversalMemoryGraph?.isAvailable()) {
            resolve(window.UniversalMemoryGraph);
            return;
        }

        // Wait for the ready event
        const timeout = setTimeout(() => {
            reject(new Error('Memory Graph API not available. Is the extension installed?'));
        }, 5000);

        window.addEventListener('UniversalMemoryGraphReady', () => {
            clearTimeout(timeout);
            resolve(window.UniversalMemoryGraph);
        }, { once: true });
    });
}

// Example: Knowledge Management App
async function knowledgeManagementExample() {
    try {
        const mg = await initMemoryGraph();
        console.log('Memory Graph connected, version:', mg.version);

        // Request access
        const access = await mg.requestAccess({
            requestedLevel: 'FULL'
        });

        if (!access.granted) {
            console.log('User denied access');
            return;
        }

        console.log('Access granted:', access.permission);

        // Create some knowledge nodes
        const concepts = [
            { type: 'Concept', label: 'Machine Learning', summary: 'AI that learns from data' },
            { type: 'Concept', label: 'Neural Networks', summary: 'Computing systems inspired by biological neural networks' },
            { type: 'Concept', label: 'Deep Learning', summary: 'ML using deep neural networks' }
        ];

        const createdNodes = [];
        for (const concept of concepts) {
            const result = await mg.addNode({
                ...concept,
                namespace: 'knowledge-app',
                importanceScore: 0.7
            });
            createdNodes.push(result.node);
            console.log('Created node:', result.node.label);
        }

        // Create relationships
        if (createdNodes.length >= 3) {
            // Machine Learning -> Neural Networks
            await mg.addEdge({
                from: createdNodes[0].id,
                to: createdNodes[1].id,
                relation: 'includes',
                confidence: 0.9
            });

            // Deep Learning -> Neural Networks
            await mg.addEdge({
                from: createdNodes[2].id,
                to: createdNodes[1].id,
                relation: 'uses',
                confidence: 0.95
            });

            // Deep Learning -> Machine Learning
            await mg.addEdge({
                from: createdNodes[2].id,
                to: createdNodes[0].id,
                relation: 'is_subset_of',
                confidence: 1.0
            });
        }

        // Query the graph
        const searchResults = await mg.query({
            text: 'neural',
            namespace: 'knowledge-app'
        });
        console.log('Search results:', searchResults.results.length, 'nodes found');

        // Get a specific node with relations
        if (createdNodes.length > 0) {
            const nodeWithRelations = await mg.getNode(createdNodes[0].id, {
                includeRelations: true
            });
            console.log('Node with relations:', nodeWithRelations);
        }

    } catch (error) {
        console.error('Memory Graph error:', error);
    }
}

// Example: Personal Notes App
async function personalNotesExample() {
    try {
        const mg = await initMemoryGraph();

        const access = await mg.requestAccess({
            requestedLevel: 'WRITE_ONLY' // Only needs to write, not read
        });

        if (!access.granted) return;

        // Save a note
        const note = await mg.addNode({
            type: 'Note',
            label: 'Meeting Notes - Project Kickoff',
            summary: 'Discussed timeline, resources, and deliverables for Q1',
            namespace: 'personal-notes',
            metadata: {
                date: new Date().toISOString(),
                tags: ['meeting', 'project', 'planning']
            },
            importanceScore: 0.8
        });

        console.log('Note saved:', note.node.id);

    } catch (error) {
        console.error('Failed to save note:', error);
    }
}

// Example: Contact Management
async function contactManagementExample() {
    try {
        const mg = await initMemoryGraph();

        const access = await mg.requestAccess({
            requestedLevel: 'FULL'
        });

        if (!access.granted) return;

        // Add a person
        const person = await mg.addNode({
            type: 'Person',
            label: 'John Smith',
            summary: 'Software Engineer at TechCorp',
            namespace: 'contacts',
            metadata: {
                email: 'john.smith@example.com',
                company: 'TechCorp',
                role: 'Software Engineer'
            },
            importanceScore: 0.6
        });

        // Add their project
        const project = await mg.addNode({
            type: 'Project',
            label: 'Cloud Migration',
            summary: 'Migrating infrastructure to cloud',
            namespace: 'contacts',
            importanceScore: 0.7
        });

        // Link person to project
        await mg.addEdge({
            from: person.node.id,
            to: project.node.id,
            relation: 'works_on',
            confidence: 1.0
        });

        // Search for people at a company
        const colleagues = await mg.query({
            text: 'TechCorp',
            types: ['Person'],
            namespace: 'contacts'
        });

        console.log('Found', colleagues.results.length, 'people at TechCorp');

    } catch (error) {
        console.error('Contact management error:', error);
    }
}

// Example: Event Tracking
async function eventTrackingExample() {
    try {
        const mg = await initMemoryGraph();

        const access = await mg.requestAccess({
            requestedLevel: 'FULL'
        });

        if (!access.granted) return;

        // Record an event
        const event = await mg.addNode({
            type: 'Event',
            label: 'Product Launch - v2.0',
            summary: 'Major product update with new features',
            namespace: 'events',
            metadata: {
                date: '2026-03-15',
                location: 'Virtual',
                attendees: 150
            },
            importanceScore: 0.9
        });

        // Add related concepts
        const feature = await mg.addNode({
            type: 'Concept',
            label: 'AI-Powered Search',
            summary: 'New search feature using ML',
            namespace: 'events',
            importanceScore: 0.8
        });

        // Link feature to event
        await mg.addEdge({
            from: feature.node.id,
            to: event.node.id,
            relation: 'announced_at',
            confidence: 1.0
        });

        console.log('Event recorded:', event.node.id);

    } catch (error) {
        console.error('Event tracking error:', error);
    }
}

// Run examples when page loads (for testing)
if (typeof window !== 'undefined') {
    window.MemoryGraphExamples = {
        knowledge: knowledgeManagementExample,
        notes: personalNotesExample,
        contacts: contactManagementExample,
        events: eventTrackingExample
    };

    console.log('Memory Graph examples loaded. Run window.MemoryGraphExamples.knowledge() to test.');
}
