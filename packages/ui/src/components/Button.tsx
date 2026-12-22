import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "../cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "dangerGhost";
export type ButtonSize = "sm" | "md" | "lg" | "icon";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  // Hover steps toward contrast (lighter in dark, deeper in light); press settles 1px with no shadow.
  primary:
    "bg-accent text-accent-ink border border-accent font-semibold [box-shadow:var(--btn-primary-shadow)] hover:bg-[color-mix(in_srgb,var(--accent)_88%,var(--ink))] hover:border-[color-mix(in_srgb,var(--accent)_88%,var(--ink))] active:shadow-none",
  secondary:
    "bg-surface text-ink border border-line-strong font-semibold [box-shadow:var(--btn-press-shadow)] hover:bg-surface-hover active:shadow-none",
  ghost:
    "bg-transparent text-ink-muted border border-transparent font-medium hover:bg-surface-alt hover:border-line hover:text-ink",
  danger:
    "bg-danger-wash text-danger border border-danger/45 font-semibold hover:border-danger",
  dangerGhost:
    "bg-transparent text-danger border border-danger/30 font-semibold hover:bg-danger-wash hover:border-danger/60",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  // Shared control heights with hansonhub.dev: 32 (sm) / 36 (md) / 40 (lg, matches site .btn).
  sm: "h-8 min-h-[32px] px-3 text-[12.5px] rounded-[var(--radius-sm)] gap-1.5",
  md: "h-9 min-h-[36px] px-3.5 text-[13.5px] rounded-[var(--radius-sm)] gap-2",
  lg: "h-10 min-h-[40px] px-[15px] text-sm rounded-[var(--radius-sm)] gap-[7px]",
  icon: "h-9 w-9 p-0 rounded-[var(--radius-sm)]",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "secondary", size = "md", type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex shrink-0 cursor-pointer touch-manipulation select-none items-center justify-center whitespace-nowrap leading-[1.25] transition-[background-color,border-color,color,box-shadow,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)] active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring-color)] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none disabled:transform-none",
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className
      )}
      {...props}
    />
  )
);
Button.displayName = "Button";
