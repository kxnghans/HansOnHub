import type { HTMLAttributes } from "react";
import { cn } from "../cn";

export type BadgeTone = "neutral" | "accent" | "good" | "warm" | "danger";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-surface-hover text-ink-muted border-line",
  accent: "bg-accent-wash text-accent border-accent/35",
  good: "bg-good-wash text-good border-good/35",
  warm: "bg-warm-wash text-warm border-warm/40",
  danger: "bg-danger-wash text-danger border-danger/40",
};

export function Badge({ className, tone = "neutral", ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium leading-tight tracking-[0.01em]",
        TONE_CLASSES[tone],
        className
      )}
      {...props}
    />
  );
}
