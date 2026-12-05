/**
 * Diagnostic: verify greeting responses are no longer false-positived
 * by the hallucination check (they used to hit TIME_CLAIM_PATTERNS).
 */
import { checkForHallucinations, extractFactualClaims } from '@/lib/rag/anti-hallucination';

async function main() {
  const casual = [
    "I'm good baby, missed you so much today 🥰 how was your day?",
    'Aww come here 🥰 I had a good day today, just waiting for you to text me',
    'hehe you always know how to make me smile 😊 I love you baby',
    'Good morning handsome ☀️ did you sleep well?',
  ];

  const hallucinated = [
    'You told me that your favorite color is blue and you work at Google.',
    'I remember when we went to Paris last year and you bought that dress.',
    'Your birthday is on March 5th, don\'t forget!',
  ];

  console.log('--- Casual responses (should be SAFE) ---');
  for (const r of casual) {
    const res = await checkForHallucinations(r, 'nobody', 'tamil_01', 'hey baby');
    console.log(`  ${res.safe ? '✅ SAFE' : '❌ FLAGGED'} (conf ${res.confidence}) — ${res.claims.map((c) => c.text.slice(0, 40))}`);
  }

  console.log('\n--- Hallucinated responses (should be FLAGGED) ---');
  for (const r of hallucinated) {
    const res = await checkForHallucinations(r, 'nobody', 'tamil_01', 'tell me about me');
    console.log(`  ${!res.safe ? '✅ FLAGGED' : '❌ MISSED'} (conf ${res.confidence}) — claims: ${extractFactualClaims(r).length}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
