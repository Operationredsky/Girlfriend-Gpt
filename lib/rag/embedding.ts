/**
 * RAG Embedding Service - FREE LOCAL EMBEDDINGS
 * 
 * Uses @xenova/transformers for FREE local embeddings.
 * No API key required! Runs entirely on your machine.
 * 
 * Model: all-MiniLM-L6-v2 (384 dimensions, fast, accurate)
 */

import { pipeline, env } from '@xenova/transformers';

// Allow downloading the model once from HuggingFace (free, no API key),
// then it is cached locally in ./.model-cache and reused offline.
env.allowRemoteModels = true;
env.allowLocalModels = true;
env.cacheDir = './.model-cache';

// ============================================================
// EMBEDDING PIPELINE (Singleton)
// ============================================================

let embeddingPipeline: any = null;
let embeddingModel = 'Xenova/all-MiniLM-L6-v2';
const EMBEDDING_DIMENSIONS = 384; // all-MiniLM-L6-v2 output dimensions

/**
 * Initialize the embedding pipeline (lazy loading)
 */
async function getEmbeddingPipeline(): Promise<any> {
  if (!embeddingPipeline) {
    console.log(`[Embedding] Loading model: ${embeddingModel}...`);
    const start = Date.now();

    embeddingPipeline = await pipeline('feature-extraction', embeddingModel);

    const loadTime = Date.now() - start;
    console.log(`[Embedding] Model loaded in ${loadTime}ms`);
  }
  return embeddingPipeline;
}

// ============================================================
// PUBLIC API
// ============================================================

/**
 * Generate embedding for a single text
 */
export async function generateEmbedding(text: string): Promise<number[]> {
  try {
    const pipe = await getEmbeddingPipeline();

    // Clean and truncate text
    const cleanText = text.trim().slice(0, 8192); // Model max length
    if (!cleanText) {
      return new Array(EMBEDDING_DIMENSIONS).fill(0);
    }

    // Generate embedding
    const output = await pipe(cleanText, {
      pooling: 'mean',
      normalize: true,
    });

    return Array.from(output.data as Float32Array);
  } catch (error) {
    console.error('[Embedding] Error generating embedding:', error);
    // Return zero vector as fallback
    return new Array(EMBEDDING_DIMENSIONS).fill(0);
  }
}

/**
 * Generate embeddings for multiple texts (more efficient)
 */
export async function generateEmbeddings(texts: string[]): Promise<number[][]> {
  try {
    const pipe = await getEmbeddingPipeline();
    const results: number[][] = [];

    // Process in batches for efficiency
    const BATCH_SIZE = 32;
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      const batch = texts.slice(i, i + BATCH_SIZE).map((t) => t.trim().slice(0, 8192));

      const output = await pipe(batch, {
        pooling: 'mean',
        normalize: true,
      });

      // output.data is a flat Float32Array, reshape to 2D
      const data = output.data as Float32Array;
      const batchSize = batch.length;

      for (let j = 0; j < batchSize; j++) {
        const start = j * EMBEDDING_DIMENSIONS;
        const end = start + EMBEDDING_DIMENSIONS;
        results.push(Array.from(data.slice(start, end)));
      }
    }

    return results;
  } catch (error) {
    console.error('[Embedding] Error generating batch embeddings:', error);
    // Return zero vectors as fallback
    return texts.map(() => new Array(EMBEDDING_DIMENSIONS).fill(0));
  }
}

/**
 * Chunk a long text into smaller pieces for better retrieval
 */
export function chunkText(
  text: string,
  chunkSize: number = 500,
  overlap: number = 100
): string[] {
  if (text.length <= chunkSize) {
    return [text];
  }

  const chunks: string[] = [];
  const sentences = text.split(/(?<=[.!?])\s+/);

  let currentChunk = '';

  for (const sentence of sentences) {
    if (currentChunk.length + sentence.length > chunkSize && currentChunk.length > 0) {
      chunks.push(currentChunk.trim());

      // Create overlap
      const overlapText = currentChunk.slice(-overlap);
      currentChunk = overlapText + ' ' + sentence;
    } else {
      currentChunk = currentChunk ? currentChunk + ' ' + sentence : sentence;
    }
  }

  if (currentChunk.trim()) {
    chunks.push(currentChunk.trim());
  }

  return chunks;
}

/**
 * Process a document: chunk it and generate embeddings for all chunks
 */
export async function processDocument(
  title: string,
  content: string,
  metadata?: Record<string, unknown>
): Promise<{ chunks: string[]; embeddings: number[][] }> {
  const chunks = chunkText(content);
  const embeddings = await generateEmbeddings(chunks);

  return { chunks, embeddings };
}

/**
 * Get embedding dimensions
 */
export function getEmbeddingDimensions(): number {
  return EMBEDDING_DIMENSIONS;
}

/**
 * Get model info
 */
export function getModelInfo(): { model: string; dimensions: number; free: boolean } {
  return {
    model: embeddingModel,
    dimensions: EMBEDDING_DIMENSIONS,
    free: true,
  };
}
