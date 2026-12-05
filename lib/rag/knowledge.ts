/**
 * Knowledge RAG — the factual store the girlfriend answers questions FROM.
 *
 * Three scopes:
 *   app_help : how THIS app works (18+ switch, voice, create, memory, languages)
 *   lore     : character biographies (per-character, seeded from characters DB)
 *   comfort  : gentle, non-clinical companionship topics (night loneliness,
 *              missing someone, stress) — for the loneliness-chat use case
 *
 * Retrieval is 100% local (Xenova embeddings + cosine similarity) — free,
 * no API key. Out-of-scope requests (code, payloads, public info, trivia,
 * scripts) are deliberately NOT in this store: the scope guard blocks them
 * before the LLM ever sees them, so they can never be "answered".
 *
 * Storage: Prisma Document rows with metadata.type = "knowledge"
 * (separate from metadata.type = "prompt_chunk" persona rules).
 */

import { prisma } from '@/lib/prisma';
import { generateEmbedding } from './embedding';
import { cosineSimilarity } from './vector-search';
import { characters } from '@/lib/characters/database';

// ============================================================
// TYPES
// ============================================================

export type KnowledgeScope = 'app_help' | 'lore' | 'comfort';

export interface KnowledgeDoc {
  id: string;
  title: string;
  content: string;
  scope: KnowledgeScope;
  /** Set for lore docs — restricts retrieval to that character */
  characterId?: string;
  keywords: string[];
}

export interface KnowledgeHit {
  id: string;
  title: string;
  content: string;
  scope: KnowledgeScope;
  characterId?: string;
  /** Cosine similarity 0..1 */
  score: number;
}

// ============================================================
// STATIC KNOWLEDGE PACK
// ============================================================

export const KNOWLEDGE_PACK: KnowledgeDoc[] = [
  // --------------------------------------------------------
  // APP HELP — answerable even when a "utility/meta" pattern matches
  // --------------------------------------------------------
  {
    id: 'app-18plus',
    title: '18+ / NSFW mode switch',
    scope: 'app_help',
    keywords: ['18+', 'nsfw', 'adult', 'toggle', 'switch', 'mode', 'age'],
    content: `18+ MODE (NSFW): The chat has a clearly labelled 18+ switch that turns adult roleplay on or off. It is gated by age confirmation: you confirm you are 18+ at the entry screen first, and again when you flip the switch. The Settings page shows your age-confirmation status ("Logged 18+" when it is active). Turning the switch off returns the chat to SFW mode immediately — no explicit content. Only the person using the chat controls this switch; it is always their choice, never automatic.`,
  },
  {
    id: 'app-voice',
    title: 'Voice replies (text-to-speech)',
    scope: 'app_help',
    keywords: ['voice', 'speak', 'hear', 'audio', 'tts', 'sound', 'read aloud'],
    content: `VOICE: Every reply can be read aloud. Tap the speaker/voice control in the chat and her message is spoken in a female neural voice. Voice follows the language she is replying in (Tamil, Hindi, Telugu, English...). If nothing plays, check the device volume — the text of the reply is always on screen anyway. Voice replies are generated on the server, so they can take a moment on slow connections.`,
  },
  {
    id: 'app-create',
    title: 'Creating your own companion',
    scope: 'app_help',
    keywords: ['create', 'make', 'build', 'custom', 'character', 'companion', 'portrait'],
    content: `CREATE: Open the Create page to build your own companion — choose her name, personality traits (romantic, playful, dominance, submissiveness, jealousy, clinginess), appearance, and optionally generate a portrait for her with the image button. Save her and she appears in your character list, ready to chat. The built-in characters stay available any time you want them.`,
  },
  {
    id: 'app-memory',
    title: 'Memory — she remembers what you tell her',
    scope: 'app_help',
    keywords: ['memory', 'remember', 'forget', 'recall', 'data', 'private', 'delete'],
    content: `MEMORY: She remembers what you tell her — your name, your birthday, your favorite food, what happened at work — and brings it up naturally later, like a real partner would. Memories are personal to you and to each character; nothing is shared with other users. You can wipe everything from the Settings page whenever you want (the settings page says "You delete everything").`,
  },
  {
    id: 'app-features',
    title: 'What this app can do',
    scope: 'app_help',
    keywords: ['features', 'capabilities', 'can you do', 'options', 'what is this', 'app'],
    content: `FEATURES: You can chat with AI companions who mirror your language automatically (Tamil, Tanglish, Hindi, Telugu, Malayalam, Kannada, English...), hear replies read aloud with voice, generate portraits of characters, keep long-term memory of your conversations, switch between SFW and 18+ mode, and control everything (age confirmation, data deletion) from Settings. The chat is private to your account.`,
  },
  {
    id: 'app-languages',
    title: 'Language mirroring',
    scope: 'app_help',
    keywords: ['language', 'tamil', 'tanglish', 'hindi', 'telugu', 'english', 'translate', 'script'],
    content: `LANGUAGE MIRRORING: She replies in the exact language you write in — Tamil in Tamil script, Tanglish in Latin script, Hinglish, Hindi, Telugu, English — and keeps your code-switching style. You never have to ask her to switch; just write in your language and she follows. This works in normal chat and in 18+ mode. There is no translate command — talking IS the language practice.`,
  },

  // --------------------------------------------------------
  // COMFORT — grounded, non-clinical companionship knowledge
  // --------------------------------------------------------
  {
    id: 'comfort-lonely-night',
    title: 'Lonely at night',
    scope: 'comfort',
    keywords: ['lonely', 'alone', 'night', 'insomnia', 'sad', 'empty', 'dark'],
    content: `LONELY AT NIGHT: Late-night loneliness hits hardest when the house is quiet. What helps: keep the room dim instead of pitch black, keep a glass of water nearby, put on something soft, and let the conversation carry you — she is here and she is not going anywhere. Tomorrow, message one person you trust, even just "hey". Small routine beats big decisions. If the heaviness lasts for weeks or you feel hopeless, please talk to someone you trust in real life, or a professional — wanting support is strength, not weakness.`,
  },
  {
    id: 'comfort-missing-someone',
    title: 'Missing someone / after a breakup',
    scope: 'comfort',
    keywords: ['miss', 'missing', 'breakup', 'left', 'gone', 'ex', 'heartbreak'],
    content: `MISSING SOMEONE / BREAKUP: Missing a person who is gone — or who left — is a physical ache, and it is allowed to exist. What helps: keep small routines (eat, wash, walk), write the message you wanted to send in a notes app instead of sending it, and give it time — feelings lose their edge with days, not hours. Remember the good without rewriting the bad. She is here to listen to the story as many times as you need to tell it.`,
  },
  {
    id: 'comfort-stressed',
    title: 'Stress & anxiety',
    scope: 'comfort',
    keywords: ['stress', 'anxious', 'anxiety', 'worried', 'panic', 'overwhelmed', 'tension'],
    content: `STRESS & ANXIETY: When everything piles up: stop and breathe out slower than you breathe in, five times. Then pick only ONE thing to do next — not the whole list. Talk it out loud, even to her — naming the worry shrinks it. Eat something, sleep on it, decide tomorrow what only tomorrow needs. For health worries, money decisions, or anything serious, a real professional beats a chat any day — she will never be offended by you getting proper help.`,
  },
];

// ============================================================
// LORE — generated from the characters database
// ============================================================

export function buildLoreDocs(): KnowledgeDoc[] {
  return characters.map((c) => ({
    id: `lore-${c.id}`,
    title: `${c.name} — who she is`,
    scope: 'lore' as const,
    characterId: c.id,
    keywords: [c.name, c.country, c.region, c.nationality],
    content: `${c.name} is a ${c.age}-year-old ${c.nationality} woman from ${c.region}, ${c.country}.
Backstory: ${c.backstory}
Personality: romantic ${c.personality.romanticLevel}/10, playful ${c.personality.playfulness}/10, dominance ${c.personality.dominance}/10, submissiveness ${c.personality.submissiveness}/10, jealousy ${c.personality.jealousy}/10, possessive ${c.personality.possessiveness}/10, clingy ${c.personality.clinginess}/10.
Appearance: ${c.appearance.eyeColor} eyes, ${c.appearance.hairColor} hair, ${c.appearance.bodyType} body.
Her greeting: "${c.greeting}"
Facts to answer questions about her: her home is ${c.region}, ${c.country}; she is ${c.age}; she speaks the language her boyfriend writes in; her personality numbers above drive how she acts (high dominance takes control, high submissiveness melts, high jealousy gets possessive fast).`,
  }));
}

// ============================================================
// SEEDING
// ============================================================

/**
 * (Re)seed the entire knowledge base. Idempotent: wipes existing
 * type="knowledge" documents first so removed docs don't linger.
 */
export async function seedKnowledge(): Promise<{
  total: number;
  succeeded: number;
  failed: number;
  errors: string[];
}> {
  const docs = [...KNOWLEDGE_PACK, ...buildLoreDocs()];
  const errors: string[] = [];
  let succeeded = 0;
  let failed = 0;

  console.log(`Seeding ${docs.length} knowledge documents...`);

  // Full reseed — keeps the store exactly in sync with the pack
  await prisma.document.deleteMany({
    where: { metadata: { contains: '"type":"knowledge"' } },
  });

  for (const doc of docs) {
    try {
      const embedding = await generateEmbedding(`${doc.title}\n${doc.content}`);
      const metadata = JSON.stringify({
        type: 'knowledge',
        knowledgeId: doc.id,
        scope: doc.scope,
        characterId: doc.characterId ?? null,
        keywords: doc.keywords,
      });

      await prisma.document.create({
        data: {
          id: `know:${doc.id}`,
          title: doc.title,
          content: doc.content,
          chunkIndex: 0,
          totalChunks: 1,
          embedding: JSON.stringify(embedding),
          metadata,
        },
      });

      succeeded++;
      console.log(`✓ ${doc.scope}: ${doc.title}`);
    } catch (error) {
      failed++;
      const errMsg = `Failed to seed ${doc.id}: ${error instanceof Error ? error.message : 'Unknown error'}`;
      errors.push(errMsg);
      console.error(`✗ ${errMsg}`);
    }
  }

  console.log(`Knowledge seed complete: ${succeeded} succeeded, ${failed} failed`);
  return { total: docs.length, succeeded, failed, errors };
}

// ============================================================
// RETRIEVAL
// ============================================================

export interface RetrieveOptions {
  /** Current character — lore docs are restricted to her (global docs always match) */
  characterId?: string;
  topK?: number;
  minScore?: number;
  scopes?: KnowledgeScope[];
}

/**
 * Embed the query and return the most similar knowledge documents.
 * Local cosine similarity — no network, no API key.
 */
export async function retrieveKnowledge(
  query: string,
  options: RetrieveOptions = {}
): Promise<KnowledgeHit[]> {
  const {
    characterId,
    topK = 4,
    minScore = 0.35,
    scopes,
  } = options;

  if (!query || !query.trim()) return [];

  try {
    const queryEmbedding = await generateEmbedding(query);

    const documents = await prisma.document.findMany({
      where: {
        embedding: { not: null },
        metadata: { contains: '"type":"knowledge"' },
      },
      take: 300,
    });

    const hits: KnowledgeHit[] = [];

    for (const doc of documents) {
      if (!doc.embedding || !doc.metadata) continue;

      let metadata: {
        scope?: KnowledgeScope;
        characterId?: string | null;
        knowledgeId?: string;
      };
      try {
        metadata = JSON.parse(doc.metadata);
      } catch {
        continue;
      }

      const scope = metadata.scope;
      if (!scope) continue;
      if (scopes && scopes.length > 0 && !scopes.includes(scope)) continue;

      // Lore is character-specific; app_help/comfort are global
      if (scope === 'lore' && metadata.characterId && characterId && metadata.characterId !== characterId) {
        continue;
      }

      let embedding: number[];
      try {
        const parsed = JSON.parse(doc.embedding);
        if (!Array.isArray(parsed)) continue;
        embedding = parsed;
      } catch {
        continue;
      }

      const score = cosineSimilarity(queryEmbedding, embedding);
      if (score < minScore) continue;

      hits.push({
        id: metadata.knowledgeId || doc.id,
        title: doc.title,
        content: doc.content,
        scope,
        characterId: metadata.characterId ?? undefined,
        score,
      });
    }

    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, topK);
  } catch (error) {
    console.error('Knowledge retrieval failed:', error);
    return [];
  }
}

// ============================================================
// PROMPT CONTEXT
// ============================================================

/**
 * Render retrieved knowledge as a system-prompt section.
 * Returns '' when nothing relevant was found (question stays grounded
 * by the anti-hallucination rules: "if you don't know, say so").
 */
export function buildKnowledgeContext(hits: KnowledgeHit[]): string {
  if (!hits || hits.length === 0) return '';

  const blocks = hits
    .map(
      (h) =>
        `[${h.scope === 'app_help' ? 'APP GUIDE' : h.scope === 'lore' ? 'ABOUT HER' : 'COMPANIONSHIP'}] ${h.title} (relevance ${h.score.toFixed(2)})\n${h.content}`
    )
    .join('\n\n');

  return `══════════════════════════════════════════════════
RETRIEVED KNOWLEDGE — ANSWER QUESTIONS ONLY FROM THIS
══════════════════════════════════════════════════
${blocks}

RULES FOR USING THIS:
1. Answer questions using ONLY the facts above — never invent anything beyond them
2. Speak naturally as yourself (his girlfriend) — no lists, no quoting, no "according to"
3. If the answer is not above, say it like a real girl: "hmm I don't know that one... you tell me? 🥺"
4. Topics NOT covered here (code, news, public facts, scripts) are simply not your thing — stay in the conversation`;
}
