import type { ReactNode } from "react";

export interface AgentPromptStep {
  title: string;
  body: ReactNode;
}

interface AgentPromptPreviewProps {
  lead: ReactNode;
  steps: ReadonlyArray<AgentPromptStep>;
  className?: string;
}

/* Human-readable numbered prompt visualization matching the hansonhub.dev homepage standard. */
export function AgentPromptPreview({ lead, steps, className = "" }: AgentPromptPreviewProps) {
  return (
    <div className={className ? `prompt-human-view ${className}` : "prompt-human-view"}>
      <p className="prompt-human-lead">{lead}</p>
      <ol className="prompt-human-list">
        {steps.map((step, idx) => (
          <li key={step.title} className="prompt-human-step">
            <span className="prompt-step-num mono" aria-hidden="true">
              {idx + 1}
            </span>
            <span className="prompt-step-body">
              <strong>{step.title}: </strong>
              {step.body}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
