/**
 * RAG Orchestrator
 * 
 * Main interface for the RAG system. Coordinates embeddings, storage,
 * and retrieval. Provides a clean API for the rest of the application.
 */

import { generateEmbedding, generateEmbeddings, chunkText, processDocument } from './embedding';
import { getModelInfo } from './embedding';
import {
  searchMemories,
  searchDocuments,
  storeMemoryWithEmbedding,
  storeDocumentWithEmbeddings,
  updateMemoryEmbedding,
  deleteMemoryWithEmbedding,
  hybridSearch,
} from './vector-search';
import {
  seedKnowledge,
  retrieveKnowledge,
  buildKnowledgeContext,
  type KnowledgeDoc,
  type KnowledgeHit,
  type KnowledgeScope,
} from './knowledge';

export interface RAGContext {
  memories: string[];
  documents: string[];
  combinedContext: string;
}

export interface RAGOptions {
  maxMemories?: number;
  maxDocuments?: number;
  minScore?: number;
  useHybridSearch?: boolean;
}

/**
 * Build RAG context for a query
 */
export async function buildRAGContext(
  userId: string,
  characterId: string,
  query: string,
  options: RAGOptions = {}
): Promise<RAGContext> {
  const {
    maxMemories = 10,
    maxDocuments = 5,
    minScore = 0.5,
    useHybridSearch = true,
  } = options;
  
  try {
    // Search memories
    let memoryResults;
    if (useHybridSearch) {
      memoryResults = await hybridSearch(userId, characterId, query, maxMemories, 0.7, 0.3);
    } else {
      memoryResults = await searchMemories(userId, characterId, query, maxMemories, minScore);
    }
    
    // Search documents
    const documentResults = await searchDocuments(query, maxDocuments, minScore);
    
    // Format memories for context
    const memories = memoryResults.map(result => result.content);
    
    // Format documents for context
    const documents = documentResults.map(result => {
      const meta = result.metadata;
      return `[${meta.title}] ${result.content}`;
    });
    
    // Build combined context
    const combinedContext = [
      memories.length > 0 ? `RELEVANT MEMORIES:\n${memories.join('\n')}` : '',
      documents.length > 0 ? `RELEVANT DOCUMENTS:\n${documents.join('\n')}` : '',
    ].filter(Boolean).join('\n\n');
    
    return {
      memories,
      documents,
      combinedContext,
    };
  } catch (error) {
    console.error('Error building RAG context:', error);
    return {
      memories: [],
      documents: [],
      combinedContext: '',
    };
  }
}

/**
 * Add a memory with automatic embedding generation
 */
export async function addMemory(
  userId: string,
  characterId: string,
  key: string,
  value: string,
  importance: number = 5
): Promise<{ id: string; success: boolean }> {
  try {
    const result = await storeMemoryWithEmbedding(userId, characterId, key, value, importance);
    return {
      id: result.id,
      success: true,
    };
  } catch (error) {
    console.error('Error adding memory:', error);
    return {
      id: '',
      success: false,
    };
  }
}

/**
 * Batch add multiple memories (more efficient)
 */
export async function addMemoriesBatch(
  userId: string,
  characterId: string,
  memories: Array<{ key: string; value: string; importance?: number }>
): Promise<{ ids: string[]; success: boolean }> {
  try {
    const texts = memories.map(m => `${m.key}: ${m.value}`);
    const embeddings = await generateEmbeddings(texts);
    
    const ids: string[] = [];
    for (let i = 0; i < memories.length; i++) {
      const memory = await storeMemoryWithEmbedding(
        userId,
        characterId,
        memories[i].key,
        memories[i].value,
        memories[i].importance ?? 5
      );
      ids.push(memory.id);
    }
    
    return {
      ids,
      success: true,
    };
  } catch (error) {
    console.error('Error batch adding memories:', error);
    return {
      ids: [],
      success: false,
    };
  }
}

/**
 * Ingest a document (chunk and embed)
 */
export async function ingestDocument(
  title: string,
  content: string,
  metadata?: Record<string, unknown>
): Promise<{ ids: string[]; chunks: number; success: boolean }> {
  try {
    const { chunks, embeddings } = await processDocument(title, content, metadata);
    const result = await storeDocumentWithEmbeddings(title, chunks, embeddings, metadata);
    
    return {
      ids: result.ids,
      chunks: chunks.length,
      success: true,
    };
  } catch (error) {
    console.error('Error ingesting document:', error);
    return {
      ids: [],
      chunks: 0,
      success: false,
    };
  }
}

/**
 * Update an existing memory's embedding
 */
export async function updateMemory(
  memoryId: string,
  key: string,
  value: string
): Promise<boolean> {
  try {
    await updateMemoryEmbedding(memoryId, key, value);
    return true;
  } catch (error) {
    console.error('Error updating memory:', error);
    return false;
  }
}

/**
 * Delete a memory
 */
export async function deleteMemory(memoryId: string): Promise<boolean> {
  try {
    await deleteMemoryWithEmbedding(memoryId);
    return true;
  } catch (error) {
    console.error('Error deleting memory:', error);
    return false;
  }
}

/**
 * Extract and store memories from conversation automatically
 */
export async function extractAndStoreMemories(
  userId: string,
  characterId: string,
  userMessage: string,
  aiResponse: string
): Promise<{ count: number; success: boolean }> {
  try {
    const memories: Array<{ key: string; value: string; importance: number }> = [];
    
    // Extract name mentions
    const namePatterns = [
      /my name is (\w+)/i,
      /i'm (\w+)/i,
      /call me (\w+)/i,
    ];
    
    for (const pattern of namePatterns) {
      const match = userMessage.match(pattern);
      if (match) {
        memories.push({
          key: 'user_name',
          value: match[1],
          importance: 8,
        });
      }
    }
    
    // Extract preferences
    const prefPatterns = [
      /i (?:really )?(?:love|like|enjoy) (\w[\w\s]*)/i,
      /my favorite (\w+) is (\w[\w\s]*)/i,
      /i (?:hate|dislike|don't like) (\w[\w\s]*)/i,
    ];
    
    for (const pattern of prefPatterns) {
      const match = userMessage.match(pattern);
      if (match) {
        memories.push({
          key: `preference_${match[1]?.replace(/\s/g, '_')}`,
          value: match[0],
          importance: 6,
        });
      }
    }
    
    // Extract personal info
    const infoPatterns = [
      /i (?:work|study) (?:at|in|as) (.+)/i,
      /i'm (\d+) years? old/i,
      /i live in (.+)/i,
      /my birthday is (.+)/i,
    ];
    
    for (const pattern of infoPatterns) {
      const match = userMessage.match(pattern);
      if (match) {
        memories.push({
          key: `info_${pattern.source?.slice(0, 20)}`,
          value: match[0],
          importance: 7,
        });
      }
    }
    
    if (memories.length === 0) {
      return { count: 0, success: true };
    }
    
    const result = await addMemoriesBatch(userId, characterId, memories);
    return {
      count: result.ids.length,
      success: result.success,
    };
  } catch (error) {
    console.error('Error extracting and storing memories:', error);
    return {
      count: 0,
      success: false,
    };
  }
}

// Re-export all functions for convenience
export {
  generateEmbedding,
  generateEmbeddings,
  chunkText,
  processDocument,
  searchMemories,
  searchDocuments,
  storeMemoryWithEmbedding,
  storeDocumentWithEmbeddings,
  updateMemoryEmbedding,
  deleteMemoryWithEmbedding,
  hybridSearch,
  // Knowledge RAG
  seedKnowledge,
  retrieveKnowledge,
  buildKnowledgeContext,
  type KnowledgeDoc,
  type KnowledgeHit,
  type KnowledgeScope,
  // Embedding info
  getModelInfo,
};
