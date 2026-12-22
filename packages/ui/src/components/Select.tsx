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
          "flex h-10 min-h-[38px] w-full cursor-pointer appearance-none rounded-[var(--radius-sm)] border border-line-strong bg-well pl-3 pr-9 text-[13.5px] text-ink [box-shadow:var(--well-shadow)] transition-[border-color,box-shadow,background-color] duration-[var(--dur-fast)] ease-[var(--ease-out)] focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 disabled:cursor-not-allowed disabled:opacity-55",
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
