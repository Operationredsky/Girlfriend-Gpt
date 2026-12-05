# RAG System Implementation Guide

## Overview

This project now includes a complete **Retrieval-Augmented Generation (RAG)** system with:
- **pgvector** for vector storage in PostgreSQL
- **OpenAI text-embedding-3-small** for embeddings
- **Cosine similarity search** for semantic retrieval
- **Hybrid search** combining vector and keyword matching
- **Automatic memory extraction** from conversations
- **Document chunking** for knowledge base ingestion

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                     RAG System Architecture                 │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐  │
│  │   Embedding  │    │   Vector     │    │    RAG       │  │
│  │   Service    │───▶│   Search     │───▶│  Orchestrator│  │
│  │              │    │   Service    │    │              │  │
│  └──────────────┘    └──────────────┘    └──────────────┘  │
│         │                   │                   │          │
│         ▼                   ▼                   ▼          │
│  ┌─────────────────────────────────────────────────────┐  │
│  │              PostgreSQL + pgvector                   │  │
│  │  ┌─────────────────┐    ┌─────────────────┐         │  │
│  │  │  Memory Table   │    │  Document Table │         │  │
│  │  │  (embeddings)   │    │  (chunked)      │         │  │
│  │  └─────────────────┘    └─────────────────┘         │  │
│  └─────────────────────────────────────────────────────┘  │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

## Files Created

| File | Purpose |
|------|---------|
| `lib/rag/embedding.ts` | Embedding generation with OpenAI |
| `lib/rag/vector-search.ts` | Vector similarity search with pgvector |
| `lib/rag/index.ts` | Main RAG orchestrator |
| `lib/rag/examples.ts` | Usage examples |
| `scripts/setup-rag-db.ts` | Database setup script |
| `prisma/schema.prisma` | Updated with pgvector support |

## Setup Instructions

### Step 1: Install Dependencies

```bash
npm install @prisma/extension-pgvector openai
```

### Step 2: Set Up Environment Variables

Create a `.env` file:

```env
# PostgreSQL Connection (with pgvector)
DATABASE_URL="postgresql://user:password@localhost:5432/girlfriend_gpt?schema=public"

# OpenAI API Key (for embeddings)
OPENAI_API_KEY="sk-your-openai-api-key-here"
```

### Step 3: Set Up PostgreSQL with pgvector

```bash
# Install PostgreSQL (if not already installed)
# Windows: https://www.postgresql.org/download/windows/
# macOS: brew install postgresql@16
# Linux: sudo apt-get install postgresql

# Start PostgreSQL
sudo service postgresql start  # Linux
brew services start postgresql@16  # macOS

# Create database
sudo -u postgres createdb girlfriend_gpt
```

### Step 4: Run Database Setup

```bash
# Push schema to database
npx prisma db push

# Generate Prisma client
npx prisma generate

# Run RAG setup script (enables pgvector, creates indexes)
npx tsx scripts/setup-rag-db.ts
```

### Step 5: Verify Setup

```bash
# Check pgvector extension
psql -d girlfriend_gpt -c "SELECT extname, extversion FROM pg_extension WHERE extname = 'vector';"

# Check tables
psql -d girlfriend_gpt -c "\dt"
```

## Usage Examples

### Basic Usage

```typescript
import { buildRAGContext, addMemory, ingestDocument } from '@/lib/rag';

// 1. Store a memory
await addMemory('user-123', 'char-456', 'user_name', 'John', 8);

// 2. Build RAG context for a query
const context = await buildRAGContext('user-123', 'char-456', 'What is my name?');
console.log(context.memories); // ['user_name: John']

// 3. Ingest a document
await ingestDocument('FAQ', 'How do I reset my password? Go to settings...');
```

### In Your Chat API

```typescript
import { buildRAGContext, extractAndStoreMemories } from '@/lib/rag';

export async function POST(req: Request) {
  const { messages, characterId, userId } = await req.json();
  const userMessage = messages[messages.length - 1].content;
  
  // Build RAG context
  const ragContext = await buildRAGContext(userId, characterId, userMessage);
  
  // Build system prompt with RAG context
  const systemPrompt = `
    You are ${character.name}.
    
    MEMORIES:
    ${ragContext.memories.join('\n')}
    
    DOCUMENTS:
    ${ragContext.documents.join('\n')}
  `;
  
  // Call LLM with enhanced prompt
  const response = await callLLM(messages, systemPrompt);
  
  // Extract new memories
  await extractAndStoreMemories(userId, characterId, userMessage, response);
  
  return NextResponse.json({ content: response });
}
```

## API Reference

### `buildRAGContext(userId, characterId, query, options?)`

Build RAG context for a query.

**Parameters:**
- `userId: string` - User ID
- `characterId: string` - Character ID
- `query: string` - Search query
- `options?: RAGOptions` - Configuration options

**Returns:**
```typescript
{
  memories: string[];      // Relevant memories
  documents: string[];     // Relevant document chunks
  combinedContext: string; // Combined context string
}
```

**Options:**
```typescript
{
  maxMemories?: number;     // Default: 10
  maxDocuments?: number;    // Default: 5
  minScore?: number;        // Default: 0.5 (0-1)
  useHybridSearch?: boolean; // Default: true
}
```

### `addMemory(userId, characterId, key, value, importance?)`

Store a memory with automatic embedding generation.

**Parameters:**
- `userId: string` - User ID
- `characterId: string` - Character ID
- `key: string` - Memory key (e.g., 'user_name', 'favorite_food')
- `value: string` - Memory value
- `importance?: number` - Importance score 1-10 (default: 5)

**Returns:**
```typescript
{ id: string; success: boolean }
```

### `ingestDocument(title, content, metadata?)`

Ingest a document: chunk it and generate embeddings.

**Parameters:**
- `title: string` - Document title
- `content: string` - Document content
- `metadata?: Record<string, unknown>` - Optional metadata

**Returns:**
```typescript
{ ids: string[]; chunks: number; success: boolean }
```

### `extractAndStoreMemories(userId, characterId, userMessage, aiResponse)`

Automatically extract and store memories from conversation.

**Parameters:**
- `userId: string` - User ID
- `characterId: string` - Character ID
- `userMessage: string` - User's message
- `aiResponse: string` - AI's response

**Returns:**
```typescript
{ count: number; success: boolean }
```

## Advanced Features

### Hybrid Search

Combines vector similarity with keyword matching for better recall:

```typescript
const context = await buildRAGContext(userId, characterId, query, {
  useHybridSearch: true,  // Enables hybrid search
});
```

### Custom Embedding Dimensions

OpenAI's text-embedding-3-small supports custom dimensions:

```typescript
// In lib/rag/embedding.ts
const response = await openai.embeddings.create({
  model: 'text-embedding-3-small',
  input: text,
  dimensions: 1536, // Can be reduced for faster search
});
```

### Document Chunking

Long documents are automatically chunked:

```typescript
import { chunkText } from '@/lib/rag';

const chunks = chunkText(longText, 500, 100);
// Returns array of chunks with 100-char overlap
```

## Performance Optimization

### 1. Use HNSW Indexes

Already created in `setup-rag-db.ts` for fast approximate nearest neighbor search.

### 2. Batch Operations

```typescript
// Good: Batch insert
await addMemoriesBatch(userId, characterId, [
  { key: 'name', value: 'John' },
  { key: 'city', value: 'NYC' },
]);

// Slower: Individual inserts
await addMemory(userId, characterId, 'name', 'John');
await addMemory(userId, characterId, 'city', 'NYC');
```

### 3. Tune Search Parameters

```typescript
// Fast, less accurate
const fastResults = await buildRAGContext(userId, characterId, query, {
  maxMemories: 5,
  minScore: 0.6,
});

// Slower, more accurate
const accurateResults = await buildRAGContext(userId, characterId, query, {
  maxMemories: 20,
  minScore: 0.3,
});
```

## Troubleshooting

### pgvector Extension Not Found

```bash
# Ubuntu/Debian
sudo apt-get install postgresql-16-pgvector

# macOS
brew install postgresql@16
brew install pgvector

# Windows
# Download from: https://github.com/pgvector/pgvector/releases
```

### Connection Error

Check your `DATABASE_URL` in `.env`:

```env
DATABASE_URL="postgresql://user:password@localhost:5432/dbname?schema=public"
```

### OpenAI API Error

Ensure your `OPENAI_API_KEY` is set:

```env
OPENAI_API_KEY="sk-your-key-here"
```

## Migration from Existing System

If you're migrating from the old in-memory system:

1. **Export existing memories** from `lib/memory.ts`
2. **Import to PostgreSQL** using `addMemoriesBatch`
3. **Update chat API** to use `buildRAGContext` instead of `getMemories`
4. **Remove old memory code** from `lib/memory.ts`

## Next Steps

1. Set up PostgreSQL with pgvector
2. Configure environment variables
3. Run database setup
4. Update your chat API to use `buildRAGContext`
5. Test with example usage patterns

## Support

For issues or questions, refer to:
- [pgvector Documentation](https://github.com/pgvector/pgvector)
- [OpenAI Embeddings API](https://platform.openai.com/docs/guides/embeddings)
- [Prisma PostgreSQL Guide](https://www.prisma.io/docs/concepts/database-connectors/postgresql)
