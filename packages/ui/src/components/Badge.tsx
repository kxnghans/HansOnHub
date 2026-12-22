import type { HTMLAttributes } from "react";
import { cn } from "../cn";

export type BadgeTone = "neutral" | "accent" | "good" | "warm" | "danger";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  mono?: boolean;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-surface-alt text-ink-muted border-line-strong",
  accent: "bg-accent-wash text-accent border-accent/35",
  good: "bg-good-wash text-good border-good/35",
  warm: "bg-warm-wash text-warm border-warm/40",
  danger: "bg-danger-wash text-danger border-danger/40",
};

export function Badge({ className, tone = "neutral", mono = false, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold leading-[1.35] tracking-[0.005em] [font-variant-numeric:tabular-nums]",
        mono && "font-mono font-medium",
        TONE_CLASSES[tone],
        className
      )}
      {...props}
    />
  );
}
