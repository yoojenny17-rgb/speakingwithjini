-- Jini English Speaking Studio - Cloudflare D1 Schema
-- Run this SQL in Cloudflare Dashboard -> D1 -> Console (or via wrangler d1 execute)

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS missions (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  title TEXT NOT NULL,
  prompt_text TEXT NOT NULL,
  instructions TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO missions (id, title, prompt_text, instructions)
VALUES (
  1,
  'Lesson 1. Introduce Yourself!',
  'Hello! My name is [Name]. I am in [Class]. My favorite food is pizza, and I love speaking English with Teacher Jini!',
  '또박또박 큰 목소리로 영어 문장을 읽어 보세요! 빈칸 [Name]에는 내 영어 이름을, [Class]에는 우리 반 이름을 넣어서 말해 주세요.'
);

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_name TEXT NOT NULL,
  student_name TEXT NOT NULL,
  secret_code TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(class_name, student_name)
);

CREATE TABLE IF NOT EXISTS recordings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  mission_title TEXT NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL DEFAULT 'audio/webm',
  duration_sec INTEGER NOT NULL DEFAULT 0,
  feedback TEXT NOT NULL DEFAULT '',
  feedback_updated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_recordings_student_id ON recordings(student_id);
CREATE INDEX IF NOT EXISTS idx_students_lookup ON students(class_name, student_name);
