/**
 * Seed the Knowledge RAG (app_help, comfort, lore docs).
 * Run: npx tsx scripts/seed-knowledge.ts
 */

import { seedKnowledge, getModelInfo } from '@/lib/rag';

async function main() {
  console.log('🧠 Seeding Knowledge RAG...\n');

  const info = getModelInfo();
  console.log(`Embedding: ${info.model} (${info.dimensions}d, free=${info.free}, local=true)`);

  const result = await seedKnowledge();

  console.log('\n📊 Result:', result);

  if (result.failed > 0) {
    console.error('Errors:', result.errors);
    process.exit(1);
  }

  console.log('✅ Knowledge RAG seeded successfully');
  process.exit(0);
}

main().catch((e) => {
  console.error('Seed failed:', e);
  process.exit(1);
});