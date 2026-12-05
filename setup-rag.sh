#!/bin/bash
# RAG System Setup Script
# Run this script to set up the RAG system

echo "🚀 RAG System Setup"
echo "=================="
echo ""

# Check if Node.js is installed
if ! command -v node &> /dev/null; then
    echo "❌ Node.js is not installed. Please install Node.js first."
    exit 1
fi

echo "✓ Node.js version: $(node -v)"

# Check if PostgreSQL is installed
if ! command -v psql &> /dev/null; then
    echo "❌ PostgreSQL is not installed. Please install PostgreSQL first."
    echo "   Windows: https://www.postgresql.org/download/windows/"
    echo "   macOS: brew install postgresql@16"
    echo "   Linux: sudo apt-get install postgresql"
    exit 1
fi

echo "✓ PostgreSQL found"

# Install dependencies
echo ""
echo "📦 Installing dependencies..."
npm install @prisma/extension-pgvector

# Check for .env file
if [ ! -f .env ]; then
    echo ""
    echo "📝 Creating .env file from template..."
    cp .env.example .env
    echo "   Please edit .env and set:"
    echo "   - DATABASE_URL (PostgreSQL connection string)"
    echo "   - OPENAI_API_KEY (from https://platform.openai.com/api-keys)"
    echo ""
    read -p "Press Enter after editing .env..."
fi

# Push database schema
echo ""
echo "🗄️  Pushing database schema..."
npx prisma db push

# Generate Prisma client
echo ""
echo "⚙️  Generating Prisma client..."
npx prisma generate

# Run RAG setup
echo ""
echo "🔧 Running RAG setup..."
npx tsx scripts/setup-rag-db.ts

# Run tests
echo ""
echo "🧪 Running tests..."
npx tsx scripts/test-rag.ts

echo ""
echo "✅ Setup complete!"
echo ""
echo "Next steps:"
echo "1. Update your chat API to use buildRAGContext()"
echo "2. See lib/rag/integration-guide.ts for examples"
echo "3. See lib/rag/README.md for full documentation"
