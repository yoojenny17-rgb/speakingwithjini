import {useEffect, useRef, useState, type FormEvent} from 'react';
import {
  CheckCircle2,
  Download,
  Headphones,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Send,
  Square,
  Volume2,
} from 'lucide-react';
import type {Mission} from '../types/studio';
import {
  convertBlobToPlayableDownload,
  formatDuration,
  pickSupportedMimeType,
  triggerBlobDownload,
} from '../utils/audio';

const BUNNY_MASCOT_SRC = '/src/assets/images/mascot_jini_bunny_1796450108230.jpg';
const BEAR_MASCOT_SRC = '/src/assets/images/mascot_retro_cassette_1796450109317.jpg';

type RecorderStatus = 'idle' | 'recording' | 'paused' | 'ready';

interface StudentRecorderViewProps {
  mission: Mission | null;
  loadingMission: boolean;
  onGoToVault: (prefill?: {className: string; studentName: string; secretCode: string}) => void;
}

export function StudentRecorderView({
  mission,
  loadingMission,
  onGoToVault,
}: StudentRecorderViewProps) {
  const [status, setStatus] = useState<RecorderStatus>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(20).fill(0.14));
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [micError, setMicError] = useState('');
  const [savingPc, setSavingPc] = useState(false);

  // Submission state
  const [className, setClassName] = useState('');
  const [studentName, setStudentName] = useState('');
  const [secretCode, setSecretCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submittedInfo, setSubmittedInfo] = useState<{
    className: string;
    studentName: string;
    secretCode: string;
    isNewStudent: boolean;
  } | null>(null);

  const [bunnyImgError, setBunnyImgError] = useState(false);
  const [bearImgError, setBearImgError] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const pendingActionAfterStopRef = useRef<'preview' | 'download' | null>(null);

  useEffect(() => {
    return () => {
      cleanupMediaResources();
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  function stopVisualizer() {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setLevels(Array(20).fill(0.14));
  }

  function startVisualizer(stream: MediaStream) {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as {webkitAudioContext: typeof AudioContext}).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);

      audioCtxRef.current = ctx;
      analyserRef.current = analyser;

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!analyserRef.current) return;
        analyserRef.current.getByteFrequencyData(dataArray);
        const next: number[] = [];
        for (let i = 0; i < 20; i++) {
          const val = dataArray[i % dataArray.length] || 0;
          next.push(Math.max(0.14, Math.min(1, val / 190)));
        }
        setLevels(next);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      // Visualizer is optional; recording still works if AudioContext fails
    }
  }

  function cleanupMediaResources() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    stopVisualizer();
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
      analyserRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
  }

  function startTimer() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
    }
    timerRef.current = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
  }

  function pauseTimer() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  async function handleStartOrResume() {
    setMicError('');
    setSubmitError('');
    setSubmittedInfo(null);

    if (status === 'paused' && mediaRecorderRef.current?.state === 'paused') {
      mediaRecorderRef.current.resume();
      setStatus('recording');
      startTimer();
      if (mediaStreamRef.current) {
        startVisualizer(mediaStreamRef.current);
      }
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMicError('이 브라우저에서는 마이크 녹음을 지원하지 않아요. 최신 크롬 또는 엣지를 사용해 주세요.');
      return;
    }

    try {
      cleanupMediaResources();
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        setPreviewUrl(null);
      }
      setRecordedBlob(null);
      setIsPreviewPlaying(false);
      setElapsedSec(0);
      chunksRef.current = [];

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      const mimeType = pickSupportedMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, {mimeType})
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, {type: finalMime});
        cleanupMediaResources();
        setRecordedBlob(blob);
        const url = URL.createObjectURL(blob);
        setPreviewUrl(url);
        setStatus('ready');

        const pending = pendingActionAfterStopRef.current;
        pendingActionAfterStopRef.current = null;
        if (pending === 'preview') {
          setTimeout(() => {
            if (audioPlayerRef.current) {
              audioPlayerRef.current.play().catch(() => {});
            }
          }, 80);
        } else if (pending === 'download') {
          void downloadRecordedBlob(blob);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setStatus('recording');
      startTimer();
      startVisualizer(stream);
    } catch {
      setMicError('마이크 권한을 허용해 주세요! 브라우저 주소창 왼쪽의 자물쇠/마이크 아이콘을 눌러 허용할 수 있어요.');
      cleanupMediaResources();
      setStatus('idle');
    }
  }

  function handlePause() {
    if (status === 'recording' && mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.pause();
      pauseTimer();
      stopVisualizer();
      setStatus('paused');
    }
  }

  function finalizeRecording(afterAction?: 'preview' | 'download') {
    if (
      mediaRecorderRef.current &&
      (mediaRecorderRef.current.state === 'recording' ||
        mediaRecorderRef.current.state === 'paused')
    ) {
      pendingActionAfterStopRef.current = afterAction || null;
      mediaRecorderRef.current.stop();
    }
  }

  function handlePreview() {
    if (status === 'recording' || status === 'paused') {
      finalizeRecording('preview');
      return;
    }
    if (!audioPlayerRef.current || !previewUrl) return;
    if (isPreviewPlaying) {
      audioPlayerRef.current.pause();
    } else {
      audioPlayerRef.current.play().catch(() => {});
    }
  }

  async function downloadRecordedBlob(blob: Blob) {
    setSavingPc(true);
    try {
      const {blob: converted, ext} = await convertBlobToPlayableDownload(blob);
      const nameTag = studentName.trim() ? `_${studentName.trim()}` : '';
      const dateStr = new Date().toISOString().slice(0, 10);
      triggerBlobDownload(converted, `jini_speaking${nameTag}_${dateStr}.${ext}`);
    } finally {
      setSavingPc(false);
    }
  }

  async function handleSaveToPc() {
    if (status === 'recording' || status === 'paused') {
      finalizeRecording('download');
      return;
    }
    if (!recordedBlob || savingPc) return;
    await downloadRecordedBlob(recordedBlob);
  }

  function handleResetRecording() {
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
    }
    cleanupMediaResources();
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setRecordedBlob(null);
    setIsPreviewPlaying(false);
    setElapsedSec(0);
    setStatus('idle');
    setSubmitError('');
    setSubmittedInfo(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitError('');

    if (!recordedBlob || recordedBlob.size === 0) {
      setSubmitError('먼저 위에서 영어를 녹음해 주세요!');
      return;
    }
    const cleanClass = className.trim();
    const cleanName = studentName.trim();
    const cleanCode = secretCode.trim();

    if (!cleanClass) {
      setSubmitError('반 이름을 입력해 주세요. (예: 3반 또는 Rose반)');
      return;
    }
    if (!cleanName) {
      setSubmitError('이름을 입력해 주세요.');
      return;
    }
    if (!/^\d{4}$/.test(cleanCode)) {
      setSubmitError('비밀코드는 숫자 4자리로 입력해 주세요. (예: 1234)');
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('className', cleanClass);
      formData.append('studentName', cleanName);
      formData.append('secretCode', cleanCode);
      formData.append('durationSec', String(elapsedSec));
      const ext = recordedBlob.type.includes('mp4')
        ? 'm4a'
        : recordedBlob.type.includes('ogg')
          ? 'ogg'
          : 'webm';
      formData.append('audio', recordedBlob, `recording.${ext}`);

      const res = await fetch('/api/recordings', {
        method: 'POST',
        body: formData,
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        isNewStudent?: boolean;
        error?: string;
      };
      if (!res.ok) {
        setSubmitError(data.error || '제출에 실패했어요. 다시 시도해 주세요.');
        return;
      }

      setSubmittedInfo({
        className: cleanClass,
        studentName: cleanName,
        secretCode: cleanCode,
        isNewStudent: Boolean(data.isNewStudent),
      });
    } catch {
      setSubmitError('네트워크 연결을 확인하고 다시 제출해 주세요.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-8">
      {/* 1. Today's Speaking Mission Banner (Immediately visible at top) */}
      <section className="retro-card rounded-3xl p-6 sm:p-8 bg-[#FFFDF8]">
        <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-6 items-center">
          <div className="mx-auto md:mx-0 w-44 h-44 sm:w-48 sm:h-48 rounded-2xl border-2 border-[#593D36] bg-[#FFF8EC] overflow-hidden shrink-0 flex items-center justify-center">
            {!bunnyImgError ? (
              <img
                src={BUNNY_MASCOT_SRC}
                alt="헤드폰을 쓰고 마이크를 든 귀여운 토끼 마스코트"
                referrerPolicy="no-referrer"
                onError={() => setBunnyImgError(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="flex flex-col items-center justify-center text-center p-4 text-[#7C5E56]">
                <Headphones className="w-10 h-10 text-[#EC6691] mb-2" />
                <span className="font-display text-sm font-bold">Jini Studio</span>
              </div>
            )}
          </div>

          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[#7C5E56]">
              <span>오늘의 스피킹 미션</span>
              <span aria-hidden="true">·</span>
              <span>Teacher Jini</span>
            </div>

            {loadingMission ? (
              <div className="space-y-3 animate-pulse">
                <div className="h-7 w-2/3 bg-[#FFE6EE] rounded-lg" />
                <div className="h-16 w-full bg-[#FFF8EC] rounded-xl" />
              </div>
            ) : (
              <>
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#4A322C] text-balance">
                  {mission?.title || 'Today’s Speaking Mission'}
                </h1>

                <div className="bg-[#FFE6EE] border-2 border-[#593D36] rounded-2xl p-5">
                  <p className="font-display text-xl sm:text-2xl font-semibold text-[#4A322C] leading-relaxed">
                    “{mission?.promptText}”
                  </p>
                </div>

                {mission?.instructions && (
                  <p className="text-sm sm:text-base text-[#593D36] leading-relaxed">
                    <strong className="font-bold text-[#CC4973]">선생님 안내: </strong>
                    {mission.instructions}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </section>

      {/* 2. Retro Cassette Recorder Studio Deck (Focal Anchor) */}
      <section className="retro-card rounded-3xl p-6 sm:p-8 bg-[#FFFDF8]">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-[#E8CFC6]">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#FFE6EE] border-2 border-[#593D36] flex items-center justify-center shrink-0">
              <Mic className="w-5 h-5 text-[#CC4973]" />
            </div>
            <div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-[#4A322C]">
                내 목소리 녹음하기
              </h2>
              <p className="text-xs sm:text-sm text-[#7C5E56]">
                로그인 없이 바로 녹음하고 들어볼 수 있어요
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#4A322C]">
              {status === 'recording' && (
                <>
                  <Mic className="w-4 h-4 text-[#CC4973]" />
                  <span className="text-[#CC4973]">녹음 중</span>
                </>
              )}
              {status === 'paused' && (
                <>
                  <Pause className="w-4 h-4 text-[#B7791F]" />
                  <span className="text-[#B7791F]">잠시 멈춤</span>
                </>
              )}
              {status === 'ready' && (
                <>
                  <CheckCircle2 className="w-4 h-4 text-[#49A082]" />
                  <span className="text-[#2F7D63]">녹음 완료</span>
                </>
              )}
              {status === 'idle' && <span className="text-[#7C5E56]">준비 완료</span>}
            </div>

            <div className="bg-[#4A322C] text-[#FFF8EC] font-mono tabular-nums text-xl sm:text-2xl font-bold px-4 py-1.5 rounded-xl border-2 border-[#4A322C]">
              {formatDuration(elapsedSec)}
            </div>
          </div>
        </div>

        {/* Cassette Deck Meter */}
        <div className="my-6 bg-[#FFF8EC] border-2 border-[#593D36] rounded-2xl p-5 flex flex-col items-center justify-center gap-4">
          <div
            className="w-full max-w-xl h-20 flex items-center justify-center gap-1.5 sm:gap-2"
            aria-hidden="true"
          >
            {levels.map((lv, idx) => (
              <div
                key={idx}
                className="flex-1 max-w-[14px] h-full flex items-center justify-center"
              >
                <div
                  className={`w-full h-full rounded-full transition-transform duration-75 ${
                    status === 'recording'
                      ? 'bg-[#EC6691]'
                      : status === 'ready'
                        ? 'bg-[#49A082]'
                        : 'bg-[#E5C5BC]'
                  }`}
                  style={{transform: `scaleY(${status === 'recording' ? lv : status === 'ready' ? 0.35 + (idx % 3) * 0.14 : 0.18})`}}
                />
              </div>
            ))}
          </div>

          {previewUrl && (
            <div className="w-full max-w-xl flex items-center gap-3 bg-[#FFFDF8] border-2 border-[#593D36] rounded-2xl px-4 py-2">
              <Volume2 className="w-5 h-5 text-[#49A082] shrink-0" />
              <audio
                ref={audioPlayerRef}
                controls
                src={previewUrl}
                onPlay={() => setIsPreviewPlaying(true)}
                onPause={() => setIsPreviewPlaying(false)}
                onEnded={() => setIsPreviewPlaying(false)}
                className="w-full h-10"
              />
            </div>
          )}
        </div>

        {micError && (
          <div
            role="alert"
            className="mb-5 bg-[#FEE2E2] border-2 border-[#9B2C2C] text-[#742A2A] rounded-2xl px-4 py-3 text-sm font-bold"
          >
            {micError}
          </div>
        )}

        {/* 4 Huge Elementary-Friendly Tactile Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={handleStartOrResume}
            disabled={status === 'recording'}
            className="retro-btn min-h-[68px] rounded-2xl bg-[#EC6691] hover:bg-[#E15381] text-white font-display text-lg font-bold px-5 py-4 flex items-center justify-center gap-2.5 whitespace-nowrap cursor-pointer"
          >
            <Mic className="w-6 h-6 shrink-0" />
            <span>{status === 'paused' ? '이어서 녹음' : '녹음 시작'}</span>
          </button>

          <button
            type="button"
            onClick={handlePause}
            disabled={status !== 'recording'}
            className="retro-btn min-h-[68px] rounded-2xl bg-[#F2B544] hover:bg-[#E7A834] text-[#4A322C] font-display text-lg font-bold px-5 py-4 flex items-center justify-center gap-2.5 whitespace-nowrap cursor-pointer"
          >
            <Pause className="w-6 h-6 shrink-0" />
            <span>일시정지</span>
          </button>

          <button
            type="button"
            onClick={handlePreview}
            disabled={status === 'idle'}
            className="retro-btn min-h-[68px] rounded-2xl bg-[#FFE6EE] hover:bg-[#FFD6E3] text-[#4A322C] font-display text-lg font-bold px-5 py-4 flex items-center justify-center gap-2.5 whitespace-nowrap cursor-pointer"
          >
            {isPreviewPlaying ? (
              <Square className="w-5 h-5 fill-current shrink-0 text-[#CC4973]" />
            ) : (
              <Play className="w-6 h-6 fill-current shrink-0 text-[#CC4973]" />
            )}
            <span>{isPreviewPlaying ? '미리듣기 멈춤' : '미리듣기'}</span>
          </button>

          <button
            type="button"
            onClick={handleSaveToPc}
            disabled={status === 'idle' || savingPc}
            className="retro-btn min-h-[68px] rounded-2xl bg-[#49A082] hover:bg-[#3E8E72] text-white font-display text-lg font-bold px-5 py-4 flex items-center justify-center gap-2.5 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-6 h-6 shrink-0" />
            <span>{savingPc ? '저장 중...' : '내 PC에 저장'}</span>
          </button>
        </div>

        {(status === 'recording' || status === 'paused' || status === 'ready') && (
          <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
            {(status === 'recording' || status === 'paused') && (
              <button
                type="button"
                onClick={() => finalizeRecording()}
                className="retro-btn inline-flex items-center gap-2 bg-[#4A322C] text-[#FFF8EC] font-bold text-sm px-4 py-2.5 rounded-xl whitespace-nowrap cursor-pointer"
              >
                <Square className="w-4 h-4 fill-current" />
                <span>녹음 끝내기</span>
              </button>
            )}
            {status === 'ready' && (
              <button
                type="button"
                onClick={handleResetRecording}
                className="inline-flex items-center gap-2 text-sm font-bold text-[#7C5E56] hover:text-[#4A322C] px-3 py-2 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>처음부터 다시 녹음하기</span>
              </button>
            )}
          </div>
        )}
      </section>

      {/* 3. Submit to Teacher Jini Section */}
      <section className="retro-card rounded-3xl p-6 sm:p-8 bg-[#FFFDF8]">
        {submittedInfo ? (
          <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-6 items-center">
            <div className="mx-auto md:mx-0 w-40 h-40 rounded-2xl border-2 border-[#593D36] bg-[#FFF8EC] overflow-hidden flex items-center justify-center">
              {!bearImgError ? (
                <img
                  src={BEAR_MASCOT_SRC}
                  alt="카세트 플레이어를 듣는 귀여운 곰돌이 마스코트"
                  referrerPolicy="no-referrer"
                  onError={() => setBearImgError(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <CheckCircle2 className="w-12 h-12 text-[#49A082]" />
              )}
            </div>
            <div className="space-y-3">
              <h3 className="font-display text-2xl font-bold text-[#2F7D63]">
                제출 완료! 참 잘했어요!
              </h3>
              <p className="text-base text-[#4A322C] leading-relaxed">
                <strong>
                  {submittedInfo.className} {submittedInfo.studentName}
                </strong>{' '}
                친구의 영어 녹음이 Jini 선생님께 안전하게 전달되었어요.
                {submittedInfo.isNewStudent && (
                  <span className="block mt-1 text-sm text-[#CC4973] font-bold">
                    비밀코드 {submittedInfo.secretCode}번이 내 비밀번호로 자동 저장되었어요!
                  </span>
                )}
              </p>
              <div className="pt-2 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() =>
                    onGoToVault({
                      className: submittedInfo.className,
                      studentName: submittedInfo.studentName,
                      secretCode: submittedInfo.secretCode,
                    })
                  }
                  className="retro-btn bg-[#EC6691] text-white font-bold text-sm px-5 py-3 rounded-xl whitespace-nowrap cursor-pointer"
                >
                  내 녹음함에서 확인하기
                </button>
                <button
                  type="button"
                  onClick={handleResetRecording}
                  className="retro-btn bg-[#FFF8EC] text-[#4A322C] font-bold text-sm px-5 py-3 rounded-xl whitespace-nowrap cursor-pointer"
                >
                  한 번 더 녹음하기
                </button>
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-1">
              <h2 className="font-display text-xl sm:text-2xl font-bold text-[#4A322C]">
                선생님께 제출하기
              </h2>
              <p className="text-sm text-[#7C5E56]">
                녹음을 마친 뒤 반, 이름, 나만의 4자리 비밀코드를 적고 눌러 주세요. 처음 입력한 4자리 번호가 내 비밀번호가 돼요!
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label className="block space-y-1.5">
                <span className="text-sm font-bold text-[#4A322C]">반 (Class)</span>
                <input
                  type="text"
                  value={className}
                  onChange={(e) => setClassName(e.target.value)}
                  placeholder="예: 3반 또는 Rose반"
                  maxLength={40}
                  className="w-full bg-[#FFF8EC] border-2 border-[#593D36] rounded-xl px-4 py-3 text-base font-medium text-[#4A322C] focus:outline-none focus:ring-2 focus:ring-[#EC6691]"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-sm font-bold text-[#4A322C]">이름 (Name)</span>
                <input
                  type="text"
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  placeholder="예: 김민준"
                  maxLength={40}
                  className="w-full bg-[#FFF8EC] border-2 border-[#593D36] rounded-xl px-4 py-3 text-base font-medium text-[#4A322C] focus:outline-none focus:ring-2 focus:ring-[#EC6691]"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-sm font-bold text-[#4A322C]">4자리 비밀코드</span>
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="\d{4}"
                  maxLength={4}
                  value={secretCode}
                  onChange={(e) => setSecretCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="숫자 4자리 (예: 1234)"
                  className="w-full bg-[#FFF8EC] border-2 border-[#593D36] rounded-xl px-4 py-3 text-base font-mono tabular-nums tracking-widest text-[#4A322C] focus:outline-none focus:ring-2 focus:ring-[#EC6691]"
                />
              </label>
            </div>

            {submitError && (
              <div
                role="alert"
                className="bg-[#FEE2E2] border-2 border-[#9B2C2C] text-[#742A2A] rounded-2xl px-4 py-3 text-sm font-bold"
              >
                {submitError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
              <p className="text-xs sm:text-sm text-[#7C5E56]">
                {recordedBlob
                  ? `녹음 준비 완료 (${formatDuration(elapsedSec)})`
                  : '먼저 위에서 [녹음 시작]을 눌러 목소리를 녹음해 주세요.'}
              </p>

              <button
                type="submit"
                disabled={!recordedBlob || submitting || status === 'recording' || status === 'paused'}
                className="retro-btn min-h-[56px] bg-[#EC6691] hover:bg-[#E15381] text-white font-display text-lg font-bold px-8 py-3.5 rounded-2xl inline-flex items-center gap-2.5 whitespace-nowrap cursor-pointer"
              >
                <Send className="w-5 h-5" />
                <span>{submitting ? '선생님께 보내는 중...' : '선생님께 제출하기'}</span>
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
