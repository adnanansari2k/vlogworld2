import crypto from 'node:crypto';

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

const sha256 = (value) =>
  crypto.createHash('sha256').update(String(value || '')).digest();

export const signAdminToken = (secret) => {
  const payload = Buffer.from(
    JSON.stringify({ role: 'admin', exp: Date.now() + TOKEN_TTL_MS })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
};

export const verifyAdminToken = (authHeader, secret) => {
  if (typeof authHeader !== 'string' || !secret) return false;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const token = match[1].trim();
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('base64url');
  if (!crypto.timingSafeEqual(sha256(sig), sha256(expectedSig))) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return parsed?.role === 'admin' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
};

export default async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  if (req.method !== 'POST') {
    return Response.json({ ok: false, error: 'Method not allowed' }, { status: 405 });
  }

  const secret = process.env.ADMIN_PASSWORD;
  if (!secret) {
    return Response.json(
      {
        ok: false,
        error: 'ADMIN_PASSWORD is not configured in Netlify environment variables.'
      },
      { status: 503 }
    );
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const getServerFeatures = () => ({
    youtubeApi: Boolean(process.env.YOUTUBE_API_KEY),
    geminiAi: Boolean(process.env.GEMINI_API_KEY)
  });

  // Allow checking an existing session token
  if (body?.action === 'verify') {
    const valid = verifyAdminToken(req.headers.get('authorization'), secret);
    if (!valid) {
      return Response.json({ ok: false }, { status: 401 });
    }
    return Response.json({ ok: true, features: getServerFeatures() }, { status: 200 });
  }

  const submitted = typeof body?.password === 'string' ? body.password : '';
  if (!submitted) {
    return Response.json({ ok: false, error: 'Password is required.' }, { status: 400 });
  }

  const match = crypto.timingSafeEqual(sha256(submitted), sha256(secret));
  if (!match) {
    return Response.json({ ok: false, error: 'Wrong password.' }, { status: 401 });
  }

  return Response.json({
    ok: true,
    token: signAdminToken(secret),
    features: getServerFeatures()
  });
};
