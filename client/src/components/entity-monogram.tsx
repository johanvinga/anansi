import { cn } from "../lib/utils";

const TONES = [
  "bg-emerald-500/12 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200",
  "bg-amber-500/12 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200",
  "bg-sky-500/12 text-sky-800 dark:bg-sky-500/20 dark:text-sky-200",
  "bg-violet-500/12 text-violet-800 dark:bg-violet-500/20 dark:text-violet-200",
  "bg-stone-500/12 text-stone-700 dark:bg-stone-500/20 dark:text-stone-200",
] as const;

function initialsOf(name: string): string {
  const cleaned = name
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9\u00C0-\u024F\s]+/g, " ")
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
}

function toneIndex(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % TONES.length;
}

interface EntityMonogramProps {
  name: string;
  seed?: string;
  className?: string;
}

export function EntityMonogram({ name, seed, className }: EntityMonogramProps) {
  const tone = TONES[toneIndex(seed ?? name)]!;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold tracking-tight select-none",
        tone,
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}
