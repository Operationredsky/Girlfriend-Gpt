/**
 * RAG Integration Guide - How to integrate into existing chat API
 * 
 * This file shows the exact changes needed to integrate the RAG system
 * into your existing chat API. Copy these patterns into your code.
 */

// ============================================================
// BEFORE (Current Implementation - lib/llm/provider.ts)
// ============================================================
/*
import { Memory } from './memory';

function buildRAGContext(
  character: CharacterConfig,
  messages: ChatMessage[],
  memories: string[],  // Simple string array
  nsfwMode: boolean
): RAGContext {
  // ... existing implementation
  const memoryContext = memories.length > 0
    ? `RELATIONSHIP MEMORIES:\n${memories.join('\n')}`
    : 'No previous memories yet.';
  
  return { memoryContext, ... };
}
*/

// ============================================================
// AFTER (With RAG System - Recommended Changes)
// ============================================================

/*
// 1. Add these imports to your chat API route (app/api/chat/route.ts)
import { buildRAGContext, extractAndStoreMemories } from '@/lib/rag';

// 2. Replace the memory retrieval logic in your POST handler
export async function POST(req: Request) {
  const body = await req.json();
  const { messages, characterId, userId, nsfwMode, provider, modelId, emotionState } = body;
  
  // ... existing validation code ...
  
  // OLD: Get memories using in-memory store
  // const memories = getMemories(userId || 'default', characterId, 15);
  // const memoryStrings = memories.map((m) => `${m.key}: ${m.value}`);
  
  // NEW: Build RAG context with vector search
  const userMessage = messages[messages.length - 1]?.content || '';
  const ragContext = await buildRAGContext(userId || 'default', characterId, userMessage, {
    maxMemories: 15,
    maxDocuments: 5,
    minScore: 0.5,
    useHybridSearch: true,
  });
  
  // Pass RAG context to generateResponse
  const { content, emotion } = await generateResponse(
    messages,
    character,
    ragContext.memories,  // Pass memories as string array
    nsfwMode,
    provider || 'openrouter',
    modelId
  );
  
  // ... existing emotion state update ...
  
  // OLD: Extract memories using regex patterns
  // extractMemories(userId || 'default', characterId, lastUserMsg, content);
  
  // NEW: Extract and store memories with embeddings
  await extractAndStoreMemories(userId || 'default', characterId, userMessage, content);
  
  return NextResponse.json({ content, emotion, emotionState: newEmotionState });
}
*/

// ============================================================
// OPTIONAL: Update generateResponse to accept RAG context
// ============================================================

/*
// In lib/llm/provider.ts, update the function signature:
export async function generateResponse(
  messages: ChatMessage[],
  character: CharacterConfig,
  memories: string[] = [],  // This stays the same - just a string array
  nsfwMode: boolean = false,
  provider: string = 'openrouter',
  modelId?: string
): Promise<{ content: string; emotion: string }> {
  // ... existing code ...
  
  // The buildRAGContext function already handles the memory formatting
  // No changes needed here if you pass memories as string array
}
*/

// ============================================================
// COMPLETE EXAMPLE: Updated Chat API Route
// ============================================================

/*
// app/api/chat/route.ts (COMPLETE UPDATED VERSION)

import { NextResponse } from 'next/server';
import { generateResponse } from '@/lib/llm/provider';
import { buildRAGContext, extractAndStoreMemories } from '@/lib/rag';  // NEW IMPORT
import { characters } from '@/lib/characters/database';
import { updateEmotionState } from '@/lib/emotions';
import type { CharacterConfig } from '@/lib/types';

// ... existing hydratePersona function ...

export async function POST(req: Request) {
  console.log('=== Chat API called ===');

  try {
    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Request body must be an object' }, { status: 400 });
    }

    const { messages, characterId, userId, nsfwMode, provider, modelId, emotionState } = body;

    // ... existing validation code ...

    let character: CharacterConfig | undefined = characters.find((c) => c.id === characterId);

    // ... existing persona hydration ...

    if (!character) {
      return NextResponse.json({ error: 'Character not found' }, { status: 404 });
    }

    console.log('Found character:', character.name);

    // NEW: Build RAG context with vector search
    const userMessage = messages[messages.length - 1]?.content || '';
    const ragContext = await buildRAGContext(userId || 'default', characterId, userMessage, {
      maxMemories: 15,
      maxDocuments: 5,
      minScore: 0.5,
      useHybridSearch: true,
    });

    console.log('RAG memories found:', ragContext.memories.length);
    console.log('RAG documents found:', ragContext.documents.length);

    // Generate response using RAG system
    const { content, emotion } = await generateResponse(
      messages,
      character,
      ragContext.memories,  // Pass RAG memories
      nsfwMode,
      provider || 'openrouter',
      modelId
    );

    console.log('Response generated, length:', content.length);
    console.log('Emotion:', emotion);

    // NEW: Extract and store memories with embeddings
    const lastUserMsg = messages[messages.length - 1]?.content || '';
    await extractAndStoreMemories(userId || 'default', characterId, lastUserMsg, content);

    // Update emotion state (unchanged)
    const newEmotionState = updateEmotionState(
      emotionState || {
        current: 'neutral',
        intensity: 5,
        history: [],
        affection: 50,
        trust: 50,
        arousal: 0,
        mood: 'neutral',
      },
      lastUserMsg,
      content,
      emotion
    );

    console.log('=== Chat API success ===');

    return NextResponse.json({
      content,
      emotion,
      emotionState: newEmotionState,
    });
  } catch (error) {
    console.error('=== Chat API Error ===', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Something went wrong' },
      { status: 500 }
    );
  }
}
*/

// ============================================================
// MIGRATION SCRIPT: Move existing memories to RAG system
// ============================================================

/*
// scripts/migrate-memories.ts
// Run this script to migrate existing in-memory memories to the RAG system

import { prisma } from '@/lib/prisma';
import { addMemoriesBatch } from '@/lib/rag';

async function migrateMemories() {
  console.log('Starting memory migration...\n');
  
  // 1. Get all existing users and characters
  const users = await prisma.user.findMany({
    select: { id: true },
  });
  
  // 2. For each user, get their memories from the old system
  // (You'll need to export from lib/memory.ts first)
  
  // 3. Import to RAG system
  for (const user of users) {
    const oldMemories = await getOldMemories(user.id); // Your old function
    
    if (oldMemories.length > 0) {
      const result = await addMemoriesBatch(
        user.id,
        oldMemories[0].characterId, // Assuming one character per user
        oldMemories.map(m => ({
          key: m.key,
          value: m.value,
          importance: m.importance,
        }))
      );
      
      console.log(`Migrated ${result.ids.length} memories for user ${user.id}`);
    }
  }
  
  console.log('\n✅ Migration complete!');
}

migrateMemories().catch(console.error);
*/

// ============================================================
// TESTING: Verify RAG Integration
// ============================================================

/*
// scripts/test-integration.ts
// Run this to verify the RAG integration works

import { buildRAGContext, addMemory } from '@/lib/rag';

async function testIntegration() {
  const userId = 'test-user';
  const characterId = 'test-character';
  
  // 1. Store a test memory
  await addMemory(userId, characterId, 'user_name', 'John', 8);
  console.log('✓ Test memory stored');
  
  // 2. Search for it
  const context = await buildRAGContext(userId, characterId, 'What is my name?');
  
  if (context.memories.some(m => m.includes('John'))) {
    console.log('✓ RAG search found the memory');
  } else {
    console.log('✗ RAG search did not find the memory');
  }
  
  // 3. Verify it's in the combined context
  if (context.combinedContext.includes('John')) {
    console.log('✓ Memory included in combined context');
  } else {
    console.log('✗ Memory not in combined context');
  }
  
  console.log('\n✅ Integration test complete!');
}

testIntegration().catch(console.error);
*/

// ============================================================
// PERFORMANCE TIPS
// ============================================================

/*
1. USE BATCH OPERATIONS
   - Instead of adding memories one by one, use addMemoriesBatch
   - This reduces API calls and is faster

2. TUNE MIN SCORE
   - Higher (0.7+) = more relevant results, fewer results
   - Lower (0.3+) = more results, less relevant
   - Start with 0.5 and adjust based on your needs

3. LIMIT RESULTS
   - maxMemories: 10-15 is usually enough
   - maxDocuments: 3-5 for document search
   - More results = longer prompts = higher costs

4. USE HYBRID SEARCH
   - useHybridSearch: true combines vector + keyword
   - Better recall than vector-only search
   - Slightly slower but more accurate

5. CACHE FREQUENT QUERIES
   - If you have common queries, cache the results
   - Reduces database load and improves response time
*/

export {};
