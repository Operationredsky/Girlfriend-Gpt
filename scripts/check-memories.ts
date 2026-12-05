/**
 * Inspect memories stored for the E2E test user
 */
import prisma from '@/lib/prisma';

async function main() {
  const memories = await prisma.memory.findMany({
    where: { userId: 'e2e-test-user' },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  console.log(`Total memories for e2e-test-user: ${memories.length}`);
  for (const m of memories) {
    console.log(`  [${m.characterId}] ${m.key} = ${m.value} (imp ${m.importance}, ${m.createdAt.toISOString()})`);
  }
}

main()
  .catch((e) => console.error(e))
  .finally(() => prisma.$disconnect());
