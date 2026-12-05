@echo off
REM RAG System Setup Script for Windows
REM Run this script to set up the RAG system

echo 🚀 RAG System Setup
echo ==================
echo.

REM Check if Node.js is installed
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo ❌ Node.js is not installed. Please install Node.js first.
    pause
    exit /b 1
)

echo ✓ Node.js found

REM Check if PostgreSQL is installed
where psql >nul 2>nul
if %errorlevel% neq 0 (
    echo ❌ PostgreSQL is not installed. Please install PostgreSQL first.
    echo    Windows: https://www.postgresql.org/download/windows/
    pause
    exit /b 1
)

echo ✓ PostgreSQL found

REM Install dependencies
echo.
echo 📦 Installing dependencies...
call npm install @prisma/extension-pgvector

REM Check for .env file
if not exist .env (
    echo.
    echo 📝 Creating .env file from template...
    copy .env.example .env
    echo    Please edit .env and set:
    echo    - DATABASE_URL (PostgreSQL connection string)
    echo    - OPENAI_API_KEY (from https://platform.openai.com/api-keys)
    echo.
    pause
)

REM Push database schema
echo.
echo 🗄️  Pushing database schema...
call npx prisma db push

REM Generate Prisma client
echo.
echo ⚙️  Generating Prisma client...
call npx prisma generate

REM Run RAG setup
echo.
echo 🔧 Running RAG setup...
call npx tsx scripts/setup-rag-db.ts

REM Run tests
echo.
echo 🧪 Running tests...
call npx tsx scripts/test-rag.ts

echo.
echo ✅ Setup complete!
echo.
echo Next steps:
echo 1. Update your chat API to use buildRAGContext()
echo 2. See lib/rag/integration-guide.ts for examples
echo 3. See lib/rag/README.md for full documentation
echo.
pause
