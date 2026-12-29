export type Tier = "draft" | "standard" | "high";

export type ModelItem = {
  id: string;
  title: string;
  prompt: string;
  previewImageUrl: string | null;
  glbUrl: string;
};

export type JobProgress = {
  status: "queued" | "running";
  elapsedSeconds: number;
  etaRemainingSeconds: number | null;
  previewImageUrl: string | null;
};

export type Account = {
  userId: string;
  canGenerate: boolean;
  freeRemaining: number | null;
};
