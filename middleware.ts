import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// Security middleware that runs on every request
export function middleware(request: NextRequest) {
  const response = NextResponse.next();

  // Security Headers
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'SAMEORIGIN');
  response.headers.set('X-XSS-Protection', '1; mode=block');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), browsing-topics=()');
  response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  response.headers.set('X-DNS-Prefetch-Control', 'on');

  // CSP Headers - allow necessary resources.
  // 'unsafe-eval' is allowed ONLY in development: React dev-mode debugging
  // requires eval() for call-stack reconstruction. Production builds never
  // use eval(), so the shipped policy stays strict (see F-005 remediation).
  const scriptSrc =
    process.env.NODE_ENV === 'development'
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'; "
      : "script-src 'self' 'unsafe-inline'; ";
  response.headers.set(
    'Content-Security-Policy',
    "default-src 'self'; " +
    scriptSrc +
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
    "font-src 'self' data: https://fonts.gstatic.com; " +
    "img-src 'self' data: https: blob:; " +
    "connect-src 'self' https://openrouter.ai https://api.groq.com https://api.together.xyz https://api.opencode.ai http://localhost:11434 wss://localhost:11434; " +
    "media-src 'self' blob:; " +
    "object-src 'none'; " +
    "frame-ancestors 'self';"
  );

  // Remove server header
  response.headers.delete('Server');
  response.headers.delete('X-Powered-By');

  const clientIp =
    (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() ||
    request.headers.get('x-real-ip') ||
    'unknown';

  // Cap request bodies: this app has no file uploads, only small JSON.
  // (Chunked bodies without content-length are not caught — documented.)
  const method = request.method;
  if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    const contentLength = Number(request.headers.get('content-length') || 0);
    if (contentLength > 1_048_576) {
      console.warn(
        `[security] 413 payload-too-large ${method} ${request.nextUrl.pathname} len=${contentLength} ip=${clientIp}`
      );
      return new NextResponse('Payload Too Large', { status: 413 });
    }
  }

  // Block common attack paths (but allow legitimate API routes)
  const blockedPaths = [
    '/wp-admin',
    '/wp-login',
    '/wp-content',
    '/.env',
    '/.git',
    '/config',
    '/admin',
    '/phpmyadmin',
    '/.htaccess',
    '/server-status',
  ];

  const pathname = request.nextUrl.pathname.toLowerCase();
  if (blockedPaths.some((path) => pathname.startsWith(path))) {
    console.warn(`[security] 404 blocked-path ${method} ${pathname} ip=${clientIp}`);
    return new NextResponse('Not Found', { status: 404 });
  }

  // Only block truly suspicious user agents (bots/scanners)
  const userAgent = request.headers.get('user-agent') || '';
  const suspiciousAgents = [
    'sqlmap',
    'nikto',
    'masscan',
    'nmap',
    'nessus',
    'openvas',
    'acunetix',
    'burpsuite',
  ];

  if (suspiciousAgents.some((agent) => userAgent.toLowerCase().includes(agent))) {
    console.warn(`[security] 403 suspicious-ua ${method} ${pathname} ua=${userAgent.slice(0, 60)} ip=${clientIp}`);
    return new NextResponse('Forbidden', { status: 403 });
  }

  // Block requests with suspicious query parameters (SQL injection, XSS)
  // Test the DECODED URL (iteratively, up to 3 rounds) so %20UNION%20SELECT
  // and double-encoded payloads can't bypass the patterns. '+' is also
  // normalized to a space: Next serializes query spaces as '+', and '\s'
  // would never match a literal plus.
  let url = request.url;
  for (let i = 0; i < 3; i++) {
    try {
      const decoded = decodeURIComponent(url);
      if (decoded === url) break;
      url = decoded;
    } catch {
      break; // malformed percent-encoding — keep what we have
    }
  }
  url = url.replace(/\+/g, ' ');
  const suspiciousPatterns = [
    /(union\s+select)/i,
    /(drop\s+table)/i,
    /(insert\s+into)/i,
    /(delete\s+from)/i,
    /(<script[^>]*>)/i,
    /(javascript:)/i,
    /(eval\()/i,
    /(document\.cookie)/i,
  ];

  if (suspiciousPatterns.some((pattern) => pattern.test(url))) {
    console.warn(`[security] 403 waf-pattern ${method} ${pathname} ip=${clientIp}`);
    return new NextResponse('Forbidden', { status: 403 });
  }

  return response;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.png$|.*\\.jpg$|.*\\.jpeg$|.*\\.webp$|.*\\.svg$|.*\\.ico$).*)',
  ],
};