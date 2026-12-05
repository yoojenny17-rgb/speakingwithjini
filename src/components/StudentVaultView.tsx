import {useEffect, useState, type FormEvent} from 'react';
import {Lock, LogOut, MessageSquareHeart, RefreshCw, Search} from 'lucide-react';
import type {StudentProfile, StudentRecording} from '../types/studio';
import {formatDuration, formatKoreanDate} from '../utils/audio';
import {SecureAudioPlayer} from './SecureAudioPlayer';

const BEAR_MASCOT_SRC = '/src/assets/images/mascot_retro_cassette_1796450109317.jpg';

interface StudentVaultViewProps {
  prefill?: {className: string; studentName: string; secretCode: string} | null;
  onClearPrefill: () => void;
}

export function StudentVaultView({prefill, onClearPrefill}: StudentVaultViewProps) {
  const [className, setClassName] = useState(prefill?.className || '');
  const [studentName, setStudentName] = useState(prefill?.studentName || '');
  const [secretCode, setSecretCode] = useState(prefill?.secretCode || '');

  const [token, setToken] = useState<string | null>(null);
  const [student, setStudent] = useState<StudentProfile | null>(null);
  const [recordings, setRecordings] = useState<StudentRecording[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [bearImgError, setBearImgError] = useState(false);

  async function lookupRecordings(cName: string, sName: string, sCode: string) {
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/student/lookup', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          className: cName.trim(),
          studentName: sName.trim(),
          secretCode: sCode.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        token?: string;
        student?: StudentProfile;
        recordings?: StudentRecording[];
        error?: string;
      };
      if (!res.ok || !data.token || !data.student) {
        setError(data.error || '정보를 확인할 수 없어요. 반, 이름, 비밀코드를 다시 확인해 주세요.');
        return;
      }
      setToken(data.token);
      setStudent(data.student);
      setRecordings(data.recordings || []);
    } catch {
      setError('서버와 연결할 수 없어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (prefill && prefill.className && prefill.studentName && /^\d{4}$/.test(prefill.secretCode)) {
      setClassName(prefill.className);
      setStudentName(prefill.studentName);
      setSecretCode(prefill.secretCode);
      void lookupRecordings(prefill.className, prefill.studentName, prefill.secretCode);
      onClearPrefill();
    }
  }, [prefill]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!className.trim() || !studentName.trim()) {
      setError('반과 이름을 모두 입력해 주세요.');
      return;
    }
    if (!/^\d{4}$/.test(secretCode.trim())) {
      setError('4자리 숫자 비밀코드를 입력해 주세요.');
      return;
    }
    void lookupRecordings(className, studentName, secretCode);
  }

  function handleSignOut() {
    setToken(null);
    setStudent(null);
    setRecordings([]);
    setSecretCode('');
    setError('');
  }

  if (!token || !student) {
    return (
      <section className="retro-card rounded-3xl p-6 sm:p-10 bg-[#FFFDF8] max-w-3xl mx-auto">
        <div className="grid grid-cols-1 md:grid-cols-[190px_1fr] gap-8 items-center">
          <div className="mx-auto md:mx-0 w-44 h-44 rounded-2xl border-2 border-[#593D36] bg-[#FFF8EC] overflow-hidden flex items-center justify-center shrink-0">
            {!bearImgError ? (
              <img
                src={BEAR_MASCOT_SRC}
                alt="카세트 테이프를 듣는 귀여운 곰돌이 마스코트"
                referrerPolicy="no-referrer"
                onError={() => setBearImgError(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <Lock className="w-12 h-12 text-[#EC6691]" />
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-bold text-[#7C5E56]">
                <Lock className="w-3.5 h-3.5 text-[#EC6691]" />
                <span>프라이버시 보호 녹음함</span>
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#4A322C]">
                내 녹음 &amp; 피드백 보기
              </h1>
              <p className="text-sm text-[#7C5E56]">
                내 반, 이름, 4자리 비밀코드를 입력하면 오직 내 목소리와 Jini 선생님의 피드백만 안전하게 볼 수 있어요.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#4A322C]">반 (Class)</span>
                <input
                  type="text"
                  value={className}
                  onChange={(e) => setClassName(e.target.value)}
                  placeholder="예: 3반"
                  maxLength={40}
                  className="w-full bg-[#FFF8EC] border-2 border-[#593D36] rounded-xl px-3.5 py-2.5 text-sm font-medium text-[#4A322C] focus:outline-none focus:ring-2 focus:ring-[#EC6691]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#4A322C]">이름 (Name)</span>
                <input
                  type="text"
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  placeholder="예: 김민준"
                  maxLength={40}
                  className="w-full bg-[#FFF8EC] border-2 border-[#593D36] rounded-xl px-3.5 py-2.5 text-sm font-medium text-[#4A322C] focus:outline-none focus:ring-2 focus:ring-[#EC6691]"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#4A322C]">4자리 비밀코드</span>
              <input
                type="password"
                inputMode="numeric"
                pattern="\d{4}"
                maxLength={4}
                value={secretCode}
                onChange={(e) => setSecretCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="숫자 4자리 입력"
                className="w-full bg-[#FFF8EC] border-2 border-[#593D36] rounded-xl px-3.5 py-2.5 text-base font-mono tabular-nums tracking-widest text-[#4A322C] focus:outline-none focus:ring-2 focus:ring-[#EC6691]"
              />
            </label>

            {error && (
              <div
                role="alert"
                className="bg-[#FEE2E2] border-2 border-[#9B2C2C] text-[#742A2A] rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-bold"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="retro-btn w-full min-h-[52px] bg-[#EC6691] hover:bg-[#E15381] text-white font-display text-lg font-bold px-6 py-3 rounded-2xl inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Search className="w-5 h-5" />
              <span>{loading ? '확인 중...' : '내 녹음함 열기'}</span>
            </button>
          </form>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <div className="retro-card rounded-3xl p-6 bg-[#FFE6EE] flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold text-[#7C5E56]">
            {student.className} · 본인 확인 완료
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#4A322C]">
            {student.studentName} 친구의 녹음함
          </h1>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void lookupRecordings(student.className, student.studentName, secretCode)}
            disabled={loading}
            className="retro-btn bg-[#FFFDF8] text-[#4A322C] font-bold text-sm px-4 py-2.5 rounded-xl inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>새로고침</span>
          </button>

          <button
            type="button"
            onClick={handleSignOut}
            className="retro-btn bg-[#FFF8EC] text-[#4A322C] font-bold text-sm px-4 py-2.5 rounded-xl inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>닫기</span>
          </button>
        </div>
      </div>

      {recordings.length === 0 ? (
        <div className="retro-card rounded-3xl p-10 text-center bg-[#FFFDF8] space-y-2">
          <p className="font-display text-xl font-bold text-[#4A322C]">
            아직 제출한 녹음이 없어요!
          </p>
          <p className="text-sm text-[#7C5E56]">
            위쪽 [녹음 스튜디오] 탭에서 오늘의 스피킹 미션을 녹음하고 제출해 보세요.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {recordings.map((rec) => (
            <article key={rec.id} className="retro-card rounded-3xl p-6 bg-[#FFFDF8] space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-display text-xl font-bold text-[#4A322C]">
                  {rec.missionTitle}
                </h2>
                <div className="flex items-center gap-2 text-xs font-medium text-[#7C5E56] font-mono tabular-nums">
                  <span>{formatKoreanDate(rec.createdAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatDuration(rec.durationSec)}</span>
                </div>
              </div>

              <SecureAudioPlayer
                recordingId={rec.id}
                token={token}
                downloadName={`${student.className}_${student.studentName}_${rec.createdAt.slice(0, 10)}`}
              />

              <div className="bg-[#FFF3CC] border-2 border-[#593D36] rounded-2xl p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-bold text-[#4A322C]">
                  <MessageSquareHeart className="w-4 h-4 text-[#CC4973]" />
                  <span>Teacher Jini 피드백</span>
                </div>
                {rec.feedback ? (
                  <p className="text-sm sm:text-base text-[#4A322C] whitespace-pre-wrap leading-relaxed">
                    {rec.feedback}
                  </p>
                ) : (
                  <p className="text-sm text-[#7C5E56]">
                    Jini 선생님이 곧 따뜻한 피드백을 적어주실 거예요!
                  </p>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
