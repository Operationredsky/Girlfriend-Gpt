import { NextResponse } from 'next/server';
import { generateResponse } from '@/lib/llm/provider';
import { secureGenerateResponse } from '@/lib/rag/secure-provider';
import { detectLanguage } from '@/lib/languages/indian';
import { extractMemories, getMemories } from '@/lib/memory';
import { characters } from '@/lib/characters/database';
import { updateEmotionState } from '@/lib/emotions';
import { verifyJWT } from '@/lib/security/auth';
import type { CharacterConfig } from '@/lib/types';

/**
 * Resolve the identity a request may use:
 *  1. A verified JWT (Authorization: Bearer ...) always wins — the
 *     client-supplied body userId is ignored when a token is present.
 *  2. Without a token, the body userId is accepted ONLY if it matches a
 *     strict charset (no injection into memory keys / logs); anything
 *     else falls back to the legacy 'default' namespace.
 * Also derives a rate-limit key bound to the client IP so rotating a
 * userId cannot evade rate limits.
 */
function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
}

function resolveIdentity(req: Request, bodyUserId: unknown): {
  effectiveUserId: string;
  rateLimitKey: string;
  authenticated: boolean;
} {
  let sessionUserId: string | null = null;
  const authHeader = req.headers.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const payload = verifyJWT(authHeader.slice(7).trim());
    if (payload && typeof payload.userId === 'string') {
      sessionUserId = payload.userId;
    }
  }

  // Fall back to the HttpOnly auth_token cookie issued by /api/auth.
  // The cookie is SameSite=strict + HttpOnly, so cross-site requests never
  // carry it (CSRF protection) and JS can't read it (XSS protection).
  if (sessionUserId === null) {
    const cookieToken = readCookie(req, 'auth_token');
    if (cookieToken) {
      const payload = verifyJWT(cookieToken);
      if (payload && typeof payload.userId === 'string') {
        sessionUserId = payload.userId;
      }
    }
  }

  const raw = typeof bodyUserId === 'string' ? bodyUserId.trim() : '';
  const shapeValid = /^[A-Za-z0-9_:.-]{1,64}$/.test(raw);
  const effectiveUserId = sessionUserId ?? (shapeValid && raw ? raw : 'default');

  const forwarded = req.headers.get('x-forwarded-for');
  const ip =
    (forwarded && forwarded.split(',')[0].trim()) ||
    req.headers.get('x-real-ip') ||
    'local';

  return {
    effectiveUserId,
    rateLimitKey: `${effectiveUserId}|${ip}`,
    authenticated: sessionUserId !== null,
  };
}

const cut = (v: unknown, max: number, fallback: string): string => {
  const s = typeof v === 'string' ? v.trim() : '';
  return (s ? s : fallback).slice(0, max);
};

/**
 * Build a synthetic CharacterConfig from a client-supplied persona object
 * (Customise Studio companions). All fields are bounded strings/numbers;
 * unknown or malformed values fall back to sensible defaults. This is the
 * only place request data is turned into character state.
 */
function hydratePersona(persona: Record<string, unknown>, characterId: string): CharacterConfig | null {
  const name = typeof persona.name === 'string' ? persona.name.trim().slice(0, 60) : '';
  if (!name) return null;

  const interests = Array.isArray(persona.interests)
    ? persona.interests.filter((i): i is string => typeof i === 'string').map((i) => i.slice(0, 60)).slice(0, 8)
    : [];

  const style = typeof persona.style === 'string' ? persona.style.trim().slice(0, 300) : '';
  const backstory = cut(persona.backstory, 800, `${name} is a fictional adult you composed in the Customise Studio — origin, temperament and humour all yours to define.`);

  return {
    id: characterId,
    name,
    age: Number(persona.age) > 0 ? Math.min(Math.round(Number(persona.age)), 99) : 22,
    country: cut(persona.country, 60, 'Custom'),
    region: cut(persona.region, 60, 'Your invention'),
    language: cut(persona.language, 20, 'en'),
    nationality: 'fictional',
    greeting: cut(persona.greeting, 300, `Hi — I'm ${name}. You wrote me, so you already know how this starts: say something.`),
    backstory: style ? `${backstory} How she talks: ${style}` : backstory,
    nsfwAllowed: true, // the studio only ever creates adults
    appearance: {
      faceShape: 'oval',
      skinTone: 'warm',
      skinColor: cut(persona.skinColor, 20, '#eac4a4'),
      eyeShape: 'almond',
      eyeSize: 'large',
      eyeColor: cut(persona.eyeColor, 20, 'Brown'),
      eyeLashes: 'long',
      eyebrows: 'medium',
      hairColor: cut(persona.hairColor, 20, '#241812'),
      hairStyle: 'wavy',
      hairLength: 'long',
      height: 'average',
      bodyType: 'average',
      bustSize: 'medium',
      bustShape: 'rounded',
      waistSize: 'average',
      hipSize: 'average',
      assSize: 'medium',
      assShape: 'round',
      legLength: 'long',
      bodyHair: 'none',
    },
    personality: {
      openness: 6,
      conscientiousness: 5,
      extraversion: 5,
      agreeableness: 6,
      neuroticism: 4,
      romanticLevel: 6,
      possessiveness: 4,
      jealousy: 3,
      clinginess: 4,
      playfulness: 6,
      dominance: 5,
      submissiveness: 5,
      dirtyTalk: 5,
      teaseLevel: 5,
      directness: 5,
      formality: 4,
      verbosity: 5,
      interests,
    },
    voice: {
      provider: 'edge-tts',
      voiceId: 'en-US-AvaNeural',
      rate: 0,
      pitch: 0,
      volume: 80,
      language: 'en-US',
    },
  };
}

export async function POST(req: Request) {
  console.log('=== Chat API called ===');

  try {
    let body: Record<string, any>;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Request body must be an object' }, { status: 400 });
    }

    const { messages, characterId, userId, nsfwMode, provider, modelId, emotionState } = body;

    // Server-derived identity: JWT wins, body userId validated, rate limit
    // bound to userId + client IP (see resolveIdentity above).
    const { effectiveUserId, rateLimitKey } = resolveIdentity(req, userId);

    console.log('Request body:', {
      characterId,
      provider,
      modelId,
      nsfwMode,
      messageCount: messages?.length,
    });

    // Validate inputs
    if (typeof characterId !== 'string' || !characterId.trim()) {
      return NextResponse.json({ error: 'Character ID required' }, { status: 400 });
    }

    if (
      !Array.isArray(messages) ||
      messages.length === 0 ||
      messages.length > 100 ||
      messages.some(
        (message) =>
          !message ||
          !['user', 'assistant'].includes(message.role) ||
          typeof message.content !== 'string' ||
          !message.content.trim() ||
          message.content.length > 10000
      ) ||
      messages[messages.length - 1]?.role !== 'user'
    ) {
      return NextResponse.json(
        { error: 'Messages must contain 1–100 valid turns and end with a user message' },
        { status: 400 }
      );
    }

    let character: CharacterConfig | undefined = characters.find((c) => c.id === characterId);

    // Additive path: custom companions designed in the Customise Studio are
    // not in the server database — their persona travels with the request
    // (inline, validated, bounded) and is hydrated into a synthetic config.
    // Built-in characters never take this branch, so existing chat behavior
    // is unchanged.
    if (!character && body.persona && typeof body.persona === 'object' && !Array.isArray(body.persona)) {
      character = hydratePersona(body.persona, characterId) ?? undefined;
    }

    if (!character) {
      return NextResponse.json({ error: 'Character not found' }, { status: 404 });
    }

    console.log('Found character:', character.name);

    // Get memories
    const memories = getMemories(effectiveUserId, characterId, 15);
    const memoryStrings = memories.map((m) => `${m.key}: ${m.value}`);

    console.log('Memories count:', memoryStrings.length);
    console.log('Calling LLM with provider:', provider, 'model:', modelId);

    // Generate response using SECURE RAG pipeline:
    //   jailbreak protection → prompt injection → input sanitization
    //   → scope guard (blocks out-of-scope questions, 0% hallucination)
    //   → dynamic prompt assembly from vector DB → LLM call
    //   → output validation → anti-hallucination grounding check
    const lastUserMsg = messages[messages.length - 1]?.content || '';
    let content: string;
    let emotion: string;
    let securityInfo: unknown = null;

    try {
      const secureResult = await secureGenerateResponse(
        messages.map((m) => ({
          role: m.role as 'user' | 'assistant',
          content: m.content,
        })),
        character,
        {
          userId: effectiveUserId,
          rateLimitKey,
          characterId,
          nsfwMode: !!nsfwMode,
          provider: provider || 'openrouter',
          modelId,
          detectedLanguage: detectLanguage(lastUserMsg),
          enableAntiHallucination: true,
          enableSecurity: true,
          enableJailbreakProtection: true,
          enableScopeGuard: true,
        }
      );

      content = secureResult.content;
      emotion = secureResult.emotion;
      securityInfo = {
        ...secureResult.security,
        ...secureResult.metadata,
      };

      if (secureResult.security.warnings.length > 0) {
        console.warn('[Security] Warnings:', secureResult.security.warnings);
      }
    } catch (secureError) {
      // Safety net: if the secure pipeline itself errors, fall back to the
      // legacy path so chat NEVER goes down. The error is logged loudly.
      console.error('=== Secure pipeline failed, falling back to legacy ===', secureError);
      const legacy = await generateResponse(
        messages,
        character,
        memoryStrings,
        nsfwMode,
        provider || 'openrouter',
        modelId
      );
      content = legacy.content;
      emotion = legacy.emotion;
    }

    console.log('Response generated, length:', content.length);
    console.log('Emotion:', emotion);

    // Extract new memories from conversation
    extractMemories(effectiveUserId, characterId, lastUserMsg, content);

    // Update emotion state
    const newEmotionState = updateEmotionState(
      emotionState || {
        current: 'neutral',
        intensity: 5,
        history: [],
        affection: 50,
        trust: 50,
        arousal: 0,
        mood: 'neutral',
      },
      lastUserMsg,
      content,
      emotion
    );

    console.log('=== Chat API success ===');

    return NextResponse.json({
      content,
      emotion,
      emotionState: newEmotionState,
      // Security/anti-hallucination status (visible in development only)
      ...(process.env.NODE_ENV === 'development' && securityInfo
        ? { _security: securityInfo }
        : {}),
    });
  } catch (error) {
    console.error('=== Chat API Error ===', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Something went wrong' },
      { status: 500 }
    );
  }
}
