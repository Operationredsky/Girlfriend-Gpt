/**
 * Database Setup Script for RAG System (SQLite)
 * 
 * Sets up the SQLite database with necessary indexes.
 * 
 * Usage: npx tsx scripts/setup-rag-db.ts
 */

import prisma from '@/lib/prisma';

async function main() {
  console.log('Setting up RAG database (SQLite)...\n');
  
  // Step 1: Verify tables exist
  console.log('1. Verifying tables...');
  
  try {
    const memoryCount = await prisma.memory.count();
    console.log(`   ✓ Memory table exists (${memoryCount} records)`);
  } catch (error) {
    console.log('   ✗ Memory table missing');
  }
  
  try {
    const docCount = await prisma.document.count();
    console.log(`   ✓ Document table exists (${docCount} records)`);
  } catch (error) {
    console.log('   ✗ Document table missing');
  }
  
  // Step 2: Create indexes (SQLite supports basic indexes)
  console.log('\n2. Creating indexes...');
  
  try {
    // Create indexes using raw SQL (SQLite)
    await prisma.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS idx_memory_user_character 
      ON Memory(userId, characterId)
    `);
    console.log('   ✓ Memory user-character index created');
  } catch (error) {
    console.log('   ⚠ Memory index may already exist');
  }
  
  try {
    await prisma.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS idx_document_title 
      ON Document(title)
    `);
    console.log('   ✓ Document title index created');
  } catch (error) {
    console.log('   ⚠ Document index may already exist');
  }
  
  try {
    await prisma.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS idx_memory_importance 
      ON Memory(importance DESC)
    `);
    console.log('   ✓ Memory importance index created');
  } catch (error) {
    console.log('   ⚠ Importance index may already exist');
  }
  
  // Step 3: Verify setup
  console.log('\n3. Verifying setup...');
  
  const tableCheck = await prisma.$queryRaw`
    SELECT name FROM sqlite_master 
    WHERE type='table' 
    AND name IN ('Memory', 'Document', 'User', 'Conversation', 'Message')
  `;
  console.log('   ✓ Tables found:', tableCheck);
  
  console.log('\n✅ RAG database setup complete!\n');
  console.log('Next steps:');
  console.log('1. Run: npx tsx scripts/ingest-prompt-chunks.ts');
  console.log('2. Run: npx tsx scripts/test-complete-system.ts');
}

main()
  .catch((e) => {
    console.error('Setup failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
