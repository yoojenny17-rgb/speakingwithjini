export interface Mission {
  title: string;
  promptText: string;
  instructions: string;
  updatedAt: string;
}

export interface StudentRecording {
  id: number;
  missionTitle: string;
  mimeType: string;
  durationSec: number;
  feedback: string;
  feedbackUpdatedAt: string | null;
  createdAt: string;
}

export interface StudentProfile {
  id: number;
  className: string;
  studentName: string;
}

export interface AdminRecording extends StudentRecording {
  studentId: number;
  className: string;
  studentName: string;
}

export interface AdminStudent {
  id: number;
  className: string;
  studentName: string;
  secretCode: string;
  recordingCount: number;
  createdAt: string;
}

export type AppView = 'studio' | 'vault' | 'admin';
