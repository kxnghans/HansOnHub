import type { HTMLAttributes } from "react";
import { cn } from "../cn";

export type BadgeTone = "neutral" | "accent" | "good" | "warm" | "danger";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  mono?: boolean;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-surface-alt text-ink-muted border-line",
  accent: "bg-surface-alt text-ink border-line-strong",
  good: "bg-surface-alt text-good border-line",
  warm: "bg-surface-alt text-warm border-line",
  danger: "bg-surface-alt text-danger border-line",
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
