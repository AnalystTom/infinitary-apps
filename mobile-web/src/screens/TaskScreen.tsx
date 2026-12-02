import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type TaskButton } from "../api.ts";
import { RichText } from "../rich.tsx";
import { Composer, Loading, Problem, whenOf } from "../ui.tsx";
import { LANES } from "./Tasks.tsx";

const BUTTONS_BY_LANE: Record<string, { button: TaskButton; label: string }[]> = {
  waiting: [{ button: "start", label: "Start" }, { button: "drop", label: "Drop" }],
  working: [
    { button: "interrupt", label: "Interrupt" },
    { button: "stop", label: "Stop" },
  ],
  queued: [
    { button: "start", label: "Start now" },
    { button: "unqueue", label: "Unqueue" },
    { button: "drop", label: "Drop" },
  ],
  backlog: [
    { button: "start", label: "Start" },
    { button: "queue", label: "Queue" },
    { button: "drop", label: "Drop" },
  ],
  done: [{ button: "continue", label: "Continue" }],
};

export function TaskScreen({ taskKey }: { taskKey: string }) {
  const queryClient = useQueryClient();
  const task = useQuery({ queryKey: ["task", taskKey], queryFn: () => api.task(taskKey) });
  const crewmate = useQuery({ queryKey: ["crewmate", taskKey], queryFn: () => api.crewmate(taskKey) });
  const refresh = () =>
    queryClient.invalidateQueries({ predicate: (query) => ["tasks", "task", "crewmate"].includes(String(query.queryKey[0])) });
  const press = useMutation({ mutationFn: (button: TaskButton) => api.pressTask(taskKey, button), onSuccess: refresh });
  const steer = useMutation({ mutationFn: (text: string) => api.steer(taskKey, text), onSuccess: refresh });

  if (task.isPending) return <Loading what="the task" />;
  if (task.error) return <Problem error={task.error} retry={() => void task.refetch()} />;
  const shown = task.data;
  const laneLabel = LANES.find((one) => one.lane === shown.lane)?.label ?? shown.status;
  const buttons = BUTTONS_BY_LANE[shown.lane] ?? [];

  return (
    <article className="detail">
      <div className="detail-head">
        <span className="task-key">{shown.key}</span>
        <span className={`pill pill-lane-${shown.lane || "other"}`}>{laneLabel}</span>
        {shown.activity ? <span className={`state state-${shown.activity}`}>{shown.activity}</span> : null}
      </div>
      <h2>{shown.title}</h2>
      {buttons.length > 0 ? (
        <div className="action-row">
          {buttons.map(({ button, label }) => (
            <button
              key={button}
              type="button"
              className={button === "start" || button === "continue" ? "primary" : "secondary"}
              disabled={press.isPending}
              onClick={() => press.mutate(button)}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
      {press.error ? <p className="inline-problem" role="alert">{press.error.message}</p> : null}
      {shown.blocked_by.length > 0 ? <p className="muted">Waits on {shown.blocked_by.join(", ")}</p> : null}
      {shown.lane === "working" ? (
        <Composer label="Steer the crewmate" placeholder="Tell the crewmate what to change" send={steer} sendLabel="Steer" />
      ) : null}
      <details className="panel" open>
        <summary>Goal</summary>
        <div className="prose">
          <RichText text={shown.goal || "No goal written."} />
        </div>
      </details>
      {shown.outcome ? (
        <details className="panel" open>
          <summary>Outcome</summary>
          <div className="prose">
            <RichText text={shown.outcome} />
          </div>
        </details>
      ) : null}
      <h3>Crewmate</h3>
      {crewmate.isPending ? <Loading what="the crewmate's record" /> : null}
      {crewmate.error ? <Problem error={crewmate.error} retry={() => void crewmate.refetch()} /> : null}
      {crewmate.data?.length === 0 ? <p className="muted small">No crewmate has worked on it yet.</p> : null}
      <ol className="timeline" aria-label="Crewmate record, newest first">
        {[...(crewmate.data ?? [])].reverse().map((line, index) => (
          <li key={`${line.at}-${index}`} className={`event event-${line.kind}`}>
            <span className="event-dot" aria-hidden="true" />
            <div className="event-body">
              <p className={line.kind === "tool" ? "mono" : undefined}>{line.text}</p>
              <span className="muted small">
                {line.kind} · {whenOf(line.at)}
              </span>
            </div>
          </li>
        ))}
      </ol>
    </article>
  );
}
