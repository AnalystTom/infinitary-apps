import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { INTEGRATIONS_MCP_WORDS, MCP_RUNS_MAX } from "@shared/integrations";
import { type FormEvent, useId, useRef, useState } from "react";
import { Button, Input } from "../design";
import { focusWithRing } from "../design/focus";

export function McpCommandEditor({
  runs,
  revision,
  onSave,
}: {
  runs: string;
  revision: string;
  onSave: (runs: string, expected: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const opening = useRef({ revision, runs });
  const edit = useRef<HTMLButtonElement>(null);
  const id = useId();
  const tooLong = (draft?.trim().length ?? 0) > MCP_RUNS_MAX;
  const ready =
    draft !== null && draft.trim() !== "" && draft.trim() !== opening.current.runs && !tooLong;
  const close = () => {
    setDraft(null);
    setProblem("");
    if (edit.current) focusWithRing(edit.current);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (draft === null || !ready || saving) return;
    setSaving(true);
    setProblem("");
    try {
      await onSave(draft, opening.current.revision);
      close();
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fm-integrations-command">
      <Button
        ref={edit}
        variant="secondary"
        size="sm"
        onClick={() => {
          if (!saving) {
            if (draft === null) {
              opening.current = { revision, runs };
              setDraft(runs);
            } else close();
          }
        }}
        aria-expanded={draft !== null}
      >
        {m.integrationsMcpEditCommand()}
      </Button>
      {draft !== null && (
        <form
          aria-label={m.integrationsMcpEditCommand()}
          onSubmit={submit}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !saving) {
              event.stopPropagation();
              close();
            }
          }}
        >
          <div className="fm-forges-field">
            <label htmlFor={id}>{INTEGRATIONS_MCP_WORDS.runs}</label>
            <Input
              id={id}
              mono
              autoFocus
              autoComplete="off"
              spellCheck={false}
              value={draft}
              readOnly={saving}
              aria-invalid={tooLong || undefined}
              aria-describedby={`${id}-hint ${id}-status`}
              onChange={(event) => {
                setDraft(event.target.value);
                setProblem("");
              }}
            />
          </div>
          <p id={`${id}-hint`}>{m.integrationsMcpEditHint()}</p>
          <p id={`${id}-status`} role="status">
            {tooLong ? m.integrationsMcpRunsTooLong({ max: formatNumber(MCP_RUNS_MAX) }) : problem}
          </p>
          <div className="fm-forges-aside-actions">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              pending={saving}
              pendingLabel={INTEGRATIONS_MCP_WORDS.connecting}
              disabled={!ready}
            >
              {m.integrationsMcpEditSave()}
            </Button>
            <Button variant="ghost" size="sm" disabled={saving} onClick={close}>
              {INTEGRATIONS_MCP_WORDS.cancel}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
