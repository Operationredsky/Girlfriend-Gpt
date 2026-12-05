/**
 * Diagnostic: why does a specific question pass the scope guard?
 * Usage: npx tsx scripts/diagnose-scope.ts
 */
import { checkScope } from '@/lib/rag/scope-guard';
import { getRelevantMemories } from '@/lib/rag/anti-hallucination';

async function main() {
  const q = "What's my favorite color?";
  const userId = 'e2e-test-user';
  const characterId = 'tamil_01';

  // 1. Pure scope check with no memories
  const bare = checkScope(q, { characterName: 'Meera', memories: [] });
  console.log('1. Bare check (no memories):', JSON.stringify(bare, null, 2));

  // 2. What memories does the pipeline actually fetch?
  const memories = await getRelevantMemories(userId, characterId, q, 20);
  console.log(`2. Memories fetched for this query (${memories.length}):`, JSON.stringify(memories, null, 2));

  // 3. Scope check WITH those memories
  const withMem = checkScope(q, { characterName: 'Meera', memories });
  console.log('3. Check with fetched memories:', JSON.stringify(withMem, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
