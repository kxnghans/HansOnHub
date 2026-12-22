import { forwardRef, type HTMLAttributes } from "react";
import { cn } from "../cn";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** Apply HansOnHub's drafting-grid surface and subtle top specular rim. */
  heroGrid?: boolean;
}

export const Card = forwardRef<HTMLDivElement, CardProps>(
  ({ className, heroGrid = false, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "flex flex-col rounded-[var(--radius-md)] border bg-surface p-5 text-ink",
        heroGrid
          ? "hoh-hero-grid hoh-specular border-line-strong"
          : "border-line shadow-sm",
        className
      )}
      {...props}
    />
  )
);
Card.displayName = "Card";

export const CardHeader = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn("flex flex-col gap-1.5 pb-4", className)} {...props} />
  )
);
CardHeader.displayName = "CardHeader";

export const CardTitle = forwardRef<HTMLHeadingElement, HTMLAttributes<HTMLHeadingElement>>(
  ({ className, ...props }, ref) => (
    <h2
      ref={ref}
      className={cn(
        "m-0 font-display text-base font-semibold leading-snug tracking-[-0.015em] text-ink [text-wrap:balance]",
        className
      )}
      {...props}
    />
  )
);
CardTitle.displayName = "CardTitle";

export const CardDescription = forwardRef<HTMLParagraphElement, HTMLAttributes<HTMLParagraphElement>>(
  ({ className, ...props }, ref) => (
    <p ref={ref} className={cn("m-0 text-[13.5px] leading-relaxed text-ink-muted [text-wrap:pretty]", className)} {...props} />
  )
);
CardDescription.displayName = "CardDescription";

export const CardContent = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn("flex flex-col gap-3.5", className)} {...props} />
  )
);
CardContent.displayName = "CardContent";

export const CardFooter = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn("flex items-center justify-end gap-2 pt-4", className)}
      {...props}
    />
  )
);
CardFooter.displayName = "CardFooter";
