import type { CloudEnvKey } from "../types";
import { portalHome } from "../utils/runtime-config";

export function OtherPortalLink({ env }: { env: CloudEnvKey }) {
  const other = env === "qa" ? "prod" : "qa";
  return <a className="link-action" href={portalHome(other)}>Open {other === "prod" ? "Stable" : "Beta"}</a>;
}
