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
        className="btn-secondary btn-sm"
        aria-label={"Copy " + label + " command"}
        onClick={() => onCopy(command, label + " command")}
      >
        <PortalIcon name="copy" size={14} />
        Copy
      </button>
      <button
        type="button"
        className="btn-secondary btn-sm"
        aria-label={"Copy " + label + " agent prompt"}
        onClick={() => onCopy(
          action + " Verify the intended device and prerequisites first. Explain and request approval before changing network or device permissions. Never ask me to paste credentials or tokens into chat. The Portal command is: " + command,
          label + " agent prompt",
        )}
      >
        <PortalIcon name="zap" size={14} />
        Agent prompt
      </button>
    </div>
  );
}
