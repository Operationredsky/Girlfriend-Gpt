# RAG System Setup Checklist

Use this checklist to verify your RAG system is set up correctly.

## ✅ Pre-Setup Requirements

- [ ] PostgreSQL installed and running
- [ ] Node.js 18+ installed
- [ ] OpenAI API key obtained (https://platform.openai.com/api-keys)
- [ ] Project dependencies installed (`npm install`)

## ✅ Environment Setup

- [ ] Created `.env` file from `.env.example`
- [ ] Set `DATABASE_URL` in `.env`
- [ ] Set `OPENAI_API_KEY` in `.env`
- [ ] Verified PostgreSQL connection works

## ✅ Database Setup

- [ ] Installed `@prisma/extension-pgvector`: `npm install @prisma/extension-pgvector`
- [ ] Pushed schema: `npx prisma db push`
- [ ] Generated client: `npx prisma generate`
- [ ] Ran setup script: `npx tsx scripts/setup-rag-db.ts`
- [ ] Verified pgvector extension: `psql -d girlfriend_gpt -c "SELECT extname FROM pg_extension WHERE extname='vector';"`
- [ ] Verified tables exist: `psql -d girlfriend_gpt -c "\dt"`

## ✅ Testing

- [ ] Ran test script: `npx tsx scripts/test-rag.ts`
- [ ] All tests passed (5/5)
- [ ] Embedding generation works
- [ ] Text chunking works
- [ ] Memory storage works
- [ ] Document ingestion works
- [ ] RAG context building works

## ✅ Integration

- [ ] Updated `app/api/chat/route.ts` imports
- [ ] Replaced `getMemories()` with `buildRAGContext()`
- [ ] Replaced `extractMemories()` with `extractAndStoreMemories()`
- [ ] Tested chat API with RAG system
- [ ] Verified memories are being stored with embeddings
- [ ] Verified search returns relevant results

## ✅ Verification Commands

Run these commands to verify each step:

```bash
# 1. Check PostgreSQL connection
psql -U postgres -d girlfriend_gpt -c "SELECT 1;"

# 2. Check pgvector extension
psql -d girlfriend_gpt -c "SELECT extname, extversion FROM pg_extension WHERE extname = 'vector';"

# 3. Check tables
psql -d girlfriend_gpt -c "\dt"

# 4. Check indexes
psql -d girlfriend_gpt -c "\di idx_*"

# 5. Run RAG tests
npx tsx scripts/test-rag.ts

# 6. Test embedding generation
npx tsx -e "
import { generateEmbedding } from './lib/rag';
generateEmbedding('test').then(e => console.log('✓ Embedding:', e.length, 'dims'));
"

# 7. Test memory storage
npx tsx -e "
import { addMemory, buildRAGContext } from './lib/rag';
addMemory('test-user', 'test-char', 'test_key', 'test_value', 5)
  .then(r => console.log('✓ Memory stored:', r.success))
  .then(() => buildRAGContext('test-user', 'test-char', 'test'))
  .then(ctx => console.log('✓ RAG context:', ctx.memories.length, 'memories'));
"
```

## ✅ Troubleshooting

### Issue: "pgvector extension not found"
**Solution:**
```bash
# Install pgvector
# Ubuntu/Debian:
sudo apt-get install postgresql-16-pgvector

# macOS:
brew install postgresql@16 pgvector

# Windows:
# Download from: https://github.com/pgvector/pgvector/releases
```

### Issue: "OpenAI API key not set"
**Solution:**
```bash
# Add to .env
echo 'OPENAI_API_KEY="sk-your-key-here"' >> .env
```

### Issue: "Connection refused"
**Solution:**
```bash
# Check PostgreSQL is running
sudo service postgresql start  # Linux
brew services start postgresql@16  # macOS
# Windows: Check Services app
```

### Issue: "Prisma client not generated"
**Solution:**
```bash
npx prisma generate
```

### Issue: "Table does not exist"
**Solution:**
```bash
npx prisma db push
```

## ✅ Performance Optimization

- [ ] Used batch operations for multiple memories
- [ ] Tuned `minScore` based on your needs (0.5 default)
- [ ] Limited `maxMemories` to reasonable numbers (10-15)
- [ ] Enabled hybrid search for better recall
- [ ] Added HNSW indexes (done by setup script)

## ✅ Production Checklist

- [ ] Environment variables set in production
- [ ] Database backups configured
- [ ] OpenAI API rate limits monitored
- [ ] Error logging configured
- [ ] Performance monitoring setup
- [ ] Security review completed

## 📞 Support

- **Documentation**: `lib/rag/README.md`
- **Examples**: `lib/rag/examples.ts`
- **Integration Guide**: `lib/rag/integration-guide.ts`
- **Setup Script**: `scripts/setup-rag-db.ts`
- **Test Script**: `scripts/test-rag.ts`
- **Summary**: `IMPLEMENTATION-SUMMARY.md`

---

## 🎉 Setup Complete!

Once all items are checked, your RAG system is ready to use!

**Next Steps:**
1. Integrate into your chat API (see `lib/rag/integration-guide.ts`)
2. Test with real conversations
3. Monitor performance and adjust parameters as needed
4. Consider adding more documents/knowledge bases as needed
