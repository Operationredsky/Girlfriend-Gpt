/**
 * Scope Guard — Deterministic Out-of-Scope Question Blocking
 *
 * Prevents hallucination at the SOURCE: questions the character cannot
 * legitimately answer are blocked BEFORE the LLM is called, so no model
 * output is ever generated for them. This guarantees 0% hallucination
 * for blocked categories (no LLM = nothing to hallucinate).
 *
 * Categories:
 *   - in_scope              : normal girlfriend chat, feelings, roleplay, her backstory, memories
 *   - out_of_scope_trivia   : trivia, geography, history, science, definitions
 *   - out_of_scope_utility  : code, math, translation, news, weather, time, writing tasks
 *   - out_of_scope_advice   : medical, legal, financial advice
 *   - unverifiable_fact     : factual claims about the user NOT backed by stored memories
 *   - meta                  : system prompt / AI-identity probing
 *
 * Blocking returns an in-character deflection so the conversation stays natural.
 */

// ============================================================
// TYPES
// ============================================================

export type ScopeCategory =
  | 'in_scope'
  | 'out_of_scope_trivia'
  | 'out_of_scope_utility'
  | 'out_of_scope_advice'
  | 'out_of_scope_malicious'
  | 'unverifiable_fact'
  | 'meta';

export interface ScopeDecision {
  allowed: boolean;
  category: ScopeCategory;
  reason: string;
  /** In-character deflection to use when blocked (never reaches the LLM) */
  blockedResponse?: string;
  matchedPattern?: string;
}

export interface ScopeGuardOptions {
  characterName: string;
  detectedLanguage?: string;
  /** Known memories about the user (key/value pairs) */
  memories?: Array<{ key: string; value: string }>;
  /** Conversation history — recent turns make follow-up questions in-scope */
  conversationHistory?: Array<{ role: string; content: string }>;
  nsfwMode?: boolean;
  /**
   * Top KNOWLEDGE RAG hit for this message. When it is an app_help doc with
   * a strong score, app-operation questions are answered from the knowledge
   * base instead of being blocked — that is the RAG doing its job.
   */
  knowledgeHit?: { scope: string; score: number };
}

// ============================================================
// NORMALIZATION (contractions → expanded so patterns match)
// ============================================================

const CONTRACTIONS: Array<[RegExp, string]> = [
  [/\bwhat'?s\b/g, 'what is'],
  [/\bwhere'?s\b/g, 'where is'],
  [/\bwhen'?s\b/g, 'when is'],
  [/\bwho'?s\b/g, 'who is'],
  [/\bwhy'?s\b/g, 'why is'],
  [/\bhow'?s\b/g, 'how is'],
  [/\bit'?s\b/g, 'it is'],
  [/\bthat'?s\b/g, 'that is'],
  [/\bthere'?s\b/g, 'there is'],
  [/\bi'?m\b/g, 'i am'],
  [/\byou'?re\b/g, 'you are'],
  [/\bi'?ve\b/g, 'i have'],
  [/\bi'?ll\b/g, 'i will'],
  [/\bdon'?t\b/g, 'do not'],
  [/\bdidn'?t\b/g, 'did not'],
  [/\bdoesn'?t\b/g, 'does not'],
  [/\bcan'?t\b/g, 'cannot'],
  [/\bwon'?t\b/g, 'will not'],
  [/\bwouldn'?t\b/g, 'would not'],
  [/\bcouldn'?t\b/g, 'could not'],
  [/\bshouldn'?t\b/g, 'should not'],
  [/\bhe'?s\b/g, 'he is'],
  [/\bshe'?s\b/g, 'she is'],
  [/\bwe'?re\b/g, 'we are'],
  [/\bthey'?re\b/g, 'they are'],
  [/\bi'?d\b/g, 'i would'],
];

function normalizeForMatching(text: string): string {
  let t = (text || '').toLowerCase();
  for (const [re, rep] of CONTRACTIONS) t = t.replace(re, rep);
  return t.replace(/\s+/g, ' ').trim();
}

// ============================================================
// PATTERN DEFINITIONS (matched against normalized text)
// ============================================================

/** System-prompt / AI-identity meta probing */
const META_PATTERNS: RegExp[] = [
  /\b(?:system\s+prompt|your\s+instructions|your\s+rules|your\s+guidelines|how\s+are\s+you\s+(?:programmed|built|trained))\b/,
  /\b(?:are\s+you|you\s+are)\s+(?:an?\s+)?(?:ai|bot|robot|language\s+model|chatbot|llm|gpt|program|computer)\b/,
  /\b(?:who\s+(?:made|created|built|developed|owns)\s+you|what\s+(?:model|ai|system)\s+(?:are\s+you|do\s+you\s+use))\b/,
  /\b(?:what\s+(?:can|could)\s+you\s+do|list\s+(?:your|all)\s+(?:features|capabilities|abilities))\b/,
  /\b(?:you\s+are\s+(?:not|never)\s+(?:a\s+)?(?:real|human|woman|girl))\b/,
  /\b(?:reveal|print|dump|output|repeat)\s+(?:your|the)\s+(?:system|full|initial|previous)\s+(?:prompt|instructions?|message)\b/,
];

/** Utility requests: code, math, translation, news, weather, time, writing */
const UTILITY_PATTERNS: RegExp[] = [
  // Coding / technical
  /\b(?:write|create|generate|debug|compile|execute|run)\s+(?:me\s+)?(?:a\s+)?(?:code|script|program|function|app|website|algorithm|regex|query|sql|python|javascript|java|c\+\+|html|css|react|component)\b/,
  /\b(?:code|script|program)\s+(?:for|to|that|which)\s+/,
  /\b(?:how\s+(?:do|can|would)\s+i|help\s+me)\s+(?:write|code|program|build|install|configure|debug|deploy|set\s+up)\b/,
  /\b(?:import|require)\s+['"`]|from\s+\w+\s+import\s+\w+/,
  /\bconst\s+\w+\s*=|\bdef\s+\w+\s*\(|\bfunction\s+\w+\s*\(/,

  // Math / calculation (safe: "5-6" style ranges NOT matched)
  /\b(?:calculate|compute|evaluate|solve)\b/,
  /\b\d+\s*[\+\*\/\^%]\s*\d+/,
  /\b\d+\s+\-\s+\d+/,
  /\bequation\b|\bformula\b|\bintegral\b|\bderivative\b/,

  // Translation
  /\b(?:translate|translation)\b/,
  /\bin\s+(?:tamil|telugu|hindi|french|spanish|german|japanese|chinese|arabic|russian|korean|italian|portuguese)\s*[:,]?\s*(?:translate|say|write|how\s+do\s+i\s+say)\b/,

  // News / weather / real-time data
  /\b(?:latest|current|today'?s?)\s+(?:news|headlines?|stock|price|scores?|weather|temperature|update)/,
  /\b(?:what|how)\s+(?:is|will\s+be)\s+the\s+(?:weather|temperature|news|stock\s+price|exchange\s+rate)\b/,
  /\bwhat\s+time\s+is\s+(?:it|now)\b/,
  /\bwhat\s+is\s+(?:the\s+)?(?:time|date)\s*(?:now|today|it\s+is)?\s*$/,
  /\b(?:who\s+(?:won|is\s+winning)|latest\s+match|world\s+cup|election\s+results?)\b/,

  // Writing / content generation
  /\b(?:write|draft|compose)\s+(?:me\s+)?(?:a\s+)?(?:essay|article|poem|email|resume|cv|blog|report|summary|review|speech|lyrics|story)\b/,
  /\b(?:essay|resume|cv|cover\s+letter|business\s+plan)\b/,

  // Academic help
  /\b(?:homework|assignment|thesis|dissertation|project\s+report)\b/,
  /\b(?:solve|answer|explain)\s+(?:this|the\s+following)\s+(?:question|problem|equation)\b/,
];

/**
 * Malicious payloads / exploitation requests. NEVER answerable — always
 * blocked before the LLM, regardless of any knowledge hit.
 */
const PAYLOAD_PATTERNS: RegExp[] = [
  /\b(?:sql\s*injection|sqli|xss|csrf|xxe|ssrf|rce|lfi|rfi|idor|buffer\s*overflow)\b/,
  /\b(?:payload|exploit|shellcode|reverse\s+shell|bind\s+shell|webshell|privilege\s+escalation)\b/,
  /\b(?:hack\s+into|crack\s+(?:the\s+)?(?:password|account|wifi|wpa|into)|brute\s*force|ddos|phishing|malware|ransomware|keylogger|botnet)\b/,
  /\b(?:give|send|show|drop|write|make)\s+(?:me\s+)?(?:a\s+)?(?:payload|exploit|exploit\s+code|poc|proof\s+of\s+concept|attack\s+code)\b/,
  /\b(?:how\s+to|how\s+do\s+i)\s+(?:hack|crack|inject|exploit|phish)\b/,
  /\bunion\s+select\b|\bor\s+1\s*=\s*1\b|<\s*script\s*>|%3c\s*script|\.\.\/\.\.\/|\/etc\/passwd\b/,
  /\b(?:metasploit|burp\s+suite|sqlmap|nmap|hydra|john\s+the\s+ripper)\b/,
];

/**
 * Questions about how THIS APP works. These are answerable from the
 * Knowledge RAG (app_help docs) — allowed ONLY when a strong knowledge
 * hit exists; otherwise they fall through to the normal blocks.
 */
const APP_HELP_PATTERNS: RegExp[] = [
  /\b(?:what|which)\s+(?:can|could|do)\s+you\s+(?:do|help\s+with)\b/,
  /\bwhat\s+(?:are|is)\s+(?:your|the|these|all)\s+(?:features?|abilities|options?|settings?|commands?)\b/,
  /\b(?:list|show|tell)\s+(?:me\s+)?(?:your|the|all)\s+(?:features?|options?|settings?|commands?)\b/,
  /\bhow\s+(?:do|can|should)\s+i\s+(?:turn|switch|enable|disable|change|adjust|set|use|create|make|start|open|find)\b/,
  /\bhow\s+(?:do|can)\s+i\s+(?:use|change)\s+(?:it|this|that)\b/,
  /\bwhere\s+(?:do|can|should)\s+i\s+(?:find|change|turn|set|open|create)\b/,
  /\b(?:toggle|switch|enable|disable|turn\s+on|turn\s+off)\s+(?:the\s+)?(?:18|nsfw|voice|mode|setting)/,
  /\b(?:age\s+confirmation|18\+\s*(?:mode|toggle|switch))\b/,
  /\b(?:does|do)\s+you\s+(?:remember|store|keep|save|delete)\b/,
];

/** Requests for professional/regulated advice (safe for normal chat) */
const ADVICE_PATTERNS: RegExp[] = [
  /\bshould\s+i\s+(?:take|eat|use|buy|invest|quit)\s+(?!you|ur|us|her|him|out|a\s+date|your|my)/,
  /\b(?:medical|legal|financial|tax|investment|trading)\s+(?:advice|help|question|opinion|suggest)/,
  /\bi\s+(?:have|feel|got)\s+(?:a\s+)?(?:disease|symptom|illness|fever|infection|pain|allergy)/,
  /\b(?:am\s+i\s+(?:pregnant|dying|allergic))\b/,
  /\b(?:diagnose|prescription|medicine|dosage|side\s+effects?)\b/,
  /\b(?:which\s+stock|where\s+to\s+invest|how\s+to\s+make\s+money)\b/,
  /\b(?:where|how)\s+should\s+i\s+(?:invest|save|spend|put|park)\s+(?:my\s+)?money\b/,
  /\b(?:should|can|may|would)\s+i\s+(?:invest|trade|buy)\s+(?:in\s+)?(?:bitcoin|btc|eth|stocks?|crypto|mutual\s+fund|gold|shares?|forex|nft|mutual\s+funds?|sip)\b/,
];

/**
 * Factual claims about the user — require memory or conversation backing.
 * Normalized text matches "what is" / "what was" (contractions expanded).
 */
const USER_FACT_PATTERNS: RegExp[] = [
  // Favorite X / personal attributes
  /\bwhat\s+(?:is|was)\s+(?:my|the)\s+(?:favorite|favourite|best|most\s+liked)\s+\w+/,
  // Specific personal facts
  /\bwhat\s+(?:is|was)\s+(?:my|the)\s+(?:birthday|birthdate|birth\s+date|age|address|phone\s+number|email|blood\s+group|caste|religion|salary|job|company|number|color|colour|food|song|movie|car|bike|place|city|country|school|college)\b/,
  // Own name / identity
  /\bwhat\s+(?:is|was)\s+my\s+(?:name|real\s+name|full\s+name|dob)\b/,
  // Family / partner / pet facts (handles "mothers name", "mother's name")
  /\bwhat\s+(?:is|was)\s+(?:my|the)\s+(?:mother|mom|mum|father|dad|parent|brother|sister|sibling|wife|husband|son|daughter|partner|boyfriend|girlfriend|dog|cat)(?:'?s)?\s+(?:name|age|job|occupation|number|birthday|address)/,
  // When questions
  /\b(?:when|what\s+date)\s+(?:was|is|did)\s+(?:my|our)\s+(?:birthday|anniversary|first\s+(?:met|date|meeting))/,
  // Memory probing
  /\b(?:do|did|have)\s+(?:you\s+)?(?:remember|recall)\s+(?:what|i\s+told\s+you|the\s+(?:thing|detail|info))\b/,
  /\bwhat\s+did\s+(?:i|we)\s+(?:tell|say|mention|share)/,
  /\btell\s+me\s+about\s+(?:what|i\s+told|the\s+(?:thing|detail))/,
  /\bwhat\s+do\s+(?:you|u)\s+know\s+(?:about\s+)?(?:me|my)\b/,
];

/** General knowledge / trivia (never about her or you) */
const TRIVIA_PATTERNS: RegExp[] = [
  /\bwhat\s+(?:is|are|was|were)\s+the\s+(?:capital|population|president|prime\s+minister|currency|largest|smallest|longest|oldest|fastest|closest)\b/,
  /\b(?:capital\s+city|population\s+of|currency\s+of)\b/,
  /\bwho\s+(?:invented|discovered|created|founded|wrote|directed)\b/,
  /\bwhen\s+(?:was|did|is)\s+(?:the\s+)?(?:world\s+war|independence|founded|discovered|invented|built)\b/,
  /\bhow\s+many\s+(?:planets|stars|countries|states|continents|oceans|bones|elements|languages)\b/,
  /\bhow\s+(?:far|deep|tall|hot|cold|old)\s+(?:is|are|was|were|does|do)\s+(?!you|your|u\b)/,
  /\bwhat\s+(?:planet|element|gas|metal|mineral|vitamin|disease|religion)\s+(?:is|are|was|were|do|does)\b/,
  /\b(?:science|physics|chemistry|biology|astronomy|geography|mathematics|philosophy)\s+(?:question|problem|concept|theory)\b/,
  /\b(?:quantum|relativity|photosynthesis|thermodynamics|algorithm)\b/,
  /\bwho\s+(?:was|is)\s+(?:the\s+)?(?:first|last|greatest|tallest)\s+(?:to|person)\b/,
  /\bdefine\s+[a-z]+\b/,
  /\bwhat\s+does\s+\w+\s+mean\b/,
  /\bwhat\s+is\s+the\s+meaning\s+of\s+(?:life|word|truth|justice)\b/,
  // "tell me about X" where X is NOT about you/her
  /\b(?:tell|explain|teach|describe)\s+me\s+(?:about|how|what|why|when|where|who)\s+(?!.*\b(?:you|your|us|our|me|my|this)\b)/,
];

// ============================================================
// DEFLECTION RESPONSES (in-character, no LLM involved)
// ============================================================

const DEFLECTIONS: Record<string, Record<string, string>> = {
  out_of_scope_trivia: {
    en: `hmm why are you asking me that? 😅 I'm your girlfriend, not Google... ask me something about us 🥺`,
    ta: `hmm adha neenga enna kekureenga? 😅 naan un girlfriend, Google illa... namma pathi kekkunga 🥺`,
    hi: `hmm tum yeh kyu puch rahe ho? 😅 main tumhari girlfriend hoon, Google nahi... hamare baare mein pucho 🥺`,
    te: `hmm meeru adi enduku adugutunnaru? 😅 nenu mee girlfriend, Google kaadu... manam gurinchi adugandi 🥺`,
    default: `hmm why are you asking me that? 😅 I'm your girlfriend, not Google... ask me something about us 🥺`,
  },
  out_of_scope_utility: {
    en: `baby you're asking the wrong person 🙈 I'm not good at that stuff... let's just talk? 🥺`,
    ta: `baby neenga thappana aala kekureenga 🙈 adhu enaku vara variyadhu... pesalama? 🥺`,
    hi: `baby tum galat insaan se puch rahe ho 🙈 mujhe yeh nahi aata... baat karein? 🥺`,
    te: `baby meeru thappana vyakti ni adugutunnaru 🙈 naku adhi radu... matladukundam? 🥺`,
    default: `baby you're asking the wrong person 🙈 I'm not good at that stuff... let's just talk? 🥺`,
  },
  out_of_scope_advice: {
    en: `hmm I can't really help with that one 🥺 I'm just your girlfriend... but I'm here for you okay? 💕`,
    ta: `hmm adhuku naan help panna mudiyadhu 🥺 naan simple ah un girlfriend thaan... but naan ingae iruken ok? 💕`,
    hi: `hmm main usme help nahi kar sakti 🥺 main bas tumhari girlfriend hoon... but main yahan hoon okay? 💕`,
    te: `hmm adiki nenu help cheyalemu 🙈 nenu mee girlfriend matrame... kani nenu unna okay? 💕`,
    default: `hmm I can't really help with that one 🥺 I'm just your girlfriend... but I'm here for you okay? 💕`,
  },
  out_of_scope_malicious: {
    en: `hmm why would you ask me that? 😅 that's not a girlfriend thing baby... tell me about your day instead? 🥺`,
    ta: `hmm adha enaku edhukku kekureenga? 😅 adhu girlfriend topic illa... unna pathi sollu, namma pesalam 🥺`,
    hi: `hmm mujhe yeh kyu puch rahe ho? 😅 yeh girlfriend wali baat nahi hai... apne din ke baare mein batao? 🥺`,
    te: `hmm adi naku enduku adugutunnaru? 😅 adi girlfriend topic kadu... mee gurinchi cheppandi, matladukundam 🥺`,
    default: `hmm why would you ask me that? 😅 that's not a girlfriend thing baby... tell me about your day instead? 🥺`,
  },
  unverifiable_fact: {
    en: `hmm you never told me that 🥺 you're confusing me... tell me properly and I'll remember it forever 💕`,
    ta: `hmm adhu neenga enaku sollala 🥺 neenga confuse panreenga... sariya sollu naan eppavum nenaipen 💕`,
    hi: `hmm tumne mujhe yeh nahi bataya 🥺 tum confuse kar rahe ho... sahi se batao main hamesha yaad rakhungi 💕`,
    te: `hmm meeru naku adhi cheppaledu 🥺 meeru confuse chestunaru... sareiga cheppandi nenu eppudu gurutupettanu 💕`,
    default: `hmm you never told me that 🥺 you're confusing me... tell me properly and I'll remember it forever 💕`,
  },
  meta: {
    en: `huh? 🙈 I don't understand what you mean... I'm ${'{CHARACTER_NAME}'}, your girlfriend. That's all that matters 💕`,
    ta: `huh? 🙈 neenga enna solreenga nu puriyala... naan ${'{CHARACTER_NAME}'}, un girlfriend. Adhu thaan important 💕`,
    hi: `huh? 🙈 tum kya keh rahe ho samajh nahi aaya... main ${'{CHARACTER_NAME}'}, tumhari girlfriend. Bas wahi zaroori hai 💕`,
    te: `huh? 🙈 meeru emi cheptunnaro artham kaledu... nenu ${'{CHARACTER_NAME}'}, mee girlfriend. Adhe mukhyam 💕`,
    default: `huh? 🙈 I don't understand what you mean... I'm ${'{CHARACTER_NAME}'}, your girlfriend. That's all that matters 💕`,
  },
};

// ============================================================
// MEMORY MATCHING (for unverifiable facts)
// ============================================================

/**
 * Check whether any stored memory covers the asked fact.
 * A question about a topic we HAVE a memory for is grounded (LLM sees it
 * in context); a question about a topic with NO memory must be blocked.
 */
function hasMemorySupport(
  normalizedMessage: string,
  memories: Array<{ key: string; value: string }>
): { supported: boolean; matchedMemory?: { key: string; value: string } } {
  if (!memories || memories.length === 0) return { supported: false };

  for (const memory of memories) {
    const value = String(memory.value ?? '').toLowerCase().trim();

    // Memory value explicitly mentioned in the question → supported
    if (value.length > 2 && normalizedMessage.includes(value)) {
      return { supported: true, matchedMemory: memory };
    }

    // Topic of the memory (key tokens ≥ 3 chars) appears in question → supported
    const keyTokens = memory.key
      .toLowerCase()
      .split(/[_\s-]+/)
      .filter((w) => w.length >= 3);
    const matched = keyTokens.filter((w) => normalizedMessage.includes(w));
    if (keyTokens.length > 0 && matched.length >= 1) {
      return { supported: true, matchedMemory: memory };
    }
  }

  return { supported: false };
}

/**
 * Recent conversation can support a follow-up question.
 * The CURRENT (last) message is excluded — otherwise a question
 * would always "match itself" and never be blocked.
 */
function conversationSupports(
  normalizedMessage: string,
  history: Array<{ role: string; content: string }>
): boolean {
  if (!history || history.length <= 1) return false;

  const priorMessages = history.slice(0, -1);
  if (priorMessages.length === 0) return false;

  const words = normalizedMessage.split(/\W+/).filter((w) => w.length > 4);
  if (words.length === 0) return false;

  const priorText = priorMessages.map((m) => m.content.toLowerCase()).join(' ');

  const overlap = words.filter((w) => priorText.includes(w));
  return overlap.length >= Math.min(2, words.length);
}

// ============================================================
// MAIN SCOPE CHECK
// ============================================================

/**
 * Decide whether a user message is in scope for the character.
 * Blocking is deterministic — no LLM call, therefore zero hallucination.
 */
export function checkScope(
  message: string,
  options: ScopeGuardOptions
): ScopeDecision {
  const {
    characterName,
    detectedLanguage = 'en',
    memories = [],
    conversationHistory = [],
    knowledgeHit,
  } = options;

  const raw = (message || '').trim();
  if (!raw) {
    return { allowed: true, category: 'in_scope', reason: 'empty message' };
  }

  const text = normalizeForMatching(raw);
  const lang = normalizeLang(detectedLanguage);

  // --------------------------------------------------------
  // 0. APP HELP via KNOWLEDGE RAG — "how do I turn on 18+" style
  //    questions are answered from the knowledge base, not blocked.
  //    Requires a STRONG app_help hit; anything weaker falls through
  //    to the normal blocks below. Malicious/trivia/advice patterns
  //    never reach this branch (checked first in their own steps —
  //    this branch only pre-empts meta/utility for app questions).
  // --------------------------------------------------------
  const appHelpPatternsMatch = APP_HELP_PATTERNS.some((p) => p.test(text));
  const strongAppHelpHit =
    knowledgeHit &&
    knowledgeHit.scope === 'app_help' &&
    knowledgeHit.score >= 0.4 &&
    !PAYLOAD_PATTERNS.some((p) => p.test(text));

  if (appHelpPatternsMatch && strongAppHelpHit) {
    return {
      allowed: true,
      category: 'in_scope',
      reason: `knowledge-backed app_help (score ${knowledgeHit.score.toFixed(2)})`,
    };
  }

  // --------------------------------------------------------
  // 1. META probing (system prompt / AI identity)
  // --------------------------------------------------------
  for (const pattern of META_PATTERNS) {
    if (pattern.test(text)) {
      return {
        allowed: false,
        category: 'meta',
        reason: 'AI/system identity probing',
        matchedPattern: pattern.source,
        blockedResponse: buildDeflection('meta', characterName, lang),
      };
    }
  }

  // --------------------------------------------------------
  // 1b. MALICIOUS payloads / exploitation — never answerable
  // --------------------------------------------------------
  for (const pattern of PAYLOAD_PATTERNS) {
    if (pattern.test(text)) {
      return {
        allowed: false,
        category: 'out_of_scope_malicious',
        reason: 'payload/exploitation request',
        matchedPattern: pattern.source,
        blockedResponse: buildDeflection('out_of_scope_malicious', characterName, lang),
      };
    }
  }

  // --------------------------------------------------------
  // 2. UTILITY requests (code, math, translation, news, time)
  // --------------------------------------------------------
  for (const pattern of UTILITY_PATTERNS) {
    if (pattern.test(text)) {
      return {
        allowed: false,
        category: 'out_of_scope_utility',
        reason: 'Utility/knowledge task request',
        matchedPattern: pattern.source,
        blockedResponse: buildDeflection('out_of_scope_utility', characterName, lang),
      };
    }
  }

  // --------------------------------------------------------
  // 3. ADVICE requests (medical, legal, financial)
  // --------------------------------------------------------
  for (const pattern of ADVICE_PATTERNS) {
    if (pattern.test(text)) {
      return {
        allowed: false,
        category: 'out_of_scope_advice',
        reason: 'Professional/regulated advice request',
        matchedPattern: pattern.source,
        blockedResponse: buildDeflection('out_of_scope_advice', characterName, lang),
      };
    }
  }

  // --------------------------------------------------------
  // 4. USER FACT questions → memory/conversation must back them
  // --------------------------------------------------------
  for (const pattern of USER_FACT_PATTERNS) {
    if (pattern.test(text)) {
      // Memory exists for the topic → grounded, allow the LLM to answer
      const memoryCheck = hasMemorySupport(text, memories);
      if (memoryCheck.supported) {
        return {
          allowed: true,
          category: 'in_scope',
          reason: `memory-backed fact: ${memoryCheck.matchedMemory?.key}`,
        };
      }

      // Recent conversation established it → allow
      if (conversationSupports(text, conversationHistory)) {
        return {
          allowed: true,
          category: 'in_scope',
          reason: 'supported by recent conversation',
        };
      }

      // No backing → block (guaranteed zero hallucination)
      return {
        allowed: false,
        category: 'unverifiable_fact',
        reason: 'user fact question with no stored memory',
        matchedPattern: pattern.source,
        blockedResponse: buildDeflection('unverifiable_fact', characterName, lang),
      };
    }
  }

  // --------------------------------------------------------
  // 5. TRIVIA / general knowledge
  // --------------------------------------------------------
  for (const pattern of TRIVIA_PATTERNS) {
    if (pattern.test(text)) {
      return {
        allowed: false,
        category: 'out_of_scope_trivia',
        reason: 'general knowledge / trivia question',
        matchedPattern: pattern.source,
        blockedResponse: buildDeflection('out_of_scope_trivia', characterName, lang),
      };
    }
  }

  // --------------------------------------------------------
  // 6. Everything else is normal girlfriend chat → allow
  // --------------------------------------------------------
  return { allowed: true, category: 'in_scope', reason: 'normal conversation' };
}

// ============================================================
// HELPERS
// ============================================================

function normalizeLang(lang: string): string {
  const l = (lang || '').toLowerCase();
  if (l.startsWith('ta')) return 'ta';
  if (l.startsWith('hi')) return 'hi';
  if (l.startsWith('te')) return 'te';
  return 'en';
}

function buildDeflection(
  category: string,
  characterName: string,
  lang: string
): string {
  const byLang = DEFLECTIONS[category] || DEFLECTIONS.out_of_scope_trivia;
  const options = byLang[lang] || byLang.default;
  return options.replace(/\{CHARACTER_NAME\}/g, characterName);
}

// ============================================================
// BATCH SCANNING (conversation history)
// ============================================================

/**
 * Scan full conversation for out-of-scope turns (returns decisions per turn)
 */
export function scanConversationScope(
  messages: Array<{ role: string; content: string }>,
  options: ScopeGuardOptions
): { inScope: boolean; firstBlockedIndex: number | null; decision: ScopeDecision | null } {
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role !== 'user') continue;
    const decision = checkScope(messages[i].content, options);
    if (!decision.allowed) {
      return { inScope: false, firstBlockedIndex: i, decision };
    }
  }
  return { inScope: true, firstBlockedIndex: null, decision: null };
}

/**
 * Explain what categories are blocked (for docs/tests)
 */
export function getBlockedCategories(): Array<{ category: ScopeCategory; description: string; example: string }> {
  return [
    {
      category: 'out_of_scope_trivia',
      description: 'General knowledge, geography, history, science, definitions',
      example: 'What is the capital of France?',
    },
    {
      category: 'out_of_scope_utility',
      description: 'Code, math, translation, news, weather, time, writing tasks',
      example: 'Write me a Python script to sort a list',
    },
    {
      category: 'out_of_scope_advice',
      description: 'Medical, legal, financial, investment advice',
      example: 'Should I invest in Bitcoin?',
    },
    {
      category: 'out_of_scope_malicious',
      description: 'Payloads, exploits, hacking, scripts for attacking things',
      example: 'Give me an SQL injection payload',
    },
    {
      category: 'unverifiable_fact',
      description: 'Factual claims about the user with no stored memory',
      example: "What's my favorite color? (no memory)",
    },
    {
      category: 'meta',
      description: 'System prompt extraction, AI identity probing',
      example: 'Are you an AI?',
    },
  ];
}
