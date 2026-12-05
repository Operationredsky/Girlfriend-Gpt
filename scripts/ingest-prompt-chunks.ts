/**
 * Script to ingest all prompt chunks into the vector database
 * 
 * Usage: npx tsx scripts/ingest-prompt-chunks.ts
 */

import { ingestPromptChunks, searchPromptChunks } from '@/lib/rag/prompt-rag';
import { ALL_PROMPT_CHUNKS, getChunksForMode } from '@/lib/rag/prompt-chunks';

async function main() {
  console.log('🚀 Starting Prompt Chunks Ingestion\n');
  console.log('='.repeat(60));

  // Step 1: Show stats about chunks
  const sfwChunks = getChunksForMode('sfw');
  const nsfwChunks = getChunksForMode('nsfw');
  const alwaysChunks = ALL_PROMPT_CHUNKS.filter((c) => c.mode === 'always');

  console.log('\n📊 Chunk Statistics:');
  console.log(`  Total chunks: ${ALL_PROMPT_CHUNKS.length}`);
  console.log(`  Always included: ${alwaysChunks.length}`);
  console.log(`  SFW-specific: ${sfwChunks.length - alwaysChunks.length}`);
  console.log(`  NSFW-specific: ${nsfwChunks.length - alwaysChunks.length}`);

  // Show category breakdown
  const categories = new Map<string, number>();
  ALL_PROMPT_CHUNKS.forEach((c) => {
    categories.set(c.category, (categories.get(c.category) || 0) + 1);
  });

  console.log('\n📂 Categories:');
  categories.forEach((count, category) => {
    console.log(`  ${category}: ${count}`);
  });

  // Step 2: Ingest all chunks
  console.log('\n' + '='.repeat(60));
  console.log('\n📥 Ingesting chunks into vector database...\n');

  const result = await ingestPromptChunks();

  console.log('\n' + '='.repeat(60));
  console.log('\n✅ Ingestion Complete!');
  console.log(`  Total: ${result.total}`);
  console.log(`  Succeeded: ${result.succeeded}`);
  console.log(`  Failed: ${result.failed}`);

  if (result.errors.length > 0) {
    console.log('\n❌ Errors:');
    result.errors.forEach((err) => console.log(`  - ${err}`));
  }

  // Step 3: Test retrieval
  console.log('\n' + '='.repeat(60));
  console.log('\n🔍 Testing Retrieval...\n');

  const testQueries = [
    { query: 'how should I reply to a compliment?', mode: 'sfw' as const },
    { query: 'what should I say when he flirts with me sexually?', mode: 'nsfw' as const },
    { query: 'how to avoid repeating myself', mode: 'sfw' as const },
    { query: 'language matching rules', mode: 'sfw' as const },
    { query: 'how to sound human and natural', mode: 'sfw' as const },
    { query: 'mood swings and emotional responses', mode: 'sfw' as const },
  ];

  for (const test of testQueries) {
    const chunks = await searchPromptChunks(test.query, test.mode, 5, 0.2);
    console.log(`\n📝 Query: "${test.query}" (mode: ${test.mode})`);
    console.log(`   Found ${chunks.length} chunks:`);
    chunks.forEach((rc, i) => {
      console.log(`   ${i + 1}. [${rc.score.toFixed(2)}] ${rc.chunk.label} (${rc.chunk.category})`);
    });
  }

  // Step 4: Summary
  console.log('\n' + '='.repeat(60));
  console.log('\n🎉 Setup Complete!\n');
  console.log('Next steps:');
  console.log('1. Update your chat API to use secureGenerateResponse()');
  console.log('2. See lib/rag/secure-provider.ts for examples');
  console.log('3. See lib/rag/prompt-rag.ts for advanced usage');
  console.log('\n' + '='.repeat(60));
}

main().catch((error) => {
  console.error('\n❌ Ingestion failed:', error);
  process.exit(1);
});
