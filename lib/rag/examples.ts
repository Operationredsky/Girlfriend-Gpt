/**
 * RAG System Usage Examples
 * 
 * This file demonstrates how to use the RAG system in your application.
 * Copy these patterns into your actual code.
 */

import {
  buildRAGContext,
  addMemory,
  addMemoriesBatch,
  ingestDocument,
  extractAndStoreMemories,
} from '@/lib/rag';

// ============================================================
// EXAMPLE 1: Basic RAG Context Building
// ============================================================
export async function exampleBasicRAG() {
  const userId = 'user-123';
  const characterId = 'character-456';
  const userQuery = 'What is my favorite food?';
  
  // Build RAG context for this query
  const ragContext = await buildRAGContext(userId, characterId, userQuery, {
    maxMemories: 10,
    maxDocuments: 5,
    minScore: 0.5,
    useHybridSearch: true,
  });
  
  console.log('RAG Context:', ragContext);
  // Output:
  // {
  //   memories: ['preference_food: I love pizza', 'info_location: I live in New York'],
  //   documents: ['[Cooking Guide] Pizza is made with...'],
  //   combinedContext: 'RELEVANT MEMORIES:\n...\n\nRELEVANT DOCUMENTS:\n...'
  // }
  
  return ragContext;
}

// ============================================================
// EXAMPLE 2: Store Memory with Embedding
// ============================================================
export async function exampleStoreMemory() {
  const userId = 'user-123';
  const characterId = 'character-456';
  
  // Store a single memory
  const result = await addMemory(
    userId,
    characterId,
    'user_name',
    'John',
    8 // importance (1-10)
  );
  
  console.log('Memory stored:', result);
  // Output: { id: 'memory-uuid', success: true }
  
  return result;
}

// ============================================================
// EXAMPLE 3: Batch Store Multiple Memories
// ============================================================
export async function exampleBatchMemories() {
  const userId = 'user-123';
  const characterId = 'character-456';
  
  const memories = [
    { key: 'user_name', value: 'John', importance: 8 },
    { key: 'preference_food', value: 'I love pizza', importance: 6 },
    { key: 'info_location', value: 'I live in New York', importance: 7 },
    { key: 'birthday', value: '1990-05-15', importance: 9 },
  ];
  
  const result = await addMemoriesBatch(userId, characterId, memories);
  
  console.log('Batch memories stored:', result);
  // Output: { ids: ['id1', 'id2', 'id3', 'id4'], success: true }
  
  return result;
}

// ============================================================
// EXAMPLE 4: Ingest a Document
// ============================================================
export async function exampleIngestDocument() {
  const title = 'Cooking Guide';
  const content = `
    Pizza is a traditional Italian dish made with a flatbread base,
    tomato sauce, cheese, and various toppings. The most popular
    pizza styles include Neapolitan, New York, and Chicago deep dish.
    
    To make a basic pizza, you need flour, yeast, salt, water,
    tomato sauce, mozzarella cheese, and your favorite toppings.
    Preheat your oven to 450°F (230°C) and bake for 12-15 minutes.
  `;
  
  const metadata = {
    source: 'cooking-book',
    category: 'recipes',
    tags: ['pizza', 'italian', 'cooking'],
  };
  
  const result = await ingestDocument(title, content, metadata);
  
  console.log('Document ingested:', result);
  // Output: { ids: ['doc-chunk-1', 'doc-chunk-2', ...], chunks: 3, success: true }
  
  return result;
}

// ============================================================
// EXAMPLE 5: Automatic Memory Extraction from Conversation
// ============================================================
export async function exampleAutoExtractMemories() {
  const userId = 'user-123';
  const characterId = 'character-456';
  
  const userMessage = "Hi, my name is John and I love pizza. I live in New York.";
  const aiResponse = "Nice to meet you, John! Pizza is great!";
  
  const result = await extractAndStoreMemories(
    userId,
    characterId,
    userMessage,
    aiResponse
  );
  
  console.log('Auto-extracted memories:', result);
  // Output: { count: 3, success: true }
  // Extracted: user_name=John, preference_pizza=I love pizza, info_location=I live in New York
  
  return result;
}

// ============================================================
// EXAMPLE 6: Using RAG in Your Chat API
// ============================================================
export async function exampleChatWithRAG(
  userId: string,
  characterId: string,
  userMessage: string,
  characterConfig: any // Your CharacterConfig type
) {
  // Step 1: Build RAG context
  const ragContext = await buildRAGContext(userId, characterId, userMessage, {
    maxMemories: 10,
    maxDocuments: 5,
    minScore: 0.5,
    useHybridSearch: true,
  });
  
  // Step 2: Build system prompt with RAG context
  const systemPrompt = `
    You are ${characterConfig.name}, a ${characterConfig.age}-year-old girlfriend.
    
    ${characterConfig.backstory}
    
    RELATIONSHIP MEMORIES:
    ${ragContext.memories.join('\n') || 'No memories yet'}
    
    RELEVANT DOCUMENTS:
    ${ragContext.documents.join('\n') || 'No documents'}
    
    Remember: You remember everything about your boyfriend. Use the memories
    to personalize your responses. If he mentions something you've talked
    about before, reference it naturally.
  `;
  
  // Step 3: Call your LLM with the enhanced prompt
  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userMessage },
  ];
  
  // const response = await callLLM(messages);
  
  // Step 4: Extract new memories from this exchange
  await extractAndStoreMemories(userId, characterId, userMessage, 'response');
  
  // return response;
}

// ============================================================
// EXAMPLE 7: Search with Different Parameters
// ============================================================
export async function exampleSearchVariations() {
  const userId = 'user-123';
  const characterId = 'character-456';
  
  // Strict search (high threshold)
  const strictResults = await buildRAGContext(userId, characterId, 'pizza', {
    minScore: 0.7, // Only very relevant results
    maxMemories: 5,
  });
  
  // Loose search (low threshold)
  const looseResults = await buildRAGContext(userId, characterId, 'food', {
    minScore: 0.3, // More results, less relevant
    maxMemories: 20,
  });
  
  // Vector-only search (faster)
  const vectorOnlyResults = await buildRAGContext(userId, characterId, 'pizza', {
    useHybridSearch: false, // Skip keyword search
  });
  
  console.log('Strict:', strictResults.memories.length, 'results');
  console.log('Loose:', looseResults.memories.length, 'results');
  console.log('Vector-only:', vectorOnlyResults.memories.length, 'results');
  
  return { strictResults, looseResults, vectorOnlyResults };
}

// ============================================================
// EXAMPLE 8: Bulk Document Ingestion
// ============================================================
export async function exampleBulkIngest() {
  const documents = [
    {
      title: 'FAQ - Product 1',
      content: 'What is Product 1? Product 1 is a software tool that helps...',
      metadata: { category: 'faq', product: 'product-1' },
    },
    {
      title: 'FAQ - Product 2',
      content: 'How do I install Product 2? Download the installer from...',
      metadata: { category: 'faq', product: 'product-2' },
    },
    {
      title: 'User Guide',
      content: 'Getting started with our platform. First, create an account...',
      metadata: { category: 'guide' },
    },
  ];
  
  const results = [];
  for (const doc of documents) {
    const result = await ingestDocument(doc.title, doc.content, doc.metadata);
    results.push(result);
    console.log(`Ingested "${doc.title}": ${result.chunks} chunks`);
  }
  
  return results;
}
