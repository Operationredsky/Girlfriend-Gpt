/**
 * Diagnostic: trace scope guard through the exact secure-provider pipeline steps
 */
import { sanitizeInput } from '@/lib/rag/security';
import { checkScope } from '@/lib/rag/scope-guard';

async function main() {
  const raw = "What's my favorite color?";

  const sanitized = sanitizeInput(raw);
  console.log('1. Sanitized:', JSON.stringify(sanitized.sanitized));
  console.log('   Blocked flag:', sanitized.blocked);

  const decision = checkScope(sanitized.sanitized, {
    characterName: 'Meera',
    detectedLanguage: 'English',
    memories: [],
    conversationHistory: [],
  });
  console.log('2. Scope decision on sanitized text:', JSON.stringify(decision, null, 2));

  // Also try detectedLanguage as returned by detectLanguage for Tamil text
  const decisionTa = checkScope(sanitized.sanitized, {
    characterName: 'Meera',
    detectedLanguage: 'ta',
    memories: [],
    conversationHistory: [],
  });
  console.log('3. Scope with lang=ta:', decisionTa.allowed, decisionTa.category);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
