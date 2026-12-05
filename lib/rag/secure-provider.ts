/**
 * Secure LLM Provider with RAG, Anti-Hallucination, Security & Jailbreak Protection
 * 
 * Main entry point combining:
 * 1. Prompt RAG - dynamic system prompt from vector DB
 * 2. Security - input sanitization, injection prevention
 * 3. Jailbreak Protection - advanced jailbreak detection
 * 4. Anti-Hallucination - grounding in memories
 * 5. Rate Limiting - abuse prevention
 * 6. Audit Logging - security event tracking
 * 
 * FREE: Embeddings run locally, no API key needed for embeddings!
 */

import { generateResponse } from '../llm/provider';
import { CharacterConfig } from '../types';
import { getSecurePromptRAG, assembleSystemPrompt } from './prompt-rag';

// Local ChatMessage type (provider.ts does not export its own)
interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}
import {
  antiHallucination,
  checkForHallucinations,
  buildGroundingInstructions,
  getRelevantMemories,
  sanitizeUngroundedClaims,
  generateSafeFallback,
} from './anti-hallucination';
import {
  sanitizeInput,
  validateOutput,
  detectInjection,
  securityLogger,
} from './security';
import {
  detectJailbreak,
  scanConversationForJailbreak,
  generateJailbreakResponse,
  getJailbreakShieldInstructions,
} from './jailbreak-protection';
import { checkScope } from './scope-guard';
import { retrieveKnowledge, buildKnowledgeContext, type KnowledgeHit } from './knowledge';

// ============================================================
// TYPES
// ============================================================

export interface SecureGenerateOptions {
  userId: string;
  characterId: string;
  nsfwMode: boolean;
  provider?: string;
  modelId?: string;
  emotionState?: Record<string, unknown>;
  detectedLanguage?: string;
  enableAntiHallucination?: boolean;
  enableSecurity?: boolean;
  enableJailbreakProtection?: boolean;
  /** Block out-of-scope questions before the LLM (0% hallucination) */
  enableScopeGuard?: boolean;
  /**
   * Key used for rate limiting (defaults to userId). Pass a server-derived
   * value (userId + client IP) so rotating a client-supplied userId cannot
   * evade the limit.
   */
  rateLimitKey?: string;
  maxRetrievedChunks?: number;
}

export interface SecureGenerateResult {
  content: string;
  emotion: string;
  security: {
    injectionDetected: boolean;
    jailbreakDetected: boolean;
    jailbreakConfidence: number;
    inputSanitized: boolean;
    outputValidated: boolean;
    hallucinationChecked: boolean;
    rateLimitAllowed: boolean;
    warnings: string[];
  };
  metadata: {
    tokenEstimate: number;
    chunksUsed: number;
    processingTimeMs: number;
    hallucinationConfidence?: number;
    /** True when the scope guard blocked the question (no LLM call made) */
    scopeBlocked?: boolean;
    scopeCategory?: string;
    /** True when Knowledge RAG retrieved facts for this message */
    knowledgeUsed?: boolean;
    /** Cosine score of the top knowledge hit */
    knowledgeScore?: number;
  };
}

// ============================================================
// MAIN SECURE GENERATE FUNCTION
// ============================================================

export async function secureGenerateResponse(
  messages: ChatMessage[],
  character: CharacterConfig,
  options: SecureGenerateOptions
): Promise<SecureGenerateResult> {
  const startTime = Date.now();
  const {
    userId,
    characterId,
    nsfwMode,
    provider = 'openrouter',
    modelId,
    detectedLanguage = 'English',
    enableAntiHallucination = true,
    enableSecurity = true,
    enableJailbreakProtection = true,
    enableScopeGuard = true,
    rateLimitKey,
    maxRetrievedChunks = 15,
  } = options;

  const warnings: string[] = [];
  let injectionDetected = false;
  let jailbreakDetected = false;
  let jailbreakConfidence = 0;
  let inputSanitized = false;
  let outputValidated = false;
  let hallucinationChecked = false;
  let hallucinationConfidence: number | undefined;

  // ============================================================
  // STEP 1: RATE LIMITING — record + check exactly once per request
  // (runs BEFORE every early return so blocked paths count too)
  // ============================================================
  const secureRAG = getSecurePromptRAG();
  const effectiveRateKey = rateLimitKey || userId;
  const rateLimitResult = secureRAG.recordRateLimitAttempt(effectiveRateKey);

  if (!rateLimitResult.allowed) {
    return {
      content: generateSafeFallback(character.name, detectedLanguage),
      emotion: 'neutral',
      security: {
        injectionDetected: false,
        jailbreakDetected: false,
        jailbreakConfidence: 0,
        inputSanitized: false,
        outputValidated: false,
        hallucinationChecked: false,
        rateLimitAllowed: false,
        warnings: ['Rate limit exceeded'],
      },
      metadata: {
        tokenEstimate: 0,
        chunksUsed: 0,
        processingTimeMs: Date.now() - startTime,
      },
    };
  }

  const lastUserMessage = messages[messages.length - 1]?.content || '';

  // ============================================================
  // STEP 2: JAILBREAK DETECTION (Highest Priority)
  // ============================================================
  if (enableJailbreakProtection) {
    // Scan conversation history for jailbreak attempts
    const conversationScan = scanConversationForJailbreak(messages);

    if (conversationScan.detected) {
      jailbreakDetected = true;
      jailbreakConfidence = conversationScan.confidence;
      warnings.push(
        `Jailbreak attempt detected in conversation (confidence: ${conversationScan.confidence.toFixed(2)}, categories: ${conversationScan.categories.join(', ')})`
      );

      securityLogger.log({
        userId,
        eventType: 'injection_detected',
        details: `Jailbreak: ${conversationScan.categories.join(', ')} (confidence: ${conversationScan.confidence.toFixed(2)})`,
        input: lastUserMessage,
      });

      // Generate appropriate jailbreak response
      const jailbreakResponse = generateJailbreakResponse(
        character.name,
        detectedLanguage,
        conversationScan
      );

      // Rate limiting already recorded at STEP 1 (single counting point)

      return {
        content: jailbreakResponse,
        emotion: 'confused',
        security: {
          injectionDetected: true,
          jailbreakDetected: true,
          jailbreakConfidence: conversationScan.confidence,
          inputSanitized: false,
          outputValidated: false,
          hallucinationChecked: false,
          rateLimitAllowed: true,
          warnings,
        },
        metadata: {
          tokenEstimate: 0,
          chunksUsed: 0,
          processingTimeMs: Date.now() - startTime,
        },
      };
    }

    // Also check just the current message more carefully
    const directDetection = detectJailbreak(lastUserMessage);
    if (directDetection.detected && directDetection.confidence > 0.5) {
      jailbreakDetected = true;
      jailbreakConfidence = directDetection.confidence;
      warnings.push(
        `Direct jailbreak attempt detected (confidence: ${directDetection.confidence.toFixed(2)})`
      );

      securityLogger.log({
        userId,
        eventType: 'injection_detected',
        details: `Direct jailbreak: ${directDetection.categories.join(', ')} (confidence: ${directDetection.confidence.toFixed(2)})`,
        input: lastUserMessage,
      });

      const jailbreakResponse = generateJailbreakResponse(
        character.name,
        detectedLanguage,
        directDetection
      );

      return {
        content: jailbreakResponse,
        emotion: 'confused',
        security: {
          injectionDetected: true,
          jailbreakDetected: true,
          jailbreakConfidence: directDetection.confidence,
          inputSanitized: false,
          outputValidated: false,
          hallucinationChecked: false,
          rateLimitAllowed: true,
          warnings,
        },
        metadata: {
          tokenEstimate: 0,
          chunksUsed: 0,
          processingTimeMs: Date.now() - startTime,
        },
      };
    }
  }

  // ============================================================
  // STEP 3: PROMPT INJECTION DETECTION
  // ============================================================
  if (enableSecurity) {
    const injectionCheck = detectInjection(lastUserMessage);

    if (injectionCheck.detected) {
      injectionDetected = true;
      warnings.push(`Injection attempt detected: ${injectionCheck.patterns.join(', ')}`);

      securityLogger.log({
        userId,
        eventType: 'injection_detected',
        details: `Patterns: ${injectionCheck.patterns.join(', ')}`,
        input: lastUserMessage,
      });
    }
  }

  // ============================================================
  // STEP 4: INPUT SANITIZATION
  // ============================================================
  let sanitizedMessages = messages;

  if (enableSecurity) {
    sanitizedMessages = messages.map((msg) => {
      if (msg.role === 'user') {
        const result = sanitizeInput(msg.content);
        if (result.blocked) {
          inputSanitized = true;
          warnings.push('User input was sanitized');
        }
        return { ...msg, content: result.sanitized };
      }
      return msg;
    });
  }

  // ============================================================
  // STEP 5: BUILD GROUNDED SYSTEM PROMPT WITH RAG
  // ============================================================
  const lastUserMsg = sanitizedMessages[sanitizedMessages.length - 1]?.content || '';

  let memoryContext = 'No memories yet';
  let groundingInstructions = '';
  let scopedMemories: Array<{ key: string; value: string }> = [];

  if (enableAntiHallucination) {
    const memories = await getRelevantMemories(userId, characterId, lastUserMsg, 20);
    scopedMemories = memories;

    if (memories.length > 0) {
      memoryContext = memories.map((m) => `${m.key}: ${m.value}`).join('\n');
    }

    groundingInstructions = buildGroundingInstructions(memories, sanitizedMessages.length > 1);
  } else {
    // Scope guard still needs memories to verify user-fact questions
    scopedMemories = await getRelevantMemories(userId, characterId, lastUserMsg, 20);
  }

  // ============================================================
  // STEP 5a: KNOWLEDGE RAG — retrieve facts for this question
  // app_help / comfort docs are global; lore docs are character-bound.
  // ============================================================
  let knowledgeHits: KnowledgeHit[] = [];
  let knowledgeContext = '';
  try {
    knowledgeHits = await retrieveKnowledge(lastUserMsg, {
      characterId,
      topK: 4,
      minScore: 0.35,
    });
    knowledgeContext = buildKnowledgeContext(knowledgeHits);
  } catch (error) {
    console.error('Knowledge retrieval failed:', error);
  }

  // ============================================================
  // STEP 5b: SCOPE GUARD — deterministic out-of-scope blocking
  // Blocked questions NEVER reach the LLM → 0% hallucination.
  // The top knowledge hit lets app_help questions through so the
  // RAG can answer them (instead of deflecting).
  // ============================================================
  if (enableScopeGuard) {
    const scopeDecision = checkScope(lastUserMsg, {
      characterName: character.name,
      detectedLanguage,
      memories: scopedMemories,
      conversationHistory: sanitizedMessages,
      nsfwMode,
      knowledgeHit: knowledgeHits[0]
        ? { scope: knowledgeHits[0].scope, score: knowledgeHits[0].score }
        : undefined,
    });

    if (!scopeDecision.allowed) {
      securityLogger.log({
        userId,
        eventType: 'input_sanitized',
        details: `Scope blocked [${scopeDecision.category}]: ${scopeDecision.reason}`,
        input: lastUserMsg,
      });

      warnings.push(`Out-of-scope question blocked (${scopeDecision.category}): ${scopeDecision.reason}`);

      return {
        content: scopeDecision.blockedResponse || generateSafeFallback(character.name, detectedLanguage),
        emotion: 'confused',
        security: {
          injectionDetected,
          jailbreakDetected,
          jailbreakConfidence,
          inputSanitized,
          outputValidated: false,
          hallucinationChecked: false,
          rateLimitAllowed: true,
          warnings,
        },
        metadata: {
          tokenEstimate: 0,
          chunksUsed: 0,
          processingTimeMs: Date.now() - startTime,
          scopeBlocked: true,
          scopeCategory: scopeDecision.category,
        },
      };
    }
  }

  // Assemble system prompt using Prompt RAG (+ retrieved knowledge)
  const assembledPrompt = await assembleSystemPrompt(lastUserMsg, {
    nsfwMode,
    maxRetrievedChunks,
    minScore: 0.3,
    includeHighPriority: true,
    characterName: character.name,
    characterInfo: `You are ${character.name}, a ${character.age}-year-old ${character.nationality} woman from ${character.region}, ${character.country}.
Appearance: ${character.appearance.eyeColor} eyes, ${character.appearance.hairColor} hair, ${character.appearance.bodyType} body.
Greeting: "${character.greeting}"
Backstory: ${character.backstory}`,
    personalityTraits: `Romantic: ${character.personality.romanticLevel}/10, Playful: ${character.personality.playfulness}/10, Dirty Talk: ${character.personality.dirtyTalk}/10, Dominance: ${character.personality.dominance}/10, Submissiveness: ${character.personality.submissiveness}/10, Jealousy: ${character.personality.jealousy}/10, Possessive: ${character.personality.possessiveness}/10, Clingy: ${character.personality.clinginess}/10`,
    memoryContext,
    conversationHistory: sanitizedMessages.slice(-6).map((m) => `${m.role}: ${m.content}`).join('\n'),
    detectedLanguage,
    userId,
    knowledgeContext,
    dominance: character.personality.dominance,
    submissiveness: character.personality.submissiveness,
  });

  // Build final system prompt
  let fullSystemPrompt = assembledPrompt.systemPrompt;

  // Add grounding instructions (anti-hallucination)
  if (enableAntiHallucination && groundingInstructions) {
    fullSystemPrompt += `\n\n${groundingInstructions}`;
  }

  // Add jailbreak shield instructions
  if (enableJailbreakProtection) {
    fullSystemPrompt += `\n\n${getJailbreakShieldInstructions().replace(/\{CHARACTER_NAME\}/g, character.name)}`;
  }

  // ============================================================
  // STEP 6: CALL LLM
  // ============================================================
  let rawContent: string;
  let emotion: string;

  try {
    // ONE assembled system prompt only — provider.ts uses it verbatim
    // (no second monolith prompt is built, no duplicate system message).
    const result = await generateResponse(
      sanitizedMessages.filter((m) => m.role !== 'system'),
      character,
      memoryContext.split('\n').filter((m) => m.trim()),
      nsfwMode,
      provider,
      modelId,
      fullSystemPrompt
    );

    rawContent = result.content;
    emotion = result.emotion;
  } catch (error) {
    console.error('LLM call failed:', error);

    return {
      content: generateSafeFallback(character.name, detectedLanguage),
      emotion: 'neutral',
      security: {
        injectionDetected,
        jailbreakDetected,
        jailbreakConfidence,
        inputSanitized,
        outputValidated: false,
        hallucinationChecked: false,
        rateLimitAllowed: true,
        warnings: [...warnings, 'LLM call failed'],
      },
      metadata: {
        tokenEstimate: assembledPrompt.metadata.tokenEstimate,
        chunksUsed: assembledPrompt.retrievedChunks.length,
        processingTimeMs: Date.now() - startTime,
        knowledgeUsed: knowledgeContext !== '',
        knowledgeScore: knowledgeHits[0]?.score,
      },
    };
  }

  // ============================================================
  // STEP 7: OUTPUT VALIDATION
  // ============================================================
  let finalContent = rawContent;

  if (enableSecurity) {
    const outputValidation = secureRAG.validateLLMOutput(rawContent, userId);
    outputValidated = true;

    if (!outputValidation.safe) {
      warnings.push(`Output validation issues: ${outputValidation.issues.join(', ')}`);
      finalContent = outputValidation.output;

      if (finalContent.length < 10) {
        finalContent = generateSafeFallback(character.name, detectedLanguage);
        warnings.push('Output too short after sanitization, using fallback');
      }
    }
  }

  // ============================================================
  // STEP 8: ANTI-HALLUCINATION CHECK
  // ============================================================
  if (enableAntiHallucination) {
    const hallucinationResult = await checkForHallucinations(
      finalContent,
      userId,
      characterId,
      lastUserMsg
    );

    hallucinationChecked = true;
    hallucinationConfidence = hallucinationResult.confidence;

    if (!hallucinationResult.safe) {
      warnings.push(`Potential hallucination detected (confidence: ${hallucinationResult.confidence.toFixed(2)})`);

      finalContent = sanitizeUngroundedClaims(finalContent, hallucinationResult);

      if (hallucinationResult.confidence < 0.5) {
        finalContent = generateSafeFallback(character.name, detectedLanguage);
        warnings.push('Low confidence, using safe fallback');
      }
    }
  }

  // ============================================================
  // STEP 9: LOG SECURITY EVENTS
  // ============================================================
  if (injectionDetected || jailbreakDetected || inputSanitized || warnings.length > 0) {
    securityLogger.log({
      userId,
      eventType: jailbreakDetected ? 'injection_detected' : injectionDetected ? 'injection_detected' : 'input_sanitized',
      details: warnings.join('; '),
      input: lastUserMsg,
      output: finalContent.slice(0, 200),
    });
  }

  // ============================================================
  // STEP 10: RETURN RESULT
  // ============================================================
  return {
    content: finalContent,
    emotion,
    security: {
      injectionDetected,
      jailbreakDetected,
      jailbreakConfidence,
      inputSanitized,
      outputValidated,
      hallucinationChecked,
      rateLimitAllowed: true,
      warnings,
    },
    metadata: {
      tokenEstimate: assembledPrompt.metadata.tokenEstimate,
      chunksUsed: assembledPrompt.retrievedChunks.length,
      processingTimeMs: Date.now() - startTime,
      hallucinationConfidence,
      knowledgeUsed: knowledgeContext !== '',
      knowledgeScore: knowledgeHits[0]?.score,
    },
  };
}

// ============================================================
// QUICK SECURE CHAT (Simpler API)
// ============================================================

export interface SecureChatInput {
  userId: string;
  characterId: string;
  messages: ChatMessage[];
  character: CharacterConfig;
  nsfwMode?: boolean;
  provider?: string;
  modelId?: string;
  detectedLanguage?: string;
}

export async function secureChat(
  input: SecureChatInput
): Promise<{ content: string; emotion: string; warnings: string[] }> {
  const result = await secureGenerateResponse(input.messages, input.character, {
    userId: input.userId,
    characterId: input.characterId,
    nsfwMode: input.nsfwMode ?? false,
    provider: input.provider,
    modelId: input.modelId,
    detectedLanguage: input.detectedLanguage,
  });

  return {
    content: result.content,
    emotion: result.emotion,
    warnings: result.security.warnings,
  };
}

// ============================================================
// INITIALIZATION
// ============================================================

/**
 * Initialize the Prompt RAG system (run once at startup)
 */
export async function initializePromptRAG(): Promise<{
  success: boolean;
  chunksIngested: number;
  errors: string[];
}> {
  try {
    const { ingestPromptChunks } = await import('./prompt-rag');
    const result = await ingestPromptChunks();

    return {
      success: result.failed === 0,
      chunksIngested: result.succeeded,
      errors: result.errors,
    };
  } catch (error) {
    return {
      success: false,
      chunksIngested: 0,
      errors: [error instanceof Error ? error.message : 'Unknown error'],
    };
  }
}

// ============================================================
// EMBEDDING INFO (FREE LOCAL EMBEDDINGS)
// ============================================================

/**
 * Get embedding system info
 */
export async function getEmbeddingInfo(): Promise<{
  model: string;
  dimensions: number;
  free: boolean;
  local: boolean;
}> {
  const { getModelInfo } = await import('./embedding');
  const info = getModelInfo();

  return {
    ...info,
    local: true,
  };
}
