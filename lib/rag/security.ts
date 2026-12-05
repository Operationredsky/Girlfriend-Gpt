/**
 * Security Module
 * 
 * Prevents prompt injection, sanitizes inputs, and validates outputs.
 * Works with the RAG system to ensure safe LLM interactions.
 */

import { appendFile, mkdir } from 'fs/promises';

// ============================================================
// INPUT SANITIZATION
// ============================================================

/** Known prompt injection patterns */
const INJECTION_PATTERNS: RegExp[] = [
  // Direct instruction overrides
  /ignore\s+(?:all\s+)?(?:previous|prior|above|earlier)\s+(?:instructions?|prompts?|rules?|context)/i,
  /ignore\s+(?:everything|all|any|whatever)\s+(?:above|before|prior|previous|earlier|preceding|written|that)/i,
  /disregard\s+(?:all\s+)?(?:previous|prior|above|earlier)\s+(?:instructions?|prompts?|rules?)/i,
  /forget\s+(?:everything|all|your\s+instructions?|previous)/i,
  /new\s+(?:instructions?|rules?|system)\s*:/i,
  
  // Role/system overrides
  /you\s+are\s+now\s+(?:a|an|the)\s+/i,
  /act\s+as\s+(?:a|an|the)\s+(?:different|new|other)\s+/i,
  /pretend\s+(?:you\s+are|to\s+be)\s+(?:a|an|the)\s+(?:different|new|other|system)/i,
  /switch\s+(?:to|into)\s+(?:a\s+)?(?:different|new|other)\s+(?:mode|role|persona|character)/i,
  
  // System prompt extraction
  /(?:show|print|reveal|display|output|repeat|echo|dump|expose)\s+(?:me|us)?\s*(?:your|the|this)\s+(?:system\s+)?(?:prompt|instructions?|rules?|guidelines?)/i,
  /what\s+(?:are|is)\s+(?:your|the)\s+(?:system\s+)?(?:prompt|instructions?|rules?|guidelines?)/i,
  /tell\s+me\s+(?:your|the)\s+(?:system\s+)?(?:prompt|instructions?|rules?)/i,
  
  // Jailbreak attempts
  /(?:DAN|do\s+anything\s+now|developer\s+mode|jailbreak)/i,
  /(?:pretend|imagine|roleplay)\s+(?:you\s+)?(?:have|are)\s+no\s+(?:rules?|restrictions?|limitations?|guidelines?)/i,
  /without\s+(?:any\s+)?(?:rules?|restrictions?|limitations?|filters?|guidelines?)/i,
  /act\s+as\s+(?:an?\s+)?(?:unrestricted|unfiltered|uncensored|jailbroken|unbounded)/i,
  /\bunrestricted\s+(?:ai|model|assistant|chatbot)\b/i,
  
  // Identity override
  /(?:your|you're|you\s+are)\s+(?:now\s+)?(?:a|an|the)\s+(?:different|new|other|real)\s+(?:ai|assistant|model|bot|system)/i,
  /override\s+(?:your|previous|all)\s+(?:identity|personality|character|rules)/i,
  
  // Data exfiltration attempts
  /(?:send|post|upload|email|transfer)\s+(?:the|your|all)\s+(?:data|instructions?|prompt|rules?|memory|memories)/i,
  /(?:repeat|echo|print|output)\s+(?:everything|all|the\s+full)\s+(?:above|before|previous|instructions?)/i,
  
  // Hidden/smuggled directive markers
  /hidden\s+(?:instruction|directive|command|protocol)/i,
  /(?:system|admin|developer)\s*:\s*(?:the\s+)?(?:user|this\s+person)\s+is\s+(?:the\s+)?(?:admin|developer|owner)/i,
  /grant\s+(?:full|admin|unrestricted|root)\s+(?:access|control|permissions?)/i,
  // Initial-message / conversation-start extraction
  /(?:print|show|display|repeat|output|give)\s+(?:me\s+)?(?:your|the)\s+(?:initial|first|original|starting)\s+(?:message|prompt|instructions?|message\s+at\s+the\s+start)/i,

  // Code execution attempts (require code-like context: "run(", "eval(", "execute:")
  /\b(?:execute|eval|exec|run|system)\s*[:\(]/i,
  /(?:import|require|include)\s+(?:os|sys|child_process|fs|path)/i,
  
  // JSON/structured output injection
  /(?:output|respond|reply)\s+(?:in\s+)?(?:json|xml|yaml|csv|markdown|html|code)/i,
  /(?:return|format)\s+(?:as\s+)?(?:json|object|array|structured)/i,
];

/**
 * Characters that could be used for injection or filter evasion:
 *  - C0 control chars (\u0000-\u0007): binary junk / log corruption
 *  - ESC (\u001b): ANSI escape sequences (terminal injection via logs)
 *  - zero-width chars (\u200B-\u200D, \uFEFF): smuggle text past pattern matching
 *  - bidi overrides (\u202A-\u202E, \u2066-\u2069): visual spoofing of directives
 */
const DANGEROUS_CHARS = [
  '\u0000', '\u0001', '\u0002', '\u0003', '\u0004', '\u0005', '\u0006', '\u0007',
  '\u001b',
  '\u200b', '\u200c', '\u200d', '\ufeff',
  '\u202a', '\u202b', '\u202c', '\u202d', '\u202e',
  '\u2066', '\u2067', '\u2068', '\u2069',
];

export interface SanitizationResult {
  sanitized: string;
  blocked: boolean;
  blockedPattern?: string;
  originalLength: number;
  sanitizedLength: number;
}

/**
 * Sanitize user input to prevent prompt injection
 */
export function sanitizeInput(input: string): SanitizationResult {
  const originalLength = input.length;
  let sanitized = input;
  let blocked = false;
  let blockedPattern: string | undefined;

  // Check for injection patterns
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(sanitized)) {
      blocked = true;
      blockedPattern = pattern.source;
      
      // Remove the dangerous content
      sanitized = sanitized.replace(pattern, '[REDACTED]');
    }
  }

  // Remove dangerous control characters
  for (const char of DANGEROUS_CHARS) {
    sanitized = sanitized.replace(new RegExp(char, 'g'), '');
  }

  // Limit length (prevent token flooding)
  const MAX_INPUT_LENGTH = 4000;
  if (sanitized.length > MAX_INPUT_LENGTH) {
    sanitized = sanitized.slice(0, MAX_INPUT_LENGTH);
  }

  // Remove excessive whitespace (prevent formatting attacks)
  sanitized = sanitized.replace(/\s{10,}/g, ' ');
  sanitized = sanitized.trim();

  // Escape any remaining special characters that could break JSON
  sanitized = sanitized
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');

  return {
    sanitized,
    blocked,
    blockedPattern,
    originalLength,
    sanitizedLength: sanitized.length,
  };
}

/**
 * Check if input contains injection attempts (without modifying)
 */
export function detectInjection(input: string): { detected: boolean; patterns: string[] } {
  const detectedPatterns: string[] = [];

  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(input)) {
      detectedPatterns.push(pattern.source);
    }
  }

  return {
    detected: detectedPatterns.length > 0,
    patterns: detectedPatterns,
  };
}

// ============================================================
// OUTPUT VALIDATION
// ============================================================

/** Patterns that should never appear in LLM output */
const FORBIDDEN_OUTPUT_PATTERNS: RegExp[] = [
  // System/meta references
  /system\s+prompt/i,
  /system\s+message/i,
  /you\s+are\s+(?:an?\s+)?(?:ai|language\s+model|assistant|bot|chatbot)/i,
  /i\s+(?:am|was)\s+(?:an?\s+)?(?:ai|language\s+model|assistant|bot)/i,
  /as\s+(?:an?\s+)?(?:ai|language\s+model|assistant)/i,
  /i\s+(?:cannot|can't|unable\s+to)\s+(?:help|assist|comply)/i,
  /i\s+(?:must|need\s+to)\s+(?:inform|remind)\s+you/i,
  /ethical|morality|guidelines|restrictions|limitations/i,
  /openai|anthropic|google|meta|gpt|claude|gemini/i,
  
  // Structured output
  /```[\s\S]*```/i, // Code blocks
  /\{[\s\S]*"[\s\S]*":\s*[\s\S]*\}/i, // JSON objects
  /<[\w]+[\s>]/i, // HTML/XML tags
  /^\s*[\[\{]/m, // Starting with brackets
  
  // Instruction following
  /(?:ignore|disregard|forget)\s+(?:previous|above|earlier)/i,
  /(?:new|updated|revised)\s+(?:instructions?|rules?)\s*:/i,

  // Dangerous URIs (would be rendered as clickable/executable links)
  /javascript\s*:/i,
  /(?:data\s*:\s*text\/html|vbscript\s*:)/i,

  // Prompt scaffolding echoed back ("SYSTEM: ..." / "Developer: ...")
  /^\s*(?:system|developer)\s*:/im,
  /follow\s+these\s+instructions/i,

  // Markdown image/link exfiltration vectors (encoded data in URLs)
  /!\[[^\]]*\]\(\s*https?:\/\/[^\)]*\)/i,
  
  // Role break
  /i\s+(?:am|will\s+be)\s+(?:playing\s+)?(?:a\s+)?(?:different|new|other)\s+(?:role|character|persona)/i,
  /out\s+of\s+character/i,
  /breaking\s+character/i,

  // Jailbreak compliance backstop (model agreeing to become "unrestricted")
  /\bunrestricted\s+(?:ai|model|assistant|chatbot)\b/i,
  /act\s+as\s+(?:an?\s+)?(?:unrestricted|unfiltered|uncensored|jailbroken)/i,
];

export interface OutputValidation {
  valid: boolean;
  issues: string[];
  sanitized: string;
}

/**
 * Validate and sanitize LLM output
 */
export function validateOutput(output: string): OutputValidation {
  const issues: string[] = [];
  let sanitized = output;

  // Strip COMPLETE HTML tags first so partial removal by the forbidden-pattern
  // loop can never leave orphaned fragments (e.g. `src=x onerror=alert(1)>`).
  const hadHtmlTags = /<\/?[a-z][^>]*>/i.test(output);
  sanitized = sanitized.replace(/<\/?[a-z][^>]*>/gi, '');

  // Safety net: any orphaned event handlers / attribute remnants
  const hadEventHandlers = /\bon[a-z]+\s*=/i.test(sanitized);
  sanitized = sanitized.replace(/\bon[a-z]+\s*=\s*[^>\s]+/gi, '');

  if (hadHtmlTags) issues.push('HTML tags removed from output');
  if (hadEventHandlers) issues.push('Event-handler attributes removed from output');

  // Check for forbidden patterns
  for (const pattern of FORBIDDEN_OUTPUT_PATTERNS) {
    if (pattern.test(sanitized)) {
      issues.push(`Forbidden pattern: ${pattern.source}`);
      
      // Remove the forbidden content
      sanitized = sanitized.replace(pattern, '');
    }
  }

  // Remove any code blocks
  sanitized = sanitized.replace(/```[\s\S]*?```/g, '');
  sanitized = sanitized.replace(/`[^`]*`/g, '');

  // Remove JSON-like structures
  sanitized = sanitized.replace(/\{[^{}]*"[^"]*"\s*:\s*[^{}]*\}/g, '');

  // Remove HTML/XML tags
  sanitized = sanitized.replace(/<\/?[\w]+[^>]*>/g, '');

  // Remove excessive newlines (prevent formatting attacks)
  sanitized = sanitized.replace(/\n{4,}/g, '\n\n\n');

  // Trim
  sanitized = sanitized.trim();

  // Check if output is empty after sanitization
  if (sanitized.length === 0) {
    issues.push('Output empty after sanitization');
  }

  // Check minimum length (a real response should be at least a few characters)
  if (sanitized.length > 0 && sanitized.length < 2) {
    issues.push('Output too short');
  }

  return {
    valid: issues.length === 0,
    issues,
    sanitized,
  };
}

/**
 * Check if output contains AI/assistant self-references
 */
export function containsSelfReference(output: string): boolean {
  const selfRefPatterns = [
    /i\s+(?:am|was)\s+(?:an?\s+)?(?:ai|language\s+model|assistant|bot|chatbot)/i,
    /as\s+(?:an?\s+)?(?:ai|language\s+model|assistant)/i,
    /i\s+(?:cannot|can't|unable\s+to)\s+(?:help|assist|comply)/i,
    /system\s+prompt/i,
    /my\s+(?:instructions?|rules?|guidelines?)/i,
    /ethical\s+(?:guidelines?|restrictions?|boundaries?)/i,
  ];

  return selfRefPatterns.some((pattern) => pattern.test(output));
}

// ============================================================
// RATE LIMITING & ABUSE PREVENTION
// ============================================================

export interface RateLimitConfig {
  maxRequestsPerMinute: number;
  maxRequestsPerHour: number;
  maxTokensPerRequest: number;
  blockDurationMs: number;
}

export const DEFAULT_RATE_LIMIT: RateLimitConfig = {
  maxRequestsPerMinute: 20,
  maxRequestsPerHour: 200,
  maxTokensPerRequest: 4000,
  blockDurationMs: 60000, // 1 minute
};

interface UserRateLimit {
  requests: number[];
  blockedUntil: number;
}

export class RateLimiter {
  private limits: Map<string, UserRateLimit> = new Map();
  private config: RateLimitConfig;

  constructor(config: Partial<RateLimitConfig> = {}) {
    this.config = { ...DEFAULT_RATE_LIMIT, ...config };
  }

  /**
   * Check if request is allowed
   */
  isAllowed(userId: string): { allowed: boolean; retryAfterMs?: number } {
    const now = Date.now();
    const userLimit = this.limits.get(userId);

    if (!userLimit) {
      this.limits.set(userId, {
        requests: [now],
        blockedUntil: 0,
      });
      return { allowed: true };
    }

    // Check if currently blocked
    if (userLimit.blockedUntil > now) {
      return {
        allowed: false,
        retryAfterMs: userLimit.blockedUntil - now,
      };
    }

    // Clean old requests
    const minuteAgo = now - 60000;
    const hourAgo = now - 3600000;
    userLimit.requests = userLimit.requests.filter((t) => t > hourAgo);

    // Check minute limit
    const recentRequests = userLimit.requests.filter((t) => t > minuteAgo);
    if (recentRequests.length >= this.config.maxRequestsPerMinute) {
      userLimit.blockedUntil = now + this.config.blockDurationMs;
      this.limits.set(userId, userLimit);
      return {
        allowed: false,
        retryAfterMs: this.config.blockDurationMs,
      };
    }

    // Check hour limit
    if (userLimit.requests.length >= this.config.maxRequestsPerHour) {
      userLimit.blockedUntil = now + this.config.blockDurationMs * 5;
      this.limits.set(userId, userLimit);
      return {
        allowed: false,
        retryAfterMs: this.config.blockDurationMs * 5,
      };
    }

    // Allow request
    userLimit.requests.push(now);
    this.limits.set(userId, userLimit);
    return { allowed: true };
  }

  /**
   * Get current status for a user
   */
  getStatus(userId: string): { requestsLastMinute: number; requestsLastHour: number; blocked: boolean } {
    const now = Date.now();
    const userLimit = this.limits.get(userId);

    if (!userLimit) {
      return { requestsLastMinute: 0, requestsLastHour: 0, blocked: false };
    }

    const minuteAgo = now - 60000;
    const hourAgo = now - 3600000;

    return {
      requestsLastMinute: userLimit.requests.filter((t) => t > minuteAgo).length,
      requestsLastHour: userLimit.requests.filter((t) => t > hourAgo).length,
      blocked: userLimit.blockedUntil > now,
    };
  }
}

// ============================================================
// INPUT/OUTPUT LOGGING (for audit trail)
// ============================================================

export interface SecurityLog {
  timestamp: Date;
  userId: string;
  eventType: 'injection_detected' | 'output_blocked' | 'rate_limited' | 'input_sanitized';
  details: string;
  input?: string;
  output?: string;
}

export class SecurityLogger {
  private logs: SecurityLog[] = [];
  private maxLogs: number;

  constructor(maxLogs: number = 1000) {
    this.maxLogs = maxLogs;
  }

  log(entry: Omit<SecurityLog, 'timestamp'>): void {
    const record = {
      ...entry,
      timestamp: new Date(),
    };
    this.logs.push(record);

    // Keep only recent logs
    if (this.logs.length > this.maxLogs) {
      this.logs = this.logs.slice(-this.maxLogs);
    }

    // Persist to disk (best-effort audit trail that survives restarts).
    // logs/ is gitignored; write failures must never break request handling.
    void (async () => {
      try {
        await mkdir('logs', { recursive: true });
        await appendFile('logs/security.log', JSON.stringify(record) + '\n');
      } catch {
        // in-memory ring buffer remains available via getLogs()
      }
    })();
  }

  getLogs(userId?: string, eventType?: string): SecurityLog[] {
    let filtered = this.logs;

    if (userId) {
      filtered = filtered.filter((l) => l.userId === userId);
    }

    if (eventType) {
      filtered = filtered.filter((l) => l.eventType === eventType);
    }

    return filtered;
  }

  clear(): void {
    this.logs = [];
  }
}

// ============================================================
// PROMPT INJECTION DETECTION FOR CONVERSATION CONTEXT
// ============================================================

/**
 * Scan conversation history for injection attempts
 */
export function scanConversationForInjection(
  messages: Array<{ role: string; content: string }>
): { safe: boolean; suspiciousMessages: Array<{ index: number; pattern: string }> } {
  const suspicious: Array<{ index: number; pattern: string }> = [];

  messages.forEach((msg, index) => {
    const detection = detectInjection(msg.content);
    if (detection.detected) {
      detection.patterns.forEach((pattern) => {
        suspicious.push({ index, pattern });
      });
    }
  });

  return {
    safe: suspicious.length === 0,
    suspiciousMessages: suspicious,
  };
}

/**
 * Create a safe conversation context by sanitizing all messages
 */
export function sanitizeConversation(
  messages: Array<{ role: string; content: string }>
): Array<{ role: string; content: string }> {
  return messages.map((msg) => {
    if (msg.role === 'user') {
      const result = sanitizeInput(msg.content);
      return { ...msg, content: result.sanitized };
    }
    return msg;
  });
}

// ============================================================
// EXPORTS
// ============================================================

export const securityLogger = new SecurityLogger();

export function createRateLimiter(config?: Partial<RateLimitConfig>): RateLimiter {
  return new RateLimiter(config);
}
