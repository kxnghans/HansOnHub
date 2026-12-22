import { forwardRef, type SelectHTMLAttributes } from "react";
import { cn } from "../cn";
import { PortalIcon } from "../icons";

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  wrapperClassName?: string;
}

/**
 * Stitch styled-select-shell wrapper that suppresses native OS select arrows
 * and renders HansOnHub's monochrome chevron icon.
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, wrapperClassName, children, ...props }, ref) => (
    <div className={cn("styled-select-shell relative flex w-full items-center", wrapperClassName)}>
      <select
        ref={ref}
        className={cn(
          "flex h-9 min-h-[36px] w-full cursor-pointer appearance-none rounded-[var(--radius-sm)] border border-line-strong bg-well pl-3 pr-9 text-[13.5px] text-ink [box-shadow:var(--well-shadow)] transition-[border-color,box-shadow,background-color] duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:border-[color-mix(in_srgb,var(--ink)_22%,var(--line-strong))] focus-visible:border-accent focus-visible:outline-none focus-visible:[box-shadow:var(--well-shadow),0_0_0_3px_color-mix(in_srgb,var(--accent)_22%,transparent)] [color-scheme:inherit] disabled:cursor-not-allowed disabled:opacity-55",
          className
        )}
        {...props}
      >
        {children}
      </select>
      <PortalIcon
        name="chevronDown"
        size={14}
        className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-muted"
      />
    </div>
  )
);
Select.displayName = "Select";
