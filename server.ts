import express, {type Request, type Response} from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import {createServer as createViteServer} from 'vite';

dotenv.config();

interface StudentRecord {
  id: number;
  className: string;
  studentName: string;
  secretCode: string;
  createdAt: string;
}

interface RecordingRecord {
  id: number;
  studentId: number;
  missionTitle: string;
  r2Key: string;
  mimeType: string;
  durationSec: number;
  feedback: string;
  feedbackUpdatedAt: string | null;
  createdAt: string;
}

interface MissionRecord {
  title: string;
  promptText: string;
  instructions: string;
  updatedAt: string;
}

interface LocalDatabase {
  nextStudentId: number;
  nextRecordingId: number;
  adminPasswordHash: string | null;
  sessionSecret: string | null;
  mission: MissionRecord;
  students: StudentRecord[];
  recordings: RecordingRecord[];
}

interface AuthPayload {
  role: 'admin' | 'student';
  studentId?: number;
  exp: number;
}

const DATA_DIR = path.resolve(process.cwd(), '.local-data');
const AUDIO_DIR = path.resolve(DATA_DIR, 'audio');
const DB_FILE = path.resolve(DATA_DIR, 'studio-db.json');

function ensureDirs(): void {
  fs.mkdirSync(AUDIO_DIR, {recursive: true});
}

function defaultDatabase(): LocalDatabase {
  return {
    nextStudentId: 1,
    nextRecordingId: 1,
    adminPasswordHash: null,
    sessionSecret: null,
    mission: {
      title: 'Lesson 1. Introduce Yourself!',
      promptText:
        'Hello! My name is [Name]. I am in [Class]. My favorite food is pizza, and I love speaking English with Teacher Jini!',
      instructions:
        '또박또박 큰 목소리로 영어 문장을 읽어 보세요! 빈칸 [Name]에는 내 영어 이름을, [Class]에는 우리 반 이름을 넣어서 말해 주세요.',
      updatedAt: new Date().toISOString(),
    },
    students: [],
    recordings: [],
  };
}

function loadDb(): LocalDatabase {
  ensureDirs();
  if (!fs.existsSync(DB_FILE)) {
    const initial = defaultDatabase();
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as LocalDatabase;
    return parsed;
  } catch {
    const fallback = defaultDatabase();
    fs.writeFileSync(DB_FILE, JSON.stringify(fallback, null, 2), 'utf8');
    return fallback;
  }
}

function saveDb(db: LocalDatabase): void {
  ensureDirs();
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
}

const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32).toString('hex');

function getSigningSecret(db: LocalDatabase): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  if (db.sessionSecret) {
    return db.sessionSecret;
  }
  const generated = crypto.randomBytes(32).toString('hex') || EPHEMERAL_FALLBACK_KEY;
  db.sessionSecret = generated;
  saveDb(db);
  return generated;
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPasswordHash(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, hashHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return safeEqual(derived, hashHex);
}

function signToken(payload: AuthPayload, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string, secret: string): AuthPayload | null {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) {
    return null;
  }
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  if (!safeEqual(sig, expectedSig)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as AuthPayload;
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    if (parsed.role !== 'admin' && parsed.role !== 'student') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function readBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return null;
  }
  return header.slice(7).trim();
}

function normalizeLabel(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().replace(/\s+/g, ' ');
}

function isValidSecretCode(code: unknown): code is string {
  return typeof code === 'string' && /^\d{4}$/.test(code.trim());
}

function normalizeMimeType(mime: string): string {
  const lower = (mime || '').toLowerCase().split(';')[0].trim();
  if (lower.startsWith('audio/')) {
    return lower;
  }
  if (lower === 'video/webm') {
    return 'audio/webm';
  }
  return 'audio/webm';
}

function extensionForMime(mime: string): string {
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('mp4') || mime.includes('m4a')) return 'm4a';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  return 'webm';
}

function resolveSafeAudioPath(r2Key: string): string | null {
  const safeName = path.basename(r2Key);
  if (!safeName || safeName !== r2Key || safeName.includes('..')) {
    return null;
  }
  const resolved = path.resolve(AUDIO_DIR, safeName);
  if (!resolved.startsWith(AUDIO_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

async function startServer(): Promise<void> {
  ensureDirs();
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  // Handle multipart audio upload cleanly using Web Request FormData in Node 22
  app.post(
    '/api/recordings',
    express.raw({type: 'multipart/form-data', limit: '16mb'}),
    async (req: Request, res: Response) => {
      try {
        const contentType = req.headers['content-type'] || '';
        if (!contentType.includes('multipart/form-data')) {
          res.status(400).json({error: '올바른 녹음 파일 형식이 아니에요.'});
          return;
        }
        const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const webReq = new globalThis.Request('http://localhost/api/recordings', {
          method: 'POST',
          headers: {'content-type': contentType},
          body: new Uint8Array(rawBody),
        });
        const formData = await webReq.formData();

        const className = normalizeLabel(formData.get('className'));
        const studentName = normalizeLabel(formData.get('studentName'));
        const secretCodeRaw = formData.get('secretCode');
        const secretCode = typeof secretCodeRaw === 'string' ? secretCodeRaw.trim() : '';
        const durationSec = Math.max(0, Math.min(3600, Math.round(Number(formData.get('durationSec')) || 0)));
        const audioFile = formData.get('audio');

        if (!className || className.length > 40) {
          res.status(400).json({error: '반 이름을 정확히 입력해 주세요.'});
          return;
        }
        if (!studentName || studentName.length > 40) {
          res.status(400).json({error: '학생 이름을 정확히 입력해 주세요.'});
          return;
        }
        if (!isValidSecretCode(secretCode)) {
          res.status(400).json({error: '4자리 숫자 비밀코드를 입력해 주세요.'});
          return;
        }
        if (!(audioFile instanceof File) || audioFile.size === 0) {
          res.status(400).json({error: '녹음된 오디오 파일이 없어요.'});
          return;
        }
        if (audioFile.size > 15 * 1024 * 1024) {
          res.status(413).json({error: '녹음 파일 크기가 너무 커요 (최대 15MB).'});
          return;
        }

        const db = loadDb();
        let student = db.students.find(
          (s) =>
            s.className.toLowerCase() === className.toLowerCase() &&
            s.studentName.toLowerCase() === studentName.toLowerCase(),
        );

        let isNewStudent = false;
        if (student) {
          if (!safeEqual(student.secretCode, secretCode)) {
            res.status(403).json({
              error: '이미 등록된 친구 이름이에요! 처음 정한 4자리 비밀코드를 정확히 입력해 주세요.',
            });
            return;
          }
        } else {
          isNewStudent = true;
          student = {
            id: db.nextStudentId++,
            className,
            studentName,
            secretCode,
            createdAt: new Date().toISOString(),
          };
          db.students.push(student);
        }

        const mimeType = normalizeMimeType(audioFile.type);
        const ext = extensionForMime(mimeType);
        const r2Key = `rec_${student.id}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
        const safePath = resolveSafeAudioPath(r2Key);
        if (!safePath) {
          res.status(500).json({error: '파일 저장 경로 오류입니다.'});
          return;
        }

        const arrayBuf = await audioFile.arrayBuffer();
        fs.writeFileSync(safePath, Buffer.from(arrayBuf));

        const recording: RecordingRecord = {
          id: db.nextRecordingId++,
          studentId: student.id,
          missionTitle: db.mission.title,
          r2Key,
          mimeType,
          durationSec,
          feedback: '',
          feedbackUpdatedAt: null,
          createdAt: new Date().toISOString(),
        };
        db.recordings.push(recording);
        saveDb(db);

        const secret = getSigningSecret(db);
        const studentToken = signToken(
          {role: 'student', studentId: student.id, exp: Date.now() + 1000 * 60 * 60 * 4},
          secret,
        );

        res.status(201).json({
          ok: true,
          isNewStudent,
          studentToken,
          recording: {
            id: recording.id,
            missionTitle: recording.missionTitle,
            durationSec: recording.durationSec,
            createdAt: recording.createdAt,
          },
        });
      } catch (err) {
        console.error('Upload error:', err);
        res.status(500).json({error: '녹음 업로드 중 오류가 발생했어요.'});
      }
    },
  );

  app.use(express.json({limit: '1mb'}));

  app.get('/api/mission', (_req, res) => {
    const db = loadDb();
    res.json(db.mission);
  });

  app.post('/api/student/lookup', (req, res) => {
    const className = normalizeLabel(req.body?.className);
    const studentName = normalizeLabel(req.body?.studentName);
    const secretCode = typeof req.body?.secretCode === 'string' ? req.body.secretCode.trim() : '';

    if (!className || !studentName || !isValidSecretCode(secretCode)) {
      res.status(400).json({error: '반, 이름, 4자리 숫자 비밀코드를 모두 입력해 주세요.'});
      return;
    }

    const db = loadDb();
    const student = db.students.find(
      (s) =>
        s.className.toLowerCase() === className.toLowerCase() &&
        s.studentName.toLowerCase() === studentName.toLowerCase(),
    );

    if (!student || !safeEqual(student.secretCode, secretCode)) {
      res.status(401).json({error: '반, 이름 또는 4자리 비밀코드가 일치하지 않아요.'});
      return;
    }

    const secret = getSigningSecret(db);
    const token = signToken(
      {role: 'student', studentId: student.id, exp: Date.now() + 1000 * 60 * 60 * 4},
      secret,
    );

    const recordings = db.recordings
      .filter((r) => r.studentId === student.id)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((r) => ({
        id: r.id,
        missionTitle: r.missionTitle,
        mimeType: r.mimeType,
        durationSec: r.durationSec,
        feedback: r.feedback,
        feedbackUpdatedAt: r.feedbackUpdatedAt,
        createdAt: r.createdAt,
      }));

    res.json({
      token,
      student: {
        id: student.id,
        className: student.className,
        studentName: student.studentName,
      },
      recordings,
    });
  });

  app.get('/api/audio/:id', (req, res) => {
    const db = loadDb();
    const secret = getSigningSecret(db);
    const tokenStr = readBearerToken(req);
    const auth = tokenStr ? verifyToken(tokenStr, secret) : null;
    if (!auth) {
      res.status(401).json({error: '인증이 필요합니다.'});
      return;
    }

    const recId = Number(req.params.id);
    const recording = db.recordings.find((r) => r.id === recId);
    if (!recording) {
      res.status(404).json({error: '녹음 파일을 찾을 수 없습니다.'});
      return;
    }

    if (auth.role === 'student' && auth.studentId !== recording.studentId) {
      res.status(403).json({error: '본인의 녹음만 들을 수 있습니다.'});
      return;
    }

    const filePath = resolveSafeAudioPath(recording.r2Key);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({error: '저장된 오디오 파일이 없습니다.'});
      return;
    }

    const student = db.students.find((s) => s.id === recording.studentId);
    const ext = extensionForMime(recording.mimeType);
    const datePart = recording.createdAt.slice(0, 10);
    const rawFilename = `${student?.className || 'class'}_${student?.studentName || 'student'}_${datePart}.${ext}`;
    const encodedFilename = encodeURIComponent(rawFilename);

    res.setHeader('Content-Type', recording.mimeType);
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodedFilename}`);
    }
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(filePath).pipe(res);
  });

  app.get('/api/admin/status', (_req, res) => {
    const db = loadDb();
    const envPw = process.env.ADMIN_PASSWORD?.trim();
    const configured = Boolean(envPw) || Boolean(db.adminPasswordHash);
    res.json({configured});
  });

  app.post('/api/admin/setup', (req, res) => {
    const db = loadDb();
    const envPw = process.env.ADMIN_PASSWORD?.trim();
    if (envPw || db.adminPasswordHash) {
      res.status(409).json({error: '이미 관리자 비밀번호가 설정되어 있습니다.'});
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    if (password.length < 4 || password.length > 64) {
      res.status(400).json({error: '비밀번호는 4자 이상 64자 이하로 입력해 주세요.'});
      return;
    }

    db.adminPasswordHash = hashPassword(password);
    saveDb(db);

    const secret = getSigningSecret(db);
    const token = signToken({role: 'admin', exp: Date.now() + 1000 * 60 * 60 * 12}, secret);
    res.json({token});
  });

  app.post('/api/admin/login', (req, res) => {
    const db = loadDb();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const envPw = process.env.ADMIN_PASSWORD?.trim();

    let valid = false;
    if (envPw) {
      valid = safeEqual(password, envPw);
    } else if (db.adminPasswordHash) {
      valid = verifyPasswordHash(password, db.adminPasswordHash);
    } else {
      res.status(400).json({error: '먼저 관리자 비밀번호를 설정해 주세요.'});
      return;
    }

    if (!valid) {
      res.status(401).json({error: '선생님 비밀번호가 일치하지 않습니다.'});
      return;
    }

    const secret = getSigningSecret(db);
    const token = signToken({role: 'admin', exp: Date.now() + 1000 * 60 * 60 * 12}, secret);
    res.json({token});
  });

  function requireAdmin(req: Request, res: Response): LocalDatabase | null {
    const db = loadDb();
    const secret = getSigningSecret(db);
    const tokenStr = readBearerToken(req);
    const auth = tokenStr ? verifyToken(tokenStr, secret) : null;
    if (!auth || auth.role !== 'admin') {
      res.status(401).json({error: '선생님 관리자 인증이 필요합니다.'});
      return null;
    }
    return db;
  }

  app.put('/api/admin/mission', (req, res) => {
    const db = requireAdmin(req, res);
    if (!db) return;

    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const promptText = typeof req.body?.promptText === 'string' ? req.body.promptText.trim() : '';
    const instructions = typeof req.body?.instructions === 'string' ? req.body.instructions.trim() : '';

    if (!title || !promptText) {
      res.status(400).json({error: '미션 제목과 영어 지문은 비워둘 수 없습니다.'});
      return;
    }

    db.mission = {
      title: title.slice(0, 120),
      promptText: promptText.slice(0, 2000),
      instructions: instructions.slice(0, 1000),
      updatedAt: new Date().toISOString(),
    };
    saveDb(db);
    res.json(db.mission);
  });

  app.get('/api/admin/recordings', (req, res) => {
    const db = requireAdmin(req, res);
    if (!db) return;

    const classFilter = normalizeLabel(req.query.className);
    const studentMap = new Map(db.students.map((s) => [s.id, s]));

    const items = db.recordings
      .map((r) => {
        const student = studentMap.get(r.studentId);
        return {
          id: r.id,
          studentId: r.studentId,
          className: student?.className || '',
          studentName: student?.studentName || '',
          missionTitle: r.missionTitle,
          mimeType: r.mimeType,
          durationSec: r.durationSec,
          feedback: r.feedback,
          feedbackUpdatedAt: r.feedbackUpdatedAt,
          createdAt: r.createdAt,
        };
      })
      .filter((item) => !classFilter || item.className.toLowerCase() === classFilter.toLowerCase())
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    res.json({recordings: items});
  });

  app.patch('/api/admin/recordings/:id/feedback', (req, res) => {
    const db = requireAdmin(req, res);
    if (!db) return;

    const recId = Number(req.params.id);
    const recording = db.recordings.find((r) => r.id === recId);
    if (!recording) {
      res.status(404).json({error: '녹음을 찾을 수 없습니다.'});
      return;
    }

    const feedback = typeof req.body?.feedback === 'string' ? req.body.feedback.trim().slice(0, 1500) : '';
    recording.feedback = feedback;
    recording.feedbackUpdatedAt = new Date().toISOString();
    saveDb(db);

    res.json({
      id: recording.id,
      feedback: recording.feedback,
      feedbackUpdatedAt: recording.feedbackUpdatedAt,
    });
  });

  app.delete('/api/admin/recordings/:id', (req, res) => {
    const db = requireAdmin(req, res);
    if (!db) return;

    const recId = Number(req.params.id);
    const idx = db.recordings.findIndex((r) => r.id === recId);
    if (idx === -1) {
      res.status(404).json({error: '녹음을 찾을 수 없습니다.'});
      return;
    }

    const [removed] = db.recordings.splice(idx, 1);
    const filePath = resolveSafeAudioPath(removed.r2Key);
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    saveDb(db);
    res.json({ok: true});
  });

  app.get('/api/admin/students', (req, res) => {
    const db = requireAdmin(req, res);
    if (!db) return;

    const counts = new Map<number, number>();
    for (const rec of db.recordings) {
      counts.set(rec.studentId, (counts.get(rec.studentId) || 0) + 1);
    }

    const students = [...db.students]
      .sort((a, b) => a.className.localeCompare(b.className) || a.studentName.localeCompare(b.studentName))
      .map((s) => ({
        id: s.id,
        className: s.className,
        studentName: s.studentName,
        secretCode: s.secretCode,
        recordingCount: counts.get(s.id) || 0,
        createdAt: s.createdAt,
      }));

    res.json({students});
  });

  app.post('/api/admin/students', (req, res) => {
    const db = requireAdmin(req, res);
    if (!db) return;

    const className = normalizeLabel(req.body?.className);
    const studentName = normalizeLabel(req.body?.studentName);
    const secretCode = typeof req.body?.secretCode === 'string' ? req.body.secretCode.trim() : '';

    if (!className || !studentName || !isValidSecretCode(secretCode)) {
      res.status(400).json({error: '반, 이름, 4자리 숫자 비밀코드를 정확히 입력해 주세요.'});
      return;
    }

    const duplicate = db.students.find(
      (s) =>
        s.className.toLowerCase() === className.toLowerCase() &&
        s.studentName.toLowerCase() === studentName.toLowerCase(),
    );
    if (duplicate) {
      res.status(409).json({error: '같은 반에 동일한 이름의 학생이 이미 등록되어 있습니다.'});
      return;
    }

    const student: StudentRecord = {
      id: db.nextStudentId++,
      className,
      studentName,
      secretCode,
      createdAt: new Date().toISOString(),
    };
    db.students.push(student);
    saveDb(db);

    res.status(201).json({
      student: {
        ...student,
        recordingCount: 0,
      },
    });
  });

  app.patch('/api/admin/students/:id', (req, res) => {
    const db = requireAdmin(req, res);
    if (!db) return;

    const studentId = Number(req.params.id);
    const student = db.students.find((s) => s.id === studentId);
    if (!student) {
      res.status(404).json({error: '학생을 찾을 수 없습니다.'});
      return;
    }

    const className = normalizeLabel(req.body?.className ?? student.className);
    const studentName = normalizeLabel(req.body?.studentName ?? student.studentName);
    const secretCode =
      typeof req.body?.secretCode === 'string' ? req.body.secretCode.trim() : student.secretCode;

    if (!className || !studentName || !isValidSecretCode(secretCode)) {
      res.status(400).json({error: '반, 이름, 4자리 숫자 비밀코드를 정확히 입력해 주세요.'});
      return;
    }

    const conflict = db.students.find(
      (s) =>
        s.id !== studentId &&
        s.className.toLowerCase() === className.toLowerCase() &&
        s.studentName.toLowerCase() === studentName.toLowerCase(),
    );
    if (conflict) {
      res.status(409).json({error: '같은 반에 동일한 이름의 학생이 이미 있습니다.'});
      return;
    }

    student.className = className;
    student.studentName = studentName;
    student.secretCode = secretCode;
    saveDb(db);

    res.json({student});
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Jini English Speaking Studio server listening on http://localhost:${PORT}`);
  });
}

startServer();
