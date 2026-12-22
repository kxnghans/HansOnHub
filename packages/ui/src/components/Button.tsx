import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "../cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg" | "icon";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-accent-ink border border-accent font-semibold hover:brightness-95 active:scale-[0.985]",
  secondary:
    "bg-surface-elevated text-ink border border-line-strong font-medium hover:bg-surface-hover active:scale-[0.985]",
  ghost:
    "bg-surface/0 text-ink-muted border border-line/0 font-medium hover:bg-surface-hover hover:text-ink active:scale-[0.985]",
  danger:
    "bg-danger-wash text-danger border border-danger/40 font-semibold hover:border-danger/70 active:scale-[0.985]",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-xs rounded-[var(--radius-sm)] gap-1.5",
  md: "h-9 px-3.5 text-sm rounded-[var(--radius-md)] gap-2",
  lg: "h-11 px-5 text-sm rounded-[var(--radius-md)] gap-2",
  icon: "h-8 w-8 p-0 rounded-[var(--radius-sm)]",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "secondary", size = "md", type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-[background-color,border-color,color,transform,filter] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:pointer-events-none disabled:opacity-50",
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className
      )}
      {...props}
    />
  )
);
Button.displayName = "Button";
