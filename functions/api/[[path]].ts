// Cloudflare Pages Functions catch-all API handler for /api/*
// Uses Cloudflare D1 (env.DB) + Cloudflare R2 (env.AUDIO_BUCKET) + WebCrypto

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{results: T[]}>;
  run(): Promise<{success: boolean; meta: {last_row_id?: number; changes?: number}}>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

interface R2ObjectBody {
  body: ReadableStream;
  httpMetadata?: {contentType?: string};
}

interface R2Bucket {
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | ReadableStream | string,
    options?: {httpMetadata?: {contentType?: string}},
  ): Promise<unknown>;
  get(key: string): Promise<R2ObjectBody | null>;
  delete(key: string): Promise<void>;
}

interface Env {
  DB: D1Database;
  AUDIO_BUCKET: R2Bucket;
  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;
}

interface PagesContext {
  request: Request;
  env: Env;
}

interface AuthPayload {
  role: 'admin' | 'student';
  studentId?: number;
  exp: number;
}

interface StudentRow {
  id: number;
  class_name: string;
  student_name: string;
  secret_code: string;
  created_at: string;
}

interface RecordingRow {
  id: number;
  student_id: number;
  mission_title: string;
  r2_key: string;
  mime_type: string;
  duration_sec: number;
  feedback: string;
  feedback_updated_at: string | null;
  created_at: string;
  class_name?: string;
  student_name?: string;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function normalizeLabel(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ');
}

function isValidSecretCode(code: unknown): code is string {
  return typeof code === 'string' && /^\d{4}$/.test(code.trim());
}

function normalizeMimeType(mime: string): string {
  const lower = (mime || '').toLowerCase().split(';')[0].trim();
  if (lower.startsWith('audio/')) return lower;
  if (lower === 'video/webm') return 'audio/webm';
  return 'audio/webm';
}

function extensionForMime(mime: string): string {
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('mp4') || mime.includes('m4a')) return 'm4a';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  return 'webm';
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array<ArrayBuffer> {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function safeEqualString(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  if (bufA.length !== bufB.length) return false;
  let diff = 0;
  for (let i = 0; i < bufA.length; i++) {
    diff |= bufA[i] ^ bufB[i];
  }
  return diff === 0;
}

async function getSigningSecret(env: Env): Promise<string> {
  const fromEnv = env.SESSION_SECRET?.trim();
  if (fromEnv && fromEnv.length >= 16) return fromEnv;

  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'session_secret'")
    .first<{value: string}>();
  if (row?.value) return row.value;

  const randomBytes = crypto.getRandomValues(new Uint8Array(32));
  const generated = toBase64Url(randomBytes);
  await env.DB.prepare(
    "INSERT OR IGNORE INTO app_settings (key, value) VALUES ('session_secret', ?)",
  )
    .bind(generated)
    .run();

  const stored = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'session_secret'")
    .first<{value: string}>();
  return stored?.value || generated;
}

async function signToken(payload: AuthPayload, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const encodedPayload = toBase64Url(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    {name: 'HMAC', hash: 'SHA-256'},
    false,
    ['sign'],
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(encodedPayload));
  return `${encodedPayload}.${toBase64Url(new Uint8Array(sigBuf))}`;
}

async function verifyToken(token: string, secret: string): Promise<AuthPayload | null> {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const encodedPayload = token.slice(0, dot);
  const sig = token.slice(dot + 1);

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    {name: 'HMAC', hash: 'SHA-256'},
    false,
    ['sign'],
  );
  const expectedBuf = await crypto.subtle.sign('HMAC', key, enc.encode(encodedPayload));
  const expectedSig = toBase64Url(new Uint8Array(expectedBuf));
  if (!safeEqualString(sig, expectedSig)) return null;

  try {
    const jsonStr = new TextDecoder().decode(fromBase64Url(encodedPayload));
    const parsed = JSON.parse(jsonStr) as AuthPayload;
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
    if (parsed.role !== 'admin' && parsed.role !== 'student') return null;
    return parsed;
  } catch {
    return null;
  }
}

async function hashPasswordPBKDF2(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    {name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256'},
    baseKey,
    256,
  );
  return `pbkdf2:${toBase64Url(salt)}:${toBase64Url(new Uint8Array(bits))}`;
}

async function verifyPasswordPBKDF2(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const salt = fromBase64Url(parts[1]);
  const expectedHash = parts[2];
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    {name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256'},
    baseKey,
    256,
  );
  return safeEqualString(toBase64Url(new Uint8Array(bits)), expectedHash);
}

function readBearerToken(request: Request): string | null {
  const auth = request.headers.get('Authorization');
  if (!auth || !auth.startsWith('Bearer ')) return null;
  return auth.slice(7).trim();
}

async function requireAdmin(request: Request, env: Env): Promise<AuthPayload | null> {
  const token = readBearerToken(request);
  if (!token) return null;
  const secret = await getSigningSecret(env);
  const payload = await verifyToken(token, secret);
  if (!payload || payload.role !== 'admin') return null;
  return payload;
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const {request, env} = context;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  try {
    // 1. Public: Get today's speaking mission
    if (path === '/api/mission' && method === 'GET') {
      const row = await env.DB.prepare(
        'SELECT title, prompt_text, instructions, updated_at FROM missions WHERE id = 1',
      ).first<{title: string; prompt_text: string; instructions: string; updated_at: string}>();

      if (!row) {
        return jsonResponse({
          title: 'Lesson 1. Introduce Yourself!',
          promptText:
            'Hello! My name is [Name]. I am in [Class]. My favorite food is pizza, and I love speaking English with Teacher Jini!',
          instructions:
            '또박또박 큰 목소리로 영어 문장을 읽어 보세요! 빈칸 [Name]에는 내 영어 이름을, [Class]에는 우리 반 이름을 넣어서 말해 주세요.',
          updatedAt: new Date().toISOString(),
        });
      }

      return jsonResponse({
        title: row.title,
        promptText: row.prompt_text,
        instructions: row.instructions,
        updatedAt: row.updated_at,
      });
    }

    // 2. Public: Student submits a recording
    if (path === '/api/recordings' && method === 'POST') {
      const formData = await request.formData();
      const className = normalizeLabel(formData.get('className'));
      const studentName = normalizeLabel(formData.get('studentName'));
      const secretCodeRaw = formData.get('secretCode');
      const secretCode = typeof secretCodeRaw === 'string' ? secretCodeRaw.trim() : '';
      const durationSec = Math.max(
        0,
        Math.min(3600, Math.round(Number(formData.get('durationSec')) || 0)),
      );
      const audio = formData.get('audio');

      if (!className || className.length > 40) {
        return jsonResponse({error: '반 이름을 정확히 입력해 주세요.'}, 400);
      }
      if (!studentName || studentName.length > 40) {
        return jsonResponse({error: '학생 이름을 정확히 입력해 주세요.'}, 400);
      }
      if (!isValidSecretCode(secretCode)) {
        return jsonResponse({error: '4자리 숫자 비밀코드를 입력해 주세요.'}, 400);
      }
      if (!(audio instanceof File) || audio.size === 0) {
        return jsonResponse({error: '녹음된 오디오 파일이 없어요.'}, 400);
      }
      if (audio.size > 15 * 1024 * 1024) {
        return jsonResponse({error: '녹음 파일 크기가 너무 커요 (최대 15MB).'}, 413);
      }

      let student = await env.DB.prepare(
        'SELECT id, class_name, student_name, secret_code, created_at FROM students WHERE lower(class_name) = lower(?) AND lower(student_name) = lower(?)',
      )
        .bind(className, studentName)
        .first<StudentRow>();

      let isNewStudent = false;
      if (student) {
        if (!safeEqualString(student.secret_code, secretCode)) {
          return jsonResponse(
            {
              error:
                '이미 등록된 친구 이름이에요! 처음 정한 4자리 비밀코드를 정확히 입력해 주세요.',
            },
            403,
          );
        }
      } else {
        isNewStudent = true;
        const inserted = await env.DB.prepare(
          'INSERT INTO students (class_name, student_name, secret_code) VALUES (?, ?, ?)',
        )
          .bind(className, studentName, secretCode)
          .run();

        const newId = inserted.meta?.last_row_id;
        student = await env.DB.prepare(
          'SELECT id, class_name, student_name, secret_code, created_at FROM students WHERE id = ?',
        )
          .bind(newId)
          .first<StudentRow>();
      }

      if (!student) {
        return jsonResponse({error: '학생 정보 저장에 실패했습니다.'}, 500);
      }

      const missionRow = await env.DB.prepare('SELECT title FROM missions WHERE id = 1').first<{
        title: string;
      }>();
      const missionTitle = missionRow?.title || 'Speaking Mission';

      const mimeType = normalizeMimeType(audio.type);
      const ext = extensionForMime(mimeType);
      const rand = toBase64Url(crypto.getRandomValues(new Uint8Array(6)));
      const r2Key = `rec_${student.id}_${Date.now()}_${rand}.${ext}`;

      const arrayBuffer = await audio.arrayBuffer();
      await env.AUDIO_BUCKET.put(r2Key, arrayBuffer, {
        httpMetadata: {contentType: mimeType},
      });

      const recInsert = await env.DB.prepare(
        'INSERT INTO recordings (student_id, mission_title, r2_key, mime_type, duration_sec) VALUES (?, ?, ?, ?, ?)',
      )
        .bind(student.id, missionTitle, r2Key, mimeType, durationSec)
        .run();

      const secret = await getSigningSecret(env);
      const studentToken = await signToken(
        {role: 'student', studentId: student.id, exp: Date.now() + 1000 * 60 * 60 * 4},
        secret,
      );

      return jsonResponse(
        {
          ok: true,
          isNewStudent,
          studentToken,
          recording: {
            id: recInsert.meta?.last_row_id,
            missionTitle,
            durationSec,
            createdAt: new Date().toISOString(),
          },
        },
        201,
      );
    }

    // 3. Public: Student looks up only their own recordings & feedback
    if (path === '/api/student/lookup' && method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const className = normalizeLabel(body.className);
      const studentName = normalizeLabel(body.studentName);
      const secretCode = typeof body.secretCode === 'string' ? body.secretCode.trim() : '';

      if (!className || !studentName || !isValidSecretCode(secretCode)) {
        return jsonResponse({error: '반, 이름, 4자리 숫자 비밀코드를 모두 입력해 주세요.'}, 400);
      }

      const student = await env.DB.prepare(
        'SELECT id, class_name, student_name, secret_code, created_at FROM students WHERE lower(class_name) = lower(?) AND lower(student_name) = lower(?)',
      )
        .bind(className, studentName)
        .first<StudentRow>();

      if (!student || !safeEqualString(student.secret_code, secretCode)) {
        return jsonResponse({error: '반, 이름 또는 4자리 비밀코드가 일치하지 않아요.'}, 401);
      }

      const secret = await getSigningSecret(env);
      const token = await signToken(
        {role: 'student', studentId: student.id, exp: Date.now() + 1000 * 60 * 60 * 4},
        secret,
      );

      const {results} = await env.DB.prepare(
        'SELECT id, mission_title, mime_type, duration_sec, feedback, feedback_updated_at, created_at FROM recordings WHERE student_id = ? ORDER BY datetime(created_at) DESC, id DESC',
      )
        .bind(student.id)
        .all<RecordingRow>();

      return jsonResponse({
        token,
        student: {
          id: student.id,
          className: student.class_name,
          studentName: student.student_name,
        },
        recordings: results.map((r) => ({
          id: r.id,
          missionTitle: r.mission_title,
          mimeType: r.mime_type,
          durationSec: r.duration_sec,
          feedback: r.feedback,
          feedbackUpdatedAt: r.feedback_updated_at,
          createdAt: r.created_at,
        })),
      });
    }

    // 4. Protected: Stream/Download audio file from R2
    const audioMatch = path.match(/^\/api\/audio\/(\d+)$/);
    if (audioMatch && method === 'GET') {
      const tokenStr = readBearerToken(request);
      if (!tokenStr) return jsonResponse({error: '인증이 필요합니다.'}, 401);

      const secret = await getSigningSecret(env);
      const auth = await verifyToken(tokenStr, secret);
      if (!auth) return jsonResponse({error: '인증이 만료되었습니다.'}, 401);

      const recId = Number(audioMatch[1]);
      const rec = await env.DB.prepare(
        `SELECT r.id, r.student_id, r.r2_key, r.mime_type, r.created_at, s.class_name, s.student_name
         FROM recordings r JOIN students s ON s.id = r.student_id WHERE r.id = ?`,
      )
        .bind(recId)
        .first<RecordingRow>();

      if (!rec) return jsonResponse({error: '녹음 파일을 찾을 수 없습니다.'}, 404);
      if (auth.role === 'student' && auth.studentId !== rec.student_id) {
        return jsonResponse({error: '본인의 녹음만 들을 수 있습니다.'}, 403);
      }

      const object = await env.AUDIO_BUCKET.get(rec.r2_key);
      if (!object) return jsonResponse({error: 'R2에서 오디오 파일을 찾을 수 없습니다.'}, 404);

      const headers = new Headers();
      headers.set('Content-Type', rec.mime_type || object.httpMetadata?.contentType || 'audio/webm');
      headers.set('Cache-Control', 'no-store');

      if (url.searchParams.get('download') === '1') {
        const ext = extensionForMime(rec.mime_type);
        const datePart = (rec.created_at || '').slice(0, 10) || 'recording';
        const filename = `${rec.class_name || 'class'}_${rec.student_name || 'student'}_${datePart}.${ext}`;
        headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
      }

      return new Response(object.body, {status: 200, headers});
    }

    // 5. Admin status & authentication
    if (path === '/api/admin/status' && method === 'GET') {
      const envPw = env.ADMIN_PASSWORD?.trim();
      if (envPw) return jsonResponse({configured: true});
      const row = await env.DB.prepare(
        "SELECT value FROM app_settings WHERE key = 'admin_password_hash'",
      ).first<{value: string}>();
      return jsonResponse({configured: Boolean(row?.value)});
    }

    if (path === '/api/admin/setup' && method === 'POST') {
      const envPw = env.ADMIN_PASSWORD?.trim();
      const existing = await env.DB.prepare(
        "SELECT value FROM app_settings WHERE key = 'admin_password_hash'",
      ).first<{value: string}>();

      if (envPw || existing?.value) {
        return jsonResponse({error: '이미 관리자 비밀번호가 설정되어 있습니다.'}, 409);
      }

      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const password = typeof body.password === 'string' ? body.password.trim() : '';
      if (password.length < 4 || password.length > 64) {
        return jsonResponse({error: '비밀번호는 4자 이상 64자 이하로 입력해 주세요.'}, 400);
      }

      const hash = await hashPasswordPBKDF2(password);
      await env.DB.prepare(
        "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('admin_password_hash', ?, datetime('now'))",
      )
        .bind(hash)
        .run();

      const secret = await getSigningSecret(env);
      const token = await signToken({role: 'admin', exp: Date.now() + 1000 * 60 * 60 * 12}, secret);
      return jsonResponse({token});
    }

    if (path === '/api/admin/login' && method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const password = typeof body.password === 'string' ? body.password : '';
      const envPw = env.ADMIN_PASSWORD?.trim();

      let valid = false;
      if (envPw) {
        valid = safeEqualString(password, envPw);
      } else {
        const stored = await env.DB.prepare(
          "SELECT value FROM app_settings WHERE key = 'admin_password_hash'",
        ).first<{value: string}>();
        if (!stored?.value) {
          return jsonResponse({error: '먼저 관리자 비밀번호를 설정해 주세요.'}, 400);
        }
        valid = await verifyPasswordPBKDF2(password, stored.value);
      }

      if (!valid) {
        return jsonResponse({error: '선생님 비밀번호가 일치하지 않습니다.'}, 401);
      }

      const secret = await getSigningSecret(env);
      const token = await signToken({role: 'admin', exp: Date.now() + 1000 * 60 * 60 * 12}, secret);
      return jsonResponse({token});
    }

    // 6. Admin-protected routes
    if (path === '/api/admin/mission' && method === 'PUT') {
      const auth = await requireAdmin(request, env);
      if (!auth) return jsonResponse({error: '선생님 관리자 인증이 필요합니다.'}, 401);

      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : '';
      const promptText =
        typeof body.promptText === 'string' ? body.promptText.trim().slice(0, 2000) : '';
      const instructions =
        typeof body.instructions === 'string' ? body.instructions.trim().slice(0, 1000) : '';

      if (!title || !promptText) {
        return jsonResponse({error: '미션 제목과 영어 지문은 비워둘 수 없습니다.'}, 400);
      }

      const updatedAt = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO missions (id, title, prompt_text, instructions, updated_at)
         VALUES (1, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           prompt_text = excluded.prompt_text,
           instructions = excluded.instructions,
           updated_at = excluded.updated_at`,
      )
        .bind(title, promptText, instructions, updatedAt)
        .run();

      return jsonResponse({title, promptText, instructions, updatedAt});
    }

    if (path === '/api/admin/recordings' && method === 'GET') {
      const auth = await requireAdmin(request, env);
      if (!auth) return jsonResponse({error: '선생님 관리자 인증이 필요합니다.'}, 401);

      const classFilter = normalizeLabel(url.searchParams.get('className'));
      const query = classFilter
        ? `SELECT r.id, r.student_id, s.class_name, s.student_name, r.mission_title, r.mime_type, r.duration_sec, r.feedback, r.feedback_updated_at, r.created_at
           FROM recordings r JOIN students s ON s.id = r.student_id
           WHERE lower(s.class_name) = lower(?)
           ORDER BY datetime(r.created_at) DESC, r.id DESC`
        : `SELECT r.id, r.student_id, s.class_name, s.student_name, r.mission_title, r.mime_type, r.duration_sec, r.feedback, r.feedback_updated_at, r.created_at
           FROM recordings r JOIN students s ON s.id = r.student_id
           ORDER BY datetime(r.created_at) DESC, r.id DESC`;

      const stmt = classFilter ? env.DB.prepare(query).bind(classFilter) : env.DB.prepare(query);
      const {results} = await stmt.all<RecordingRow>();

      return jsonResponse({
        recordings: results.map((r) => ({
          id: r.id,
          studentId: r.student_id,
          className: r.class_name || '',
          studentName: r.student_name || '',
          missionTitle: r.mission_title,
          mimeType: r.mime_type,
          durationSec: r.duration_sec,
          feedback: r.feedback,
          feedbackUpdatedAt: r.feedback_updated_at,
          createdAt: r.created_at,
        })),
      });
    }

    const feedbackMatch = path.match(/^\/api\/admin\/recordings\/(\d+)\/feedback$/);
    if (feedbackMatch && method === 'PATCH') {
      const auth = await requireAdmin(request, env);
      if (!auth) return jsonResponse({error: '선생님 관리자 인증이 필요합니다.'}, 401);

      const recId = Number(feedbackMatch[1]);
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const feedback =
        typeof body.feedback === 'string' ? body.feedback.trim().slice(0, 1500) : '';
      const updatedAt = new Date().toISOString();

      const res = await env.DB.prepare(
        'UPDATE recordings SET feedback = ?, feedback_updated_at = ? WHERE id = ?',
      )
        .bind(feedback, updatedAt, recId)
        .run();

      if (!res.meta?.changes) {
        return jsonResponse({error: '녹음을 찾을 수 없습니다.'}, 404);
      }

      return jsonResponse({id: recId, feedback, feedbackUpdatedAt: updatedAt});
    }

    const recDeleteMatch = path.match(/^\/api\/admin\/recordings\/(\d+)$/);
    if (recDeleteMatch && method === 'DELETE') {
      const auth = await requireAdmin(request, env);
      if (!auth) return jsonResponse({error: '선생님 관리자 인증이 필요합니다.'}, 401);

      const recId = Number(recDeleteMatch[1]);
      const rec = await env.DB.prepare('SELECT r2_key FROM recordings WHERE id = ?')
        .bind(recId)
        .first<{r2_key: string}>();

      if (!rec) return jsonResponse({error: '녹음을 찾을 수 없습니다.'}, 404);

      await env.AUDIO_BUCKET.delete(rec.r2_key);
      await env.DB.prepare('DELETE FROM recordings WHERE id = ?').bind(recId).run();
      return jsonResponse({ok: true});
    }

    if (path === '/api/admin/students' && method === 'GET') {
      const auth = await requireAdmin(request, env);
      if (!auth) return jsonResponse({error: '선생님 관리자 인증이 필요합니다.'}, 401);

      const {results} = await env.DB.prepare(
        `SELECT s.id, s.class_name, s.student_name, s.secret_code, s.created_at, COUNT(r.id) as recording_count
         FROM students s
         LEFT JOIN recordings r ON r.student_id = s.id
         GROUP BY s.id
         ORDER BY s.class_name ASC, s.student_name ASC`,
      ).all<StudentRow & {recording_count: number}>();

      return jsonResponse({
        students: results.map((s) => ({
          id: s.id,
          className: s.class_name,
          studentName: s.student_name,
          secretCode: s.secret_code,
          recordingCount: Number(s.recording_count || 0),
          createdAt: s.created_at,
        })),
      });
    }

    if (path === '/api/admin/students' && method === 'POST') {
      const auth = await requireAdmin(request, env);
      if (!auth) return jsonResponse({error: '선생님 관리자 인증이 필요합니다.'}, 401);

      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const className = normalizeLabel(body.className);
      const studentName = normalizeLabel(body.studentName);
      const secretCode = typeof body.secretCode === 'string' ? body.secretCode.trim() : '';

      if (!className || !studentName || !isValidSecretCode(secretCode)) {
        return jsonResponse({error: '반, 이름, 4자리 숫자 비밀코드를 정확히 입력해 주세요.'}, 400);
      }

      const duplicate = await env.DB.prepare(
        'SELECT id FROM students WHERE lower(class_name) = lower(?) AND lower(student_name) = lower(?)',
      )
        .bind(className, studentName)
        .first<{id: number}>();
      if (duplicate) {
        return jsonResponse({error: '같은 반에 동일한 이름의 학생이 이미 등록되어 있습니다.'}, 409);
      }

      const inserted = await env.DB.prepare(
        'INSERT INTO students (class_name, student_name, secret_code) VALUES (?, ?, ?)',
      )
        .bind(className, studentName, secretCode)
        .run();

      return jsonResponse(
        {
          student: {
            id: inserted.meta?.last_row_id,
            className,
            studentName,
            secretCode,
            recordingCount: 0,
            createdAt: new Date().toISOString(),
          },
        },
        201,
      );
    }

    const studentPatchMatch = path.match(/^\/api\/admin\/students\/(\d+)$/);
    if (studentPatchMatch && method === 'PATCH') {
      const auth = await requireAdmin(request, env);
      if (!auth) return jsonResponse({error: '선생님 관리자 인증이 필요합니다.'}, 401);

      const studentId = Number(studentPatchMatch[1]);
      const existing = await env.DB.prepare(
        'SELECT id, class_name, student_name, secret_code, created_at FROM students WHERE id = ?',
      )
        .bind(studentId)
        .first<StudentRow>();

      if (!existing) return jsonResponse({error: '학생을 찾을 수 없습니다.'}, 404);

      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const className = normalizeLabel(body.className ?? existing.class_name);
      const studentName = normalizeLabel(body.studentName ?? existing.student_name);
      const secretCode =
        typeof body.secretCode === 'string' ? body.secretCode.trim() : existing.secret_code;

      if (!className || !studentName || !isValidSecretCode(secretCode)) {
        return jsonResponse({error: '반, 이름, 4자리 숫자 비밀코드를 정확히 입력해 주세요.'}, 400);
      }

      const conflict = await env.DB.prepare(
        'SELECT id FROM students WHERE id != ? AND lower(class_name) = lower(?) AND lower(student_name) = lower(?)',
      )
        .bind(studentId, className, studentName)
        .first<{id: number}>();
      if (conflict) {
        return jsonResponse({error: '같은 반에 동일한 이름의 학생이 이미 있습니다.'}, 409);
      }

      await env.DB.prepare(
        'UPDATE students SET class_name = ?, student_name = ?, secret_code = ? WHERE id = ?',
      )
        .bind(className, studentName, secretCode, studentId)
        .run();

      return jsonResponse({
        student: {
          id: studentId,
          className,
          studentName,
          secretCode,
          createdAt: existing.created_at,
        },
      });
    }

    return jsonResponse({error: 'Not found'}, 404);
  } catch (err) {
    console.error('Pages Function error:', err);
    return jsonResponse({error: '서버 처리 중 오류가 발생했습니다.'}, 500);
  }
}
