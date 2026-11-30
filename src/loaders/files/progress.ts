export type LoadProgress = { ratio: number | null; label: string };
export type ProgressReporter = (progress: LoadProgress) => void;
