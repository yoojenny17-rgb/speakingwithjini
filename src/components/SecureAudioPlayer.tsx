import {useEffect, useState} from 'react';
import {Download, Loader2, Play, Volume2} from 'lucide-react';
import {convertBlobToPlayableDownload, triggerBlobDownload} from '../utils/audio';

interface SecureAudioPlayerProps {
  recordingId: number;
  token: string;
  downloadName: string;
  showDownloadButton?: boolean;
}

export function SecureAudioPlayer({
  recordingId,
  token,
  downloadName,
  showDownloadButton = true,
}: SecureAudioPlayerProps) {
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    return () => {
      if (audioUrl) {
        URL.revokeObjectURL(audioUrl);
      }
    };
  }, [audioUrl]);

  async function fetchAudioBlob(): Promise<Blob> {
    const res = await fetch(`/api/audio/${recordingId}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as {error?: string};
      throw new Error(body.error || '녹음 파일을 불러올 수 없습니다.');
    }
    return res.blob();
  }

  async function handleLoadAudio() {
    if (audioUrl || loading) return;
    setLoading(true);
    setError('');
    try {
      const blob = await fetchAudioBlob();
      const url = URL.createObjectURL(blob);
      setAudioUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : '오디오 로드 실패');
    } finally {
      setLoading(false);
    }
  }

  async function handleDownload() {
    if (downloading) return;
    setDownloading(true);
    setError('');
    try {
      const rawBlob = await fetchAudioBlob();
      const {blob, ext} = await convertBlobToPlayableDownload(rawBlob);
      const safeBase = downloadName.replace(/[\\/:*?"<>|]/g, '_');
      triggerBlobDownload(blob, `${safeBase}.${ext}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '다운로드 실패');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        {audioUrl ? (
          <div className="flex-1 min-w-[220px] flex items-center gap-2 bg-[#FFF8EC] border-2 border-[#593D36] rounded-xl px-3 py-1.5">
            <Volume2 className="w-4 h-4 text-[#EC6691] shrink-0" />
            <audio controls autoPlay src={audioUrl} className="w-full h-9" />
          </div>
        ) : (
          <button
            type="button"
            onClick={handleLoadAudio}
            disabled={loading}
            className="retro-btn inline-flex items-center gap-2 bg-[#FFE6EE] hover:bg-[#FFD6E3] text-[#4A322C] font-bold text-sm px-4 py-2.5 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Play className="w-4 h-4 fill-current text-[#EC6691]" />
            )}
            <span>{loading ? '불러오는 중...' : '녹음 듣기'}</span>
          </button>
        )}

        {showDownloadButton && (
          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading}
            className="retro-btn inline-flex items-center gap-2 bg-[#FFFDF8] hover:bg-[#F5EFE4] text-[#4A322C] font-bold text-sm px-4 py-2.5 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
          >
            {downloading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4 text-[#49A082]" />
            )}
            <span>{downloading ? '저장 준비 중...' : 'PC에 저장'}</span>
          </button>
        )}
      </div>

      {error && (
        <p className="text-xs font-medium text-[#C53030]" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
