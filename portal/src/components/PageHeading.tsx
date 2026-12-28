import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from "react";
import { SessionIcons } from "./LiveSessions";
import { PortalIcon } from "./Icons";

export const PageRefreshContext = createContext<{
  refreshing: boolean;
  onRefresh: () => void;
} | null>(null);

export function PageHeading({
  title,
  subtitle,
  showSessions = true,
  children,
}: {
  title: string;
  subtitle?: string;
  showSessions?: boolean;
  children?: ReactNode;
}) {
  const refresh = useContext(PageRefreshContext);
  const heading = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = heading.current;
    const page = element?.parentElement;
    if (!element || !page) return;

    const measure = () => page.style.setProperty("--page-heading-h", `${element.offsetHeight}px`);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      page.style.removeProperty("--page-heading-h");
    };
  }, []);

  const refreshLabel = `Refresh ${title}`;

  return (
    <div className="page-head page-head--sticky" ref={heading}>
      <div className="page-head-copy">
        <div className="page-head-title-row">
          <h1 className="page-title">{title}</h1>
          {refresh && (
            <button
              type="button"
              className="icon-btn page-refresh-btn"
              aria-label={refreshLabel}
              title={refreshLabel}
              aria-busy={refresh.refreshing}
              aria-disabled={refresh.refreshing}
              onClick={() => {
                if (!refresh.refreshing) refresh.onRefresh();
              }}
            >
              <PortalIcon name="refresh" size={15} className={refresh.refreshing ? "is-spinning" : undefined} />
            </button>
          )}
        </div>
        {subtitle && <p className="page-sub">{subtitle}</p>}
      </div>
      {(showSessions || children) && (
        <div className="page-head-actions">
          {showSessions && <SessionIcons />}
          {children}
        </div>
      )}
    </div>
  );
}
