import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "../cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "dangerGhost";
export type ButtonSize = "sm" | "md" | "lg" | "icon";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-accent-ink border border-accent font-semibold hover:brightness-105 active:scale-[0.985]",
  secondary:
    "bg-surface-alt text-ink border border-line-strong font-semibold hover:bg-surface-hover active:scale-[0.985]",
  ghost:
    "bg-transparent text-ink-muted border border-transparent font-medium hover:bg-accent-wash hover:text-ink active:scale-[0.985]",
  danger:
    "bg-danger-wash text-danger border border-danger/45 font-semibold hover:border-danger active:scale-[0.985]",
  dangerGhost:
    "bg-transparent text-danger border border-danger/30 font-semibold hover:bg-danger-wash hover:border-danger/60 active:scale-[0.985]",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-8 min-h-[32px] px-3 text-[12.5px] rounded-[var(--radius-sm)] gap-1.5",
  md: "h-[38px] min-h-[38px] px-3.5 text-[13.5px] rounded-[var(--radius-sm)] gap-2",
  lg: "h-10 min-h-[40px] px-5 text-sm rounded-[var(--radius-md)] gap-2",
  icon: "h-[34px] w-[34px] p-0 rounded-[var(--radius-sm)]",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "secondary", size = "md", type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap transition-[background-color,border-color,color,box-shadow,transform,filter,opacity] duration-[var(--dur-fast)] ease-[var(--ease-silk)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-55 disabled:transform-none",
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className
      )}
      {...props}
    />
  )
);
Button.displayName = "Button";
