import {useEffect, useMemo, useState, type FormEvent} from 'react';
import {
  BookOpen,
  Check,
  KeyRound,
  Lock,
  LogOut,
  MessageSquare,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Users,
} from 'lucide-react';
import type {AdminRecording, AdminStudent, Mission} from '../types/studio';
import {formatDuration, formatKoreanDate} from '../utils/audio';
import {SecureAudioPlayer} from './SecureAudioPlayer';

type AdminTab = 'recordings' | 'mission' | 'students';

interface TeacherAdminViewProps {
  mission: Mission | null;
  onMissionUpdated: (mission: Mission) => void;
  onExitAdmin: () => void;
}

export function TeacherAdminView({
  mission,
  onMissionUpdated,
  onExitAdmin,
}: TeacherAdminViewProps) {
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [passwordInput, setPasswordInput] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState('');

  const [activeTab, setActiveTab] = useState<AdminTab>('recordings');

  // Mission editor state
  const [missionTitle, setMissionTitle] = useState(mission?.title || '');
  const [promptText, setPromptText] = useState(mission?.promptText || '');
  const [instructions, setInstructions] = useState(mission?.instructions || '');
  const [savingMission, setSavingMission] = useState(false);
  const [missionNotice, setMissionNotice] = useState('');

  // Recordings management state
  const [recordings, setRecordings] = useState<AdminRecording[]>([]);
  const [loadingRecordings, setLoadingRecordings] = useState(false);
  const [classFilter, setClassFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [feedbackDrafts, setFeedbackDrafts] = useState<Record<number, string>>({});
  const [savingFeedbackId, setSavingFeedbackId] = useState<number | null>(null);
  const [savedFeedbackId, setSavedFeedbackId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  // Students management state
  const [students, setStudents] = useState<AdminStudent[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [newClass, setNewClass] = useState('');
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [studentError, setStudentError] = useState('');
  const [editingStudentId, setEditingStudentId] = useState<number | null>(null);
  const [editClass, setEditClass] = useState('');
  const [editName, setEditName] = useState('');
  const [editCode, setEditCode] = useState('');

  useEffect(() => {
    if (mission) {
      setMissionTitle(mission.title);
      setPromptText(mission.promptText);
      setInstructions(mission.instructions);
    }
  }, [mission]);

  useEffect(() => {
    let active = true;
    fetch('/api/admin/status')
      .then((r) => r.json())
      .then((data: {configured?: boolean}) => {
        if (active) setConfigured(Boolean(data.configured));
      })
      .catch(() => {
        if (active) setConfigured(true);
      });
    return () => {
      active = false;
    };
  }, []);

  async function fetchAllAdminData(token: string) {
    setLoadingRecordings(true);
    setLoadingStudents(true);
    try {
      const [recRes, stuRes] = await Promise.all([
        fetch('/api/admin/recordings', {
          headers: {Authorization: `Bearer ${token}`},
        }),
        fetch('/api/admin/students', {
          headers: {Authorization: `Bearer ${token}`},
        }),
      ]);

      if (recRes.ok) {
        const recData = (await recRes.json()) as {recordings: AdminRecording[]};
        setRecordings(recData.recordings || []);
        const drafts: Record<number, string> = {};
        for (const r of recData.recordings || []) {
          drafts[r.id] = r.feedback || '';
        }
        setFeedbackDrafts(drafts);
      }

      if (stuRes.ok) {
        const stuData = (await stuRes.json()) as {students: AdminStudent[]};
        setStudents(stuData.students || []);
      }
    } finally {
      setLoadingRecordings(false);
      setLoadingStudents(false);
    }
  }

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault();
    setAuthError('');
    if (!passwordInput.trim()) {
      setAuthError('비밀번호를 입력해 주세요.');
      return;
    }

    setAuthLoading(true);
    try {
      const endpoint = configured === false ? '/api/admin/setup' : '/api/admin/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({password: passwordInput}),
      });
      const data = (await res.json().catch(() => ({}))) as {token?: string; error?: string};
      if (!res.ok || !data.token) {
        setAuthError(data.error || '인증에 실패했습니다.');
        return;
      }

      setAdminToken(data.token);
      setConfigured(true);
      setPasswordInput('');
      await fetchAllAdminData(data.token);
    } catch {
      setAuthError('서버와 연결할 수 없습니다.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleSaveMission(e: FormEvent) {
    e.preventDefault();
    if (!adminToken) return;
    setMissionNotice('');
    setSavingMission(true);
    try {
      const res = await fetch('/api/admin/mission', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          title: missionTitle.trim(),
          promptText: promptText.trim(),
          instructions: instructions.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Mission & {error?: string};
      if (!res.ok) {
        setMissionNotice(data.error || '저장에 실패했습니다.');
        return;
      }
      onMissionUpdated(data);
      setMissionNotice('오늘의 스피킹 미션이 학생 첫 화면에 즉시 반영되었어요!');
    } finally {
      setSavingMission(false);
    }
  }

  async function handleSaveFeedback(recId: number) {
    if (!adminToken) return;
    setSavingFeedbackId(recId);
    try {
      const text = feedbackDrafts[recId] ?? '';
      const res = await fetch(`/api/admin/recordings/${recId}/feedback`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({feedback: text}),
      });
      if (res.ok) {
        const updated = (await res.json()) as {feedback: string; feedbackUpdatedAt: string};
        setRecordings((prev) =>
          prev.map((r) =>
            r.id === recId
              ? {
                  ...r,
                  feedback: updated.feedback,
                  feedbackUpdatedAt: updated.feedbackUpdatedAt,
                }
              : r,
          ),
        );
        setSavedFeedbackId(recId);
        setTimeout(() => setSavedFeedbackId((curr) => (curr === recId ? null : curr)), 2200);
      }
    } finally {
      setSavingFeedbackId(null);
    }
  }

  async function handleDeleteRecording(recId: number) {
    if (!adminToken) return;
    const res = await fetch(`/api/admin/recordings/${recId}`, {
      method: 'DELETE',
      headers: {Authorization: `Bearer ${adminToken}`},
    });
    if (res.ok) {
      setRecordings((prev) => prev.filter((r) => r.id !== recId));
      setConfirmDeleteId(null);
      await fetchAllAdminData(adminToken);
    }
  }

  async function handleCreateStudent(e: FormEvent) {
    e.preventDefault();
    if (!adminToken) return;
    setStudentError('');
    const res = await fetch('/api/admin/students', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        className: newClass.trim(),
        studentName: newName.trim(),
        secretCode: newCode.trim(),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      student?: AdminStudent;
      error?: string;
    };
    if (!res.ok || !data.student) {
      setStudentError(data.error || '학생 등록에 실패했습니다.');
      return;
    }
    setNewClass('');
    setNewName('');
    setNewCode('');
    await fetchAllAdminData(adminToken);
  }

  async function handleSaveStudentEdit(studentId: number) {
    if (!adminToken) return;
    setStudentError('');
    const res = await fetch(`/api/admin/students/${studentId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        className: editClass.trim(),
        studentName: editName.trim(),
        secretCode: editCode.trim(),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {error?: string};
    if (!res.ok) {
      setStudentError(data.error || '학생 정보 수정에 실패했습니다.');
      return;
    }
    setEditingStudentId(null);
    await fetchAllAdminData(adminToken);
  }

  const classOptions = useMemo(() => {
    const set = new Set<string>();
    recordings.forEach((r) => {
      if (r.className) set.add(r.className);
    });
    students.forEach((s) => {
      if (s.className) set.add(s.className);
    });
    return Array.from(set).sort();
  }, [recordings, students]);

  const filteredRecordings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return recordings.filter((r) => {
      if (classFilter !== 'ALL' && r.className !== classFilter) return false;
      if (q && !r.studentName.toLowerCase().includes(q) && !r.className.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [recordings, classFilter, searchQuery]);

  if (!adminToken) {
    return (
      <section className="retro-card rounded-3xl p-8 bg-[#FFFDF8] max-w-md mx-auto space-y-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-bold text-[#7C5E56]">
            <Lock className="w-3.5 h-3.5 text-[#EC6691]" />
            <span>Teacher Jini Admin</span>
          </div>
          <h1 className="font-display text-2xl font-bold text-[#4A322C]">
            {configured === false ? '선생님 첫 접속 비밀번호 설정' : '선생님 관리자 로그인'}
          </h1>
          <p className="text-sm text-[#7C5E56]">
            {configured === false
              ? '아직 관리자 비밀번호가 설정되지 않았어요. 지금 사용할 선생님 비밀번호를 설정해 주세요.'
              : '미션 수정, 전체 학생 녹음 청취 및 피드백 관리를 위해 비밀번호를 입력해 주세요.'}
          </p>
        </div>

        <form onSubmit={handleAuthSubmit} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-bold text-[#4A322C]">
              {configured === false ? '새 관리자 비밀번호 (4자 이상)' : '관리자 비밀번호'}
            </span>
            <input
              type="password"
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              placeholder="비밀번호 입력"
              className="w-full bg-[#FFF8EC] border-2 border-[#593D36] rounded-xl px-4 py-3 text-base text-[#4A322C] focus:outline-none focus:ring-2 focus:ring-[#EC6691]"
            />
          </label>

          {authError && (
            <div
              role="alert"
              className="bg-[#FEE2E2] border-2 border-[#9B2C2C] text-[#742A2A] rounded-xl px-3.5 py-2.5 text-sm font-bold"
            >
              {authError}
            </div>
          )}

          <div className="flex items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={authLoading || configured === null}
              className="retro-btn flex-1 bg-[#EC6691] hover:bg-[#E15381] text-white font-display font-bold text-base px-5 py-3 rounded-xl whitespace-nowrap cursor-pointer"
            >
              {authLoading
                ? '확인 중...'
                : configured === false
                  ? '비밀번호 설정 후 입장'
                  : '관리자 모드 입장'}
            </button>

            <button
              type="button"
              onClick={onExitAdmin}
              className="retro-btn bg-[#FFF8EC] text-[#4A322C] font-bold text-sm px-4 py-3 rounded-xl whitespace-nowrap cursor-pointer"
            >
              돌아가기
            </button>
          </div>
        </form>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {/* Admin Header */}
      <div className="retro-card rounded-3xl p-6 bg-[#FFE6EE] flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold text-[#7C5E56]">
            Teacher Jini Admin · 전체 녹음 {recordings.length}건 · 등록 학생 {students.length}명
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#4A322C]">
            선생님 관리 스튜디오
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void fetchAllAdminData(adminToken)}
            disabled={loadingRecordings || loadingStudents}
            className="retro-btn bg-[#FFFDF8] text-[#4A322C] font-bold text-sm px-4 py-2.5 rounded-xl inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw
              className={`w-4 h-4 ${loadingRecordings || loadingStudents ? 'animate-spin' : ''}`}
            />
            <span>새로고침</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setAdminToken(null);
              onExitAdmin();
            }}
            className="retro-btn bg-[#4A322C] text-[#FFF8EC] font-bold text-sm px-4 py-2.5 rounded-xl inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>관리자 나가기</span>
          </button>
        </div>
      </div>

      {/* Admin Sub-tabs */}
      <div className="flex flex-wrap items-center gap-2 p-1.5 bg-[#FFE6EE] border-2 border-[#593D36] rounded-2xl w-fit">
        <button
          type="button"
          onClick={() => setActiveTab('recordings')}
          className={`px-4 py-2.5 rounded-xl text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors ${
            activeTab === 'recordings'
              ? 'bg-[#FFFDF8] text-[#4A322C] border-2 border-[#593D36]'
              : 'text-[#7C5E56] hover:text-[#4A322C]'
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          <span>학생 녹음 &amp; 피드백 쓰기</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('mission')}
          className={`px-4 py-2.5 rounded-xl text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors ${
            activeTab === 'mission'
              ? 'bg-[#FFFDF8] text-[#4A322C] border-2 border-[#593D36]'
              : 'text-[#7C5E56] hover:text-[#4A322C]'
          }`}
        >
          <BookOpen className="w-4 h-4" />
          <span>읽을 문장(미션) 직접 입력</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('students')}
          className={`px-4 py-2.5 rounded-xl text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors ${
            activeTab === 'students'
              ? 'bg-[#FFFDF8] text-[#4A322C] border-2 border-[#593D36]'
              : 'text-[#7C5E56] hover:text-[#4A322C]'
          }`}
        >
          <KeyRound className="w-4 h-4" />
          <span>학생 4자리 코드 관리</span>
        </button>
      </div>

      {/* Tab 1: Recordings & Feedback */}
      {activeTab === 'recordings' && (
        <div className="space-y-4">
          <div className="retro-card rounded-2xl p-4 bg-[#FFF3CC] flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-[#7C5E56]">현재 학생 첫 화면에 보이는 읽을 문장</p>
              <p className="text-sm font-bold text-[#4A322C] truncate">
                {mission?.title}: “{mission?.promptText}”
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('mission')}
              className="retro-btn bg-[#FFFDF8] text-[#4A322C] text-xs font-bold px-3.5 py-2 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#EC6691]" />
              <span>읽을 문장 수정하기</span>
            </button>
          </div>

          <div className="retro-card rounded-2xl p-4 bg-[#FFFDF8] flex flex-wrap items-center gap-3">
            <select
              aria-label="반 필터"
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="bg-[#FFF8EC] border-2 border-[#593D36] rounded-xl px-3.5 py-2 text-sm font-bold text-[#4A322C]"
            >
              <option value="ALL">전체 반 ({recordings.length})</option>
              {classOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="학생 이름 검색..."
              className="flex-1 min-w-[180px] bg-[#FFF8EC] border-2 border-[#593D36] rounded-xl px-3.5 py-2 text-sm text-[#4A322C] focus:outline-none focus:ring-2 focus:ring-[#EC6691]"
            />
          </div>

          {filteredRecordings.length === 0 ? (
            <div className="retro-card rounded-3xl p-10 text-center bg-[#FFFDF8] text-[#7C5E56]">
              조건에 맞는 학생 녹음이 아직 없습니다.
            </div>
          ) : (
            <div className="space-y-4">
              {filteredRecordings.map((rec) => (
                <article
                  key={rec.id}
                  className="retro-card rounded-3xl p-6 bg-[#FFFDF8] grid grid-cols-1 lg:grid-cols-[1.1fr_1fr] gap-6"
                >
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <h3 className="font-display text-xl font-bold text-[#4A322C]">
                          {rec.className} · {rec.studentName}
                        </h3>
                        <p className="text-xs font-medium text-[#7C5E56] font-mono tabular-nums mt-0.5">
                          {rec.missionTitle} · {formatKoreanDate(rec.createdAt)} ·{' '}
                          {formatDuration(rec.durationSec)}
                        </p>
                      </div>

                      {confirmDeleteId === rec.id ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleDeleteRecording(rec.id)}
                            className="bg-[#C53030] text-white text-xs font-bold px-3 py-1.5 rounded-lg cursor-pointer whitespace-nowrap"
                          >
                            정말 삭제
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="bg-[#FFF8EC] border border-[#593D36] text-[#4A322C] text-xs font-bold px-3 py-1.5 rounded-lg cursor-pointer whitespace-nowrap"
                          >
                            취소
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(rec.id)}
                          aria-label="녹음 삭제"
                          className="text-xs font-bold text-[#7C5E56] hover:text-[#C53030] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>삭제</span>
                        </button>
                      )}
                    </div>

                    <SecureAudioPlayer
                      recordingId={rec.id}
                      token={adminToken}
                      downloadName={`${rec.className}_${rec.studentName}_${rec.createdAt.slice(0, 10)}`}
                    />
                  </div>

                  <div className="bg-[#FFF8EC] border-2 border-[#593D36] rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-[#4A322C]">
                        Teacher Jini 피드백 메모
                      </span>
                      {savedFeedbackId === rec.id && (
                        <span className="text-xs font-bold text-[#2F7D63] inline-flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" />
                          저장 완료 (즉시 반영됨)
                        </span>
                      )}
                    </div>

                    <textarea
                      rows={3}
                      value={feedbackDrafts[rec.id] ?? ''}
                      onChange={(e) =>
                        setFeedbackDrafts((prev) => ({...prev, [rec.id]: e.target.value}))
                      }
                      placeholder="발음 칭찬, 교정 포인트, 따뜻한 응원 메시지를 적어주세요..."
                      className="w-full bg-[#FFFDF8] border-2 border-[#593D36] rounded-xl p-3 text-sm text-[#4A322C] focus:outline-none focus:ring-2 focus:ring-[#EC6691]"
                    />

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => void handleSaveFeedback(rec.id)}
                        disabled={savingFeedbackId === rec.id}
                        className="retro-btn bg-[#EC6691] hover:bg-[#E15381] text-white font-bold text-sm px-4 py-2 rounded-xl inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                      >
                        <Save className="w-4 h-4" />
                        <span>{savingFeedbackId === rec.id ? '저장 중...' : '피드백 저장'}</span>
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Mission Editor */}
      {activeTab === 'mission' && (
        <form
          onSubmit={handleSaveMission}
          className="retro-card rounded-3xl p-6 sm:p-8 bg-[#FFFDF8] space-y-5"
        >
          <div className="space-y-1">
            <h2 className="font-display text-2xl font-bold text-[#4A322C]">
              오늘의 스피킹 미션 편집기
            </h2>
            <p className="text-sm text-[#7C5E56]">
              저장 버튼을 누르면 학생들이 링크를 열자마자 보는 첫 화면에 즉시 반영됩니다.
            </p>
          </div>

          <label className="block space-y-1.5">
            <span className="text-sm font-bold text-[#4A322C]">미션 제목</span>
            <input
              type="text"
              value={missionTitle}
              onChange={(e) => setMissionTitle(e.target.value)}
              placeholder="예: Lesson 2. My Favorite Season"
              className="w-full bg-[#FFF8EC] border-2 border-[#593D36] rounded-xl px-4 py-3 text-base font-medium text-[#4A322C] focus:outline-none focus:ring-2 focus:ring-[#EC6691]"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-bold text-[#4A322C]">영어 스피킹 지문 (학생이 읽을 문장)</span>
            <textarea
              rows={4}
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              placeholder="학생들이 읽을 영어 문장을 입력하세요."
              className="w-full bg-[#FFF8EC] border-2 border-[#593D36] rounded-xl px-4 py-3 text-base text-[#4A322C] focus:outline-none focus:ring-2 focus:ring-[#EC6691]"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-bold text-[#4A322C]">선생님 안내사항</span>
            <textarea
              rows={2}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="발음 팁이나 숙제 안내를 적어주세요."
              className="w-full bg-[#FFF8EC] border-2 border-[#593D36] rounded-xl px-4 py-3 text-sm text-[#4A322C] focus:outline-none focus:ring-2 focus:ring-[#EC6691]"
            />
          </label>

          {missionNotice && (
            <div className="bg-[#E6F7F0] border-2 border-[#2F7D63] text-[#1D5B46] rounded-xl px-4 py-3 text-sm font-bold">
              {missionNotice}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingMission}
              className="retro-btn bg-[#EC6691] hover:bg-[#E15381] text-white font-display text-base font-bold px-6 py-3 rounded-2xl inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Save className="w-5 h-5" />
              <span>{savingMission ? '저장 중...' : '미션 저장 및 즉시 반영'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Tab 3: Student Secret Code Table */}
      {activeTab === 'students' && (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateStudent}
            className="retro-card rounded-3xl p-6 bg-[#FFFDF8] space-y-4"
          >
            <div className="flex items-center gap-2">
              <Users className="w-5 h-5 text-[#EC6691]" />
              <h2 className="font-display text-xl font-bold text-[#4A322C]">
                새 학생 코드 미리 등록하기
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#4A322C]">반</span>
                <input
                  type="text"
                  value={newClass}
                  onChange={(e) => setNewClass(e.target.value)}
                  placeholder="예: 3반"
                  className="w-full bg-[#FFF8EC] border-2 border-[#593D36] rounded-xl px-3.5 py-2.5 text-sm text-[#4A322C]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#4A322C]">이름</span>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="예: 이서연"
                  className="w-full bg-[#FFF8EC] border-2 border-[#593D36] rounded-xl px-3.5 py-2.5 text-sm text-[#4A322C]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#4A322C]">4자리 비밀코드</span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="숫자 4자리"
                  className="w-full bg-[#FFF8EC] border-2 border-[#593D36] rounded-xl px-3.5 py-2.5 text-sm font-mono tabular-nums text-[#4A322C]"
                />
              </label>
              <button
                type="submit"
                className="retro-btn h-[44px] bg-[#49A082] text-white font-bold text-sm px-4 rounded-xl inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>학생 등록</span>
              </button>
            </div>

            {studentError && (
              <p role="alert" className="text-sm font-bold text-[#C53030]">
                {studentError}
              </p>
            )}
          </form>

          <div className="retro-card rounded-3xl bg-[#FFFDF8] overflow-hidden">
            <div className="p-5 border-b border-[#E8CFC6]">
              <h2 className="font-display text-xl font-bold text-[#4A322C]">
                등록된 학생 &amp; 4자리 비밀코드 목록
              </h2>
              <p className="text-xs text-[#7C5E56] mt-0.5">
                학생이 비밀번호를 잊어버렸을 때 여기서 바로 확인하거나 수정해 줄 수 있습니다.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#FFF8EC] border-b-2 border-[#593D36] text-xs font-bold text-[#7C5E56]">
                    <th className="py-3 px-5">반</th>
                    <th className="py-3 px-5">이름</th>
                    <th className="py-3 px-5">4자리 비밀코드</th>
                    <th className="py-3 px-5">제출 수</th>
                    <th className="py-3 px-5 text-right">관리</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8CFC6] text-sm">
                  {students.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[#7C5E56]">
                        아직 등록된 학생이 없습니다.
                      </td>
                    </tr>
                  ) : (
                    students.map((stu) => {
                      const isEditing = editingStudentId === stu.id;
                      return (
                        <tr key={stu.id} className="hover:bg-[#FFF8EC]/60">
                          <td className="py-3 px-5 font-bold text-[#4A322C]">
                            {isEditing ? (
                              <input
                                type="text"
                                value={editClass}
                                onChange={(e) => setEditClass(e.target.value)}
                                className="w-28 bg-[#FFFDF8] border border-[#593D36] rounded-lg px-2.5 py-1 text-sm"
                              />
                            ) : (
                              stu.className
                            )}
                          </td>
                          <td className="py-3 px-5 font-bold text-[#4A322C]">
                            {isEditing ? (
                              <input
                                type="text"
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                className="w-28 bg-[#FFFDF8] border border-[#593D36] rounded-lg px-2.5 py-1 text-sm"
                              />
                            ) : (
                              stu.studentName
                            )}
                          </td>
                          <td className="py-3 px-5 font-mono tabular-nums font-bold text-[#CC4973]">
                            {isEditing ? (
                              <input
                                type="text"
                                inputMode="numeric"
                                maxLength={4}
                                value={editCode}
                                onChange={(e) =>
                                  setEditCode(e.target.value.replace(/\D/g, '').slice(0, 4))
                                }
                                className="w-24 bg-[#FFFDF8] border border-[#593D36] rounded-lg px-2.5 py-1 text-sm font-mono tabular-nums"
                              />
                            ) : (
                              stu.secretCode
                            )}
                          </td>
                          <td className="py-3 px-5 font-mono tabular-nums text-[#7C5E56]">
                            {stu.recordingCount}건
                          </td>
                          <td className="py-3 px-5 text-right">
                            {isEditing ? (
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => void handleSaveStudentEdit(stu.id)}
                                  className="bg-[#49A082] text-white text-xs font-bold px-3 py-1.5 rounded-lg cursor-pointer"
                                >
                                  저장
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingStudentId(null)}
                                  className="bg-[#FFF8EC] border border-[#593D36] text-[#4A322C] text-xs font-bold px-3 py-1.5 rounded-lg cursor-pointer"
                                >
                                  취소
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingStudentId(stu.id);
                                  setEditClass(stu.className);
                                  setEditName(stu.studentName);
                                  setEditCode(stu.secretCode);
                                }}
                                className="text-xs font-bold text-[#4A322C] underline hover:text-[#CC4973] cursor-pointer"
                              >
                                수정
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
