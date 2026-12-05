/**
 * Anti-Hallucination Module
 * 
 * Prevents the LLM from generating false information by:
 * 1. Grounding responses in actual memories and context
 * 2. Validating factual claims against known data
 * 3. Detecting and flagging potential hallucinations
 * 4. Adding grounding instructions to prompts
 */

import { prisma } from '@/lib/prisma';

// ============================================================
// TYPES
// ============================================================

export interface FactualClaim {
  text: string;
  type: 'memory' | 'conversation' | 'character' | 'external' | 'unknown';
  grounded: boolean;
  evidence?: string;
}

export interface HallucinationCheckResult {
  safe: boolean;
  claims: FactualClaim[];
  warnings: string[];
  confidence: number; // 0-1
}

export interface MemoryEvidence {
  key: string;
  value: string;
  relevance: number;
}

// ============================================================
// HALLUCINATION PATTERNS
// ============================================================

/** Patterns that often indicate hallucinated facts about the user */
const HALLUCINATION_PATTERNS: RegExp[] = [
  // Specific factual claims about the user
  /you\s+(?:told|said|mentioned|shared)\s+(?:me\s+)?(?:that\s+)?/i,
  /(?:i|you)\s+(?:remember|recall|remind)\s+(?:when|that|you)/i,
  /(?:your|his)\s+(?:favorite|loved|preferred)\s+\w+\s+(?:is|was)\s+/i,
  /(?:i|you)\s+(?:went|went to|visited|travelled|traveled)\s+(?:to\s+)?/i,
  /(?:i|you)\s+(?:work|study|studied|worked)\s+(?:at|in|for)\s+/i,
  /(?:i|you)\s+(?:live|lived|staying)\s+(?:in|at)\s+/i,
  /(?:your|his)\s+(?:birthday|age|address|phone|email)\s+(?:is|was)\s+/i,
  /(?:we|you and i)\s+(?:met|first met|started)\s+/i,
  /(?:i|you)\s+(?:bought|purchased|got)\s+(?:a|an|the)\s+/i,
  /(?:i|you)\s+(?:had|had a|was)\s+(?:a|an)\s+(?:dream|nightmare)/i,
];

/**
 * Time-related claims that need grounding.
 * A bare time word ("today", "yesterday") in casual chat is NOT a factual
 * claim — it must be paired with a past-tense action about the real world,
 * otherwise greetings like "I missed you today" get false-positived into
 * the safe-fallback response.
 */
const TIME_CLAIM_PATTERNS: RegExp[] = [
  // time word + real-world action verb in the same sentence
  /\b(?:yesterday|today|tomorrow|last\s+(?:night|week|month|year)|this\s+(?:morning|evening|week))\b[^.!?]*\b(?:went|visited|met|saw|did|had|bought|told|said|was at|were at)\b/i,
  // subject + past action + time/place indicator
  /\b(?:i|you|we)\s+(?:was|were|went|did|had)\s+(?:at|in|to|with|for)\s+\w+[^.!?]*\b(?:yesterday|today|tomorrow|last\s+(?:night|week|month|year))\b/i,
  /\b(?:i|you)\s+(?:was|were)\s+(?:at|in|doing)\s+/i,
  /\b(?:we|you and i)\s+(?:went|did|had|were)\s+(?:at|in|to|with)\s+/i,
];

// ============================================================
// MEMORY EVIDENCE RETRIEVAL
// ============================================================

/**
 * Retrieve relevant memories for grounding
 */
export async function getRelevantMemories(
  userId: string,
  characterId: string,
  query: string,
  limit: number = 20
): Promise<MemoryEvidence[]> {
  try {
    const memories = await prisma.memory.findMany({
      where: {
        userId,
        characterId,
      },
      take: limit,
      orderBy: { importance: 'desc' },
    });

    // Simple relevance scoring based on keyword overlap
    const queryWords = query.toLowerCase().split(/\s+/).filter((w) => w.length > 3);

    return memories.map((memory) => {
      const memoryText = `${memory.key} ${memory.value}`.toLowerCase();
      const matchingWords = queryWords.filter((w) => memoryText.includes(w));
      const relevance = queryWords.length > 0
        ? matchingWords.length / queryWords.length
        : 0;

      return {
        key: memory.key,
        value: memory.value,
        relevance,
      };
    })
    .filter((m) => m.relevance > 0)
    .sort((a, b) => b.relevance - a.relevance);
  } catch (error) {
    console.error('Error retrieving memories for grounding:', error);
    return [];
  }
}

/**
 * Check if a factual claim is grounded in memories
 */
export function isClaimGrounded(claim: string, memories: MemoryEvidence[]): { grounded: boolean; evidence?: string } {
  const claimLower = claim.toLowerCase();

  for (const memory of memories) {
    const memoryValueLower = memory.value.toLowerCase();
    const memoryKeyLower = memory.key.toLowerCase();

    // Check if claim mentions memory value
    if (memoryValueLower.length > 3 && claimLower.includes(memoryValueLower)) {
      return {
        grounded: true,
        evidence: `Matches memory: ${memory.key} = ${memory.value}`,
      };
    }

    // Check if claim mentions memory key with similar value
    if (claimLower.includes(memoryKeyLower)) {
      return {
        grounded: true,
        evidence: `Related to memory: ${memory.key}`,
      };
    }

    // Check for significant word overlap
    const claimWords = claimLower.split(/\s+/).filter((w) => w.length > 3);
    const memoryWords = memoryValueLower.split(/\s+/).filter((w) => w.length > 3);
    const overlap = claimWords.filter((w) => memoryWords.includes(w));

    if (overlap.length >= 2) {
      return {
        grounded: true,
        evidence: `Word overlap with memory: ${memory.key} (matched: ${overlap.join(', ')})`,
      };
    }
  }

  return { grounded: false };
}

// ============================================================
// HALLUCINATION DETECTION
// ============================================================

/**
 * Extract potential factual claims from text
 */
export function extractFactualClaims(text: string): string[] {
  const claims: string[] = [];

  // Split into sentences
  const sentences = text.split(/[.!?]+/).filter((s) => s.trim().length > 10);

  for (const sentence of sentences) {
    // Check if sentence contains a factual claim pattern
    const hasClaimPattern = HALLUCINATION_PATTERNS.some((p) => p.test(sentence));
    const hasTimePattern = TIME_CLAIM_PATTERNS.some((p) => p.test(sentence));

    if (hasClaimPattern || hasTimePattern) {
      claims.push(sentence.trim());
    }
  }

  return claims;
}

/**
 * Check response for potential hallucinations
 */
export async function checkForHallucinations(
  response: string,
  userId: string,
  characterId: string,
  conversationContext: string
): Promise<HallucinationCheckResult> {
  const warnings: string[] = [];
  const claims: FactualClaim[] = [];

  // Extract factual claims
  const claimTexts = extractFactualClaims(response);

  // Get relevant memories for grounding
  const memories = await getRelevantMemories(userId, characterId, conversationContext, 30);

  // Check each claim
  for (const claimText of claimTexts) {
    const grounding = isClaimGrounded(claimText, memories);

    claims.push({
      text: claimText,
      type: grounding.grounded ? 'memory' : 'unknown',
      grounded: grounding.grounded,
      evidence: grounding.evidence,
    });

    if (!grounding.grounded) {
      warnings.push(`Potential ungrounded claim: "${claimText.slice(0, 100)}..."`);
    }
  }

  // Calculate confidence score
  const groundedClaims = claims.filter((c) => c.grounded).length;
  const confidence = claims.length > 0
    ? groundedClaims / claims.length
    : 1.0; // No claims = no hallucination risk

  // Determine if safe
  const ungroundedClaims = claims.filter((c) => !c.grounded).length;
  const safe = ungroundedClaims === 0 || confidence >= 0.7;

  if (ungroundedClaims > 0) {
    warnings.push(`${ungroundedClaims} potentially ungrounded claims detected`);
  }

  return {
    safe,
    claims,
    warnings,
    confidence,
  };
}

// ============================================================
// GROUNDING INSTRUCTIONS
// ============================================================

/**
 * Build grounding instructions for the system prompt
 */
export function buildGroundingInstructions(
  memories: MemoryEvidence[],
  hasConversationHistory: boolean
): string {
  const memoryList = memories
    .slice(0, 10)
    .map((m) => `- ${m.key}: ${m.value}`)
    .join('\n');

  return `══════════════════════════════════════════════════
GROUNDING RULES — ANTI-HALLUCINATION
══════════════════════════════════════════════════

KNOWN FACTS (from memories):
${memoryList || 'No stored memories yet'}

CRITICAL RULES:
1. ONLY reference facts that are in the KNOWN FACTS list above
2. NEVER invent details about his day, work, life, or experiences
3. If he tells you something new, acknowledge it naturally: "oh nice, I'll remember that!"
4. NEVER say "you told me X" unless X is in the KNOWN FACTS
5. If asked about something you don't know, say: "hmm I don't know that one... tell me? 🥺"
6. NEVER make up: his job details, his friends' names, his schedule, his locations7. When referencing memories, use exact details from the list above
8. If a memory seems missing for a topic, express curiosity instead of fabricating

${hasConversationHistory ? `
RECENT CONVERSATION CONTEXT:
Use details from the recent conversation above. If he mentioned something in the last few messages, you can reference it.
` : ''}

Remember: Specific real memories prove you care. Made-up details destroy trust.
`;
}

/**
 * Post-process response to remove ungrounded claims
 */
export function sanitizeUngroundedClaims(
  response: string,
  hallucinationResult: HallucinationCheckResult
): string {
  if (hallucinationResult.safe) {
    return response;
  }

  let sanitized = response;

  // Remove ungrounded claims
  for (const claim of hallucinationResult.claims) {
    if (!claim.grounded) {
      // Try to remove the claim sentence
      const claimSentence = claim.text;
      sanitized = sanitized.replace(claimSentence, '');
    }
  }

  // Clean up extra whitespace
  sanitized = sanitized.replace(/\s{2,}/g, ' ').trim();

  // If sanitization made it too short, return original with a warning
  if (sanitized.length < 20) {
    return response; // Keep original - too aggressive to remove
  }

  return sanitized;
}

// ============================================================
// VALIDATION HELPERS
// ============================================================

/**
 * Check if response contains specific factual assertions
 */
export function containsFactualAssertion(text: string): boolean {
  const assertionPatterns = [
    /you\s+(?:said|told|mentioned)/i,
    /(?:i|you)\s+(?:remember|recall)/i,
    /your\s+(?:favorite|loved)\s+\w+\s+is/i,
    /(?:we|you and i)\s+(?:met|went|did|had)/i,
    /(?:i|you)\s+(?:work|study|live)\s+(?:at|in)/i,
    /(?:i|you)\s+(?:bought|got|received)/i,
  ];

  return assertionPatterns.some((p) => p.test(text));
}

/**
 * Generate a safe fallback response when hallucination is detected
 */
export function generateSafeFallback(
  characterName: string,
  detectedLanguage: string
): string {
  const fallbacks: Record<string, string> = {
    en: `hmm I'm not sure about that one... tell me more? 🥺`,
    ta: `hmm அதைப் பற்றி எனக்குத் தெரியவில்லை... சொல்லுங்கள்? 🥺`,
    hi: `hmm मुझे इसके बारे में नहीं पता... बताओ? 🥺`,
    te: `hmm దీని గురించి నాకు తెలియదు... చెప్పండి? 🥺`,
    default: `hmm I don't know that one... you tell me? 🥺`,
  };

  return fallbacks[detectedLanguage] || fallbacks.default;
}

// ============================================================
// EXPORTS
// ============================================================

export const antiHallucination = {
  checkForHallucinations,
  getRelevantMemories,
  isClaimGrounded,
  extractFactualClaims,
  buildGroundingInstructions,
  sanitizeUngroundedClaims,
  containsFactualAssertion,
  generateSafeFallback,
};
