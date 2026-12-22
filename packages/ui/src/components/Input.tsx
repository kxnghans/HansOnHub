import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "../cn";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type = "text", ...props }, ref) => (
    <input
      ref={ref}
      type={type}
      className={cn(
        "flex h-9 min-h-[36px] w-full rounded-[var(--radius-sm)] border border-line-strong bg-well px-3 py-1.5 text-[13.5px] text-ink [box-shadow:var(--well-shadow)] placeholder:text-ink-muted transition-[border-color,box-shadow,background-color] duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:border-[color-mix(in_srgb,var(--ink)_22%,var(--line-strong))] focus-visible:border-accent focus-visible:outline-none focus-visible:[box-shadow:var(--well-shadow),0_0_0_3px_color-mix(in_srgb,var(--accent)_22%,transparent)] disabled:cursor-not-allowed disabled:opacity-55",
        className
      )}
      {...props}
    />
  )
);
Input.displayName = "Input";
