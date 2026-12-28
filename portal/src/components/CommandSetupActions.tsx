import { buildCommandAgentPrompt } from "../data/catalog";
import { PortalIcon } from "./Icons";

interface Props {
  command: string;
  label: string;
  action: string;
  onCopy: (text: string, label: string) => void;
}

export function CommandSetupActions({ command, label, action, onCopy }: Props) {
  return (
    <div className="setup-copy-actions" role="group" aria-label={label + " setup actions"}>
      <button
        type="button"
        className="btn-secondary btn-sm setup-copy-btn"
        aria-label={"Copy " + label + " command"}
        onClick={() => onCopy(command, label + " command")}
      >
        <PortalIcon name="copy" size={14} />
        Copy
      </button>
      <button
        type="button"
        className="btn-secondary btn-sm setup-prompt-btn"
        aria-label={"Copy " + label + " agent prompt"}
        onClick={() => onCopy(buildCommandAgentPrompt(action, command), label + " agent prompt")}
      >
        <PortalIcon name="zap" size={14} />
        Agent prompt
      </button>
    </div>
  );
}
