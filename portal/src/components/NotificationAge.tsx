import { formatNotificationTimestamp } from "../utils/workspace";

export function NotificationAge({
  timestamp,
  nowMs,
}: {
  timestamp?: string | null;
  nowMs?: number;
}) {
  const label = formatNotificationTimestamp(timestamp ?? null, nowMs);
  return label ? <time className="notif-age" dateTime={timestamp ?? undefined} title={timestamp ?? undefined}>{label}</time> : null;
}
