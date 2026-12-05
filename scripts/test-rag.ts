/**
 * RAG System Test Script
 * 
 * Run this script to verify the RAG system is working correctly.
 * Usage: npx tsx scripts/test-rag.ts
 */

import { 
  buildRAGContext, 
  addMemory, 
  addMemoriesBatch, 
  ingestDocument,
  generateEmbedding,
  generateEmbeddings,
  chunkText,
} from '@/lib/rag';

async function testEmbeddingGeneration() {
  console.log('🧪 Testing Embedding Generation...\n');
  
  try {
    const embedding = await generateEmbedding('Hello, world!');
    console.log('✓ Single embedding generated:', embedding.length, 'dimensions');
    
    const embeddings = await generateEmbeddings(['Hello', 'World', 'Test']);
    console.log('✓ Batch embeddings generated:', embeddings.length, 'embeddings');
    
    return true;
  } catch (error) {
    console.error('✗ Embedding generation failed:', error);
    return false;
  }
}

async function testTextChunking() {
  console.log('\n🧪 Testing Text Chunking...\n');
  
  const longText = `
    This is a long document about various topics. It contains multiple sentences
    that should be chunked properly. The chunking algorithm should split this text
    into smaller pieces while maintaining context through overlap.
    
    Topic 1: Artificial Intelligence. AI is transforming industries worldwide.
    From healthcare to finance, AI systems are making decisions faster and more
    accurately than humans in many domains.
    
    Topic 2: Machine Learning. ML is a subset of AI that focuses on building
    systems that learn from data. These systems improve their performance over
    time without being explicitly programmed.
    
    Topic 3: Natural Language Processing. NLP enables computers to understand
    and generate human language. This technology powers chatbots, translation
    services, and text analysis tools.
  `;
  
  const chunks = chunkText(longText, 300, 50);
  console.log('✓ Text chunked into', chunks.length, 'pieces');
  console.log('✓ First chunk length:', chunks[0].length, 'chars');
  
  return chunks.length > 1;
}

async function testMemoryStorage() {
  console.log('\n🧪 Testing Memory Storage...\n');
  
  try {
    const userId = 'test-user-123';
    const characterId = 'test-character-456';
    
    // Test single memory
    const result1 = await addMemory(userId, characterId, 'test_key', 'test_value', 5);
    console.log('✓ Single memory stored:', result1.success ? 'OK' : 'FAILED');
    
    // Test batch memories
    const batchResult = await addMemoriesBatch(userId, characterId, [
      { key: 'name', value: 'John', importance: 8 },
      { key: 'city', value: 'New York', importance: 7 },
      { key: 'hobby', value: 'reading', importance: 6 },
    ]);
    console.log('✓ Batch memories stored:', batchResult.success ? `OK (${batchResult.ids.length})` : 'FAILED');
    
    return result1.success && batchResult.success;
  } catch (error) {
    console.error('✗ Memory storage failed:', error);
    return false;
  }
}

async function testDocumentIngestion() {
  console.log('\n🧪 Testing Document Ingestion...\n');
  
  try {
    const title = 'Test Document';
    const content = `
      This is a test document for the RAG system. It contains information
      about various topics that should be chunked and embedded properly.
      
      Section 1: Introduction. The RAG system combines retrieval with
      generation to provide more accurate and context-aware responses.
      
      Section 2: Components. The system consists of embeddings, vector
      search, and context building modules that work together.
      
      Section 3: Benefits. RAG systems reduce hallucinations, provide
      up-to-date information, and enable domain-specific knowledge.
    `;
    
    const metadata = { category: 'test', tags: ['test', 'rag'] };
    
    const result = await ingestDocument(title, content, metadata);
    console.log('✓ Document ingested:', result.success ? `OK (${result.chunks} chunks)` : 'FAILED');
    
    return result.success;
  } catch (error) {
    console.error('✗ Document ingestion failed:', error);
    return false;
  }
}

async function testRAGContext() {
  console.log('\n🧪 Testing RAG Context Building...\n');
  
  try {
    const userId = 'test-user-123';
    const characterId = 'test-character-456';
    
    const context = await buildRAGContext(userId, characterId, 'test query', {
      maxMemories: 5,
      maxDocuments: 3,
      minScore: 0.3,
    });
    
    console.log('✓ RAG context built:');
    console.log('  - Memories found:', context.memories.length);
    console.log('  - Documents found:', context.documents.length);
    console.log('  - Context length:', context.combinedContext.length, 'chars');
    
    return true;
  } catch (error) {
    console.error('✗ RAG context building failed:', error);
    return false;
  }
}

async function runAllTests() {
  console.log('🚀 Starting RAG System Tests\n');
  console.log('='.repeat(50));
  
  const results = await Promise.all([
    testEmbeddingGeneration(),
    testTextChunking(),
    testMemoryStorage(),
    testDocumentIngestion(),
    testRAGContext(),
  ]);
  
  console.log('\n' + '='.repeat(50));
  console.log('📊 Test Results:');
  console.log(`  ✓ Passed: ${results.filter(r => r).length}`);
  console.log(`  ✗ Failed: ${results.filter(r => !r).length}`);
  
  if (results.every(r => r)) {
    console.log('\n✅ All tests passed! RAG system is ready to use.');
  } else {
    console.log('\n⚠️  Some tests failed. Check the errors above.');
  }
  
  process.exit(results.every(r => r) ? 0 : 1);
}

// Run tests
runAllTests().catch(console.error);
