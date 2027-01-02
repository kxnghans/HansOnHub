import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../../../portal/src/tokens.css";
import "../../../../portal/src/styles.css";
import { ReviewUpdates, initialSelection } from "../../../../portal/src/components/ReviewUpdates";
import { deriveOutdatedNodes, type PortalOutdatedNode } from "../../../../portal/src/utils/update-plan";
import { updateFleet } from "../../../fixtures/update-fleet";

const items = deriveOutdatedNodes(updateFleet, { env: "qa", authorizedLanes: ["beta", "stable"] }).outdatedNodes;
const w = window as unknown as { __dispatches: string[][] };
w.__dispatches = [];

function Harness() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <main>
      <button type="button" id="update-all" onClick={() => setOpen(true)}>Update all (3)</button>
      {open && (
        <ReviewUpdates items={items} initial={initialSelection(items)} busy={busy} onClose={() => setOpen(false)}
          onConfirm={(selected: PortalOutdatedNode[]) => {
            w.__dispatches.push(selected.map((item) => item.nodeId));
            setBusy(true);
            setTimeout(() => { setBusy(false); setOpen(false); }, 50);
          }} />
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Harness />);
