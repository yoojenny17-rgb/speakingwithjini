import {useEffect, useState} from 'react';
import {Lock} from 'lucide-react';
import {StudentRecorderView} from './components/StudentRecorderView';
import {StudentVaultView} from './components/StudentVaultView';
import {TeacherAdminView} from './components/TeacherAdminView';
import type {AppView, Mission} from './types/studio';

export default function App() {
  const [view, setView] = useState<AppView>('studio');
  const [mission, setMission] = useState<Mission | null>(null);
  const [loadingMission, setLoadingMission] = useState(true);
  const [vaultPrefill, setVaultPrefill] = useState<{
    className: string;
    studentName: string;
    secretCode: string;
  } | null>(null);

  async function fetchMission() {
    setLoadingMission(true);
    try {
      const res = await fetch('/api/mission');
      if (res.ok) {
        const data = (await res.json()) as Mission;
        setMission(data);
      }
    } finally {
      setLoadingMission(false);
    }
  }

  useEffect(() => {
    void fetchMission();
  }, []);

  function handleGoToVault(prefill?: {
    className: string;
    studentName: string;
    secretCode: string;
  }) {
    if (prefill) {
      setVaultPrefill(prefill);
    }
    setView('vault');
    window.scrollTo({top: 0, behavior: 'smooth'});
  }

  return (
    <div className="min-h-screen flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="border-b-2 border-[#593D36] bg-[#FFFDF8]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4 sm:gap-8">
          <button
            type="button"
            onClick={() => setView('studio')}
            className="font-display text-lg sm:text-xl font-bold tracking-tight text-[#4A322C] whitespace-nowrap shrink-0 cursor-pointer text-left"
          >
            Jini English Speaking Studio
          </button>

          <nav aria-label="주요 메뉴" className="flex items-center gap-4 sm:gap-7">
            <button
              type="button"
              onClick={() => setView('studio')}
              className={`text-sm font-bold whitespace-nowrap shrink-0 pb-1 border-b-2 transition-colors cursor-pointer ${
                view === 'studio'
                  ? 'border-[#EC6691] text-[#CC4973]'
                  : 'border-transparent text-[#7C5E56] hover:text-[#4A322C]'
              }`}
            >
              녹음 스튜디오
            </button>
            <button
              type="button"
              onClick={() => setView('vault')}
              className={`text-sm font-bold whitespace-nowrap shrink-0 pb-1 border-b-2 transition-colors cursor-pointer ${
                view === 'vault'
                  ? 'border-[#EC6691] text-[#CC4973]'
                  : 'border-transparent text-[#7C5E56] hover:text-[#4A322C]'
              }`}
            >
              내 녹음함
            </button>
            <button
              type="button"
              onClick={() => setView('admin')}
              className={`text-xs sm:text-sm font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 pb-1 border-b-2 transition-colors cursor-pointer ${
                view === 'admin'
                  ? 'border-[#EC6691] text-[#CC4973] font-bold'
                  : 'border-transparent text-[#7C5E56]/85 hover:text-[#4A322C]'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>선생님</span>
            </button>
          </nav>

          <div className="hidden sm:flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setView(view === 'studio' ? 'vault' : 'studio')}
              className="retro-btn bg-[#FFE6EE] hover:bg-[#FFD6E3] text-[#4A322C] text-xs font-bold px-4 py-2 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
            >
              {view === 'studio' ? '피드백 확인' : '녹음하러 가기'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
        {view === 'studio' && (
          <StudentRecorderView
            mission={mission}
            loadingMission={loadingMission}
            onGoToVault={handleGoToVault}
          />
        )}

        {view === 'vault' && (
          <StudentVaultView
            prefill={vaultPrefill}
            onClearPrefill={() => setVaultPrefill(null)}
          />
        )}

        {view === 'admin' && (
          <TeacherAdminView
            mission={mission}
            onMissionUpdated={(updated) => setMission(updated)}
            onExitAdmin={() => setView('studio')}
          />
        )}
      </main>

      {/* Quiet Retro Footer with Discreet Teacher Admin Entry */}
      <footer className="border-t border-[#E8CFC6] bg-[#FFF8EC]/80">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-[#7C5E56]">
          <span>Jini English Speaking Studio · Warm Retro Audio Classroom</span>

          <button
            type="button"
            onClick={() => {
              setView('admin');
              window.scrollTo({top: 0, behavior: 'smooth'});
            }}
            aria-label="선생님 관리자 모드"
            className="inline-flex items-center gap-1.5 text-[#7C5E56]/75 hover:text-[#4A322C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Lock className="w-3 h-3" />
            <span>Teacher Jini</span>
          </button>
        </div>
      </footer>
    </div>
  );
}
