/**
 * RAG Vector Search Service (SQLite Compatible)
 * 
 * Provides cosine similarity search over embeddings stored in SQLite.
 * Uses JSON string storage for embeddings with in-memory cosine similarity.
 */

import prisma from '@/lib/prisma';
import { generateEmbedding } from './embedding';

export interface SearchResult {
  id: string;
  content: string;
  metadata: Record<string, unknown>;
  score: number; // Cosine similarity score (0-1)
}

/**
 * Calculate cosine similarity between two vectors
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    dotProduct += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  if (normA === 0 || normB === 0) return 0;

  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Parse embedding from JSON string
 */
function parseEmbedding(json: string | null): number[] | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Search memories using cosine similarity
 */
export async function searchMemories(
  userId: string,
  characterId: string,
  query: string,
  limit: number = 10,
  minScore: number = 0.3
): Promise<SearchResult[]> {
  try {
    // Generate query embedding
    const queryEmbedding = await generateEmbedding(query);

    // Get all memories for this user+character
    const memories = await prisma.memory.findMany({
      where: {
        userId,
        characterId,
        embedding: { not: null },
      },
      take: 200, // Limit for performance
      orderBy: { importance: 'desc' },
    });

    // Calculate similarity scores
    const scored = memories
      .map((memory): SearchResult | null => {
        const embedding = parseEmbedding(memory.embedding);
        if (!embedding) return null;

        const score = cosineSimilarity(queryEmbedding, embedding);
        if (score < minScore) return null;

        return {
          id: memory.id,
          content: `${memory.key}: ${memory.value}`,
          metadata: {
            key: memory.key,
            value: memory.value,
            importance: memory.importance,
          },
          score,
        };
      })
      .filter((r): r is SearchResult => r !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    return scored;
  } catch (error) {
    console.error('Error searching memories:', error);
    return [];
  }
}

/**
 * Search documents using cosine similarity
 */
export async function searchDocuments(
  query: string,
  limit: number = 10,
  minScore: number = 0.3,
  metadataFilter?: Record<string, unknown>
): Promise<SearchResult[]> {
  try {
    const queryEmbedding = await generateEmbedding(query);

    // Get all documents
    const documents = await prisma.document.findMany({
      where: { embedding: { not: null } },
      take: 500,
    });

    // Calculate similarity scores
    const scored = documents
      .map((doc): SearchResult | null => {
        const embedding = parseEmbedding(doc.embedding);
        if (!embedding) return null;

        const score = cosineSimilarity(queryEmbedding, embedding);
        if (score < minScore) return null;

        // Apply metadata filter if provided
        if (metadataFilter && doc.metadata) {
          try {
            const meta = JSON.parse(doc.metadata);
            for (const [key, value] of Object.entries(metadataFilter)) {
              if (meta[key] !== value) return null;
            }
          } catch {
            return null;
          }
        }

        return {
          id: doc.id,
          content: doc.content,
          metadata: {
            title: doc.title,
            chunkIndex: doc.chunkIndex,
            totalChunks: doc.totalChunks,
            ...(doc.metadata ? JSON.parse(doc.metadata) : {}),
          },
          score,
        };
      })
      .filter((r): r is SearchResult => r !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    return scored;
  } catch (error) {
    console.error('Error searching documents:', error);
    return [];
  }
}

/**
 * Store a memory with embedding
 */
export async function storeMemoryWithEmbedding(
  userId: string,
  characterId: string,
  key: string,
  value: string,
  importance: number = 5
): Promise<{ id: string; embedding: number[] }> {
  try {
    const text = `${key}: ${value}`;
    const embedding = await generateEmbedding(text);

    const memory = await prisma.memory.create({
      data: {
        userId,
        characterId,
        key,
        value,
        importance,
        embedding: JSON.stringify(embedding),
      },
    });

    return {
      id: memory.id,
      embedding,
    };
  } catch (error) {
    console.error('Error storing memory with embedding:', error);
    throw new Error('Failed to store memory');
  }
}

/**
 * Store document chunks with embeddings
 */
export async function storeDocumentWithEmbeddings(
  title: string,
  chunks: string[],
  embeddings: number[][],
  metadata?: Record<string, unknown>
): Promise<{ ids: string[]; embeddings: number[][] }> {
  try {
    const totalChunks = chunks.length;
    const ids: string[] = [];

    for (let i = 0; i < chunks.length; i++) {
      const document = await prisma.document.create({
        data: {
          title,
          content: chunks[i],
          chunkIndex: i,
          totalChunks,
          embedding: JSON.stringify(embeddings[i]),
          metadata: metadata ? JSON.stringify(metadata) : null,
        },
      });
      ids.push(document.id);
    }

    return { ids, embeddings };
  } catch (error) {
    console.error('Error storing document with embeddings:', error);
    throw new Error('Failed to store document');
  }
}

/**
 * Update memory embedding (when memory content changes)
 */
export async function updateMemoryEmbedding(
  memoryId: string,
  key: string,
  value: string
): Promise<void> {
  try {
    const text = `${key}: ${value}`;
    const embedding = await generateEmbedding(text);

    await prisma.memory.update({
      where: { id: memoryId },
      data: {
        embedding: JSON.stringify(embedding),
      },
    });
  } catch (error) {
    console.error('Error updating memory embedding:', error);
    throw new Error('Failed to update memory embedding');
  }
}

/**
 * Delete memory and its embedding
 */
export async function deleteMemoryWithEmbedding(memoryId: string): Promise<void> {
  try {
    await prisma.memory.delete({
      where: { id: memoryId },
    });
  } catch (error) {
    console.error('Error deleting memory:', error);
    throw new Error('Failed to delete memory');
  }
}

/**
 * Hybrid search: combines vector similarity with keyword matching
 */
export async function hybridSearch(
  userId: string,
  characterId: string,
  query: string,
  limit: number = 10,
  vectorWeight: number = 0.7,
  keywordWeight: number = 0.3
): Promise<SearchResult[]> {
  try {
    // Get vector search results
    const vectorResults = await searchMemories(userId, characterId, query, limit * 2);

    // Get keyword search results
    const keywordResults = await prisma.memory.findMany({
      where: {
        userId,
        characterId,
        OR: [
          { key: { contains: query } },
          { value: { contains: query } },
        ],
      },
      take: limit * 2,
      orderBy: { importance: 'desc' },
    });

    // Combine and deduplicate results
    const combinedResults = new Map<string, SearchResult>();

    // Add vector results with their scores
    vectorResults.forEach((result) => {
      combinedResults.set(result.id, {
        ...result,
        score: result.score * vectorWeight,
      });
    });

    // Add keyword results (simpler scoring)
    keywordResults.forEach((memory) => {
      const existing = combinedResults.get(memory.id);
      const keywordScore = 0.5 * keywordWeight;

      if (existing) {
        existing.score += keywordScore;
      } else {
        combinedResults.set(memory.id, {
          id: memory.id,
          content: `${memory.key}: ${memory.value}`,
          metadata: {
            key: memory.key,
            value: memory.value,
            importance: memory.importance,
          },
          score: keywordScore,
        });
      }
    });

    // Sort by combined score and return top results
    return Array.from(combinedResults.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  } catch (error) {
    console.error('Error in hybrid search:', error);
    return [];
  }
}
