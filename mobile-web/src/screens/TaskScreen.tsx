import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type TaskButton } from "../api.ts";
import { Composer, Empty, Loading, Problem, whenOf } from "../ui.tsx";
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

  return (
    <article className="task-detail">
      <a className="back" href="#/tasks">
        ‹ Tasks
      </a>
      <p className="key">
        {shown.key} · {laneLabel}
        {shown.activity ? ` · ${shown.activity}` : ""}
      </p>
      <h2>{shown.title}</h2>
      <div className="actions">
        {(BUTTONS_BY_LANE[shown.lane] ?? []).map(({ button, label }) => (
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
      {press.error ? <p className="inline-problem" role="alert">{press.error.message}</p> : null}
      {shown.blocked_by.length > 0 ? <p className="meta">Waits on {shown.blocked_by.join(", ")}</p> : null}
      <h3>Goal</h3>
      <div className="body">{shown.goal || "No goal written."}</div>
      {shown.outcome ? (
        <>
          <h3>Outcome</h3>
          <div className="body">{shown.outcome}</div>
        </>
      ) : null}
      {shown.lane === "working" ? (
        <Composer label="Steer the crewmate" placeholder="Tell the crewmate what to change" send={steer} sendLabel="Steer" />
      ) : null}
      <h3>Crewmate</h3>
      {crewmate.isPending ? <Loading what="the crewmate's record" /> : null}
      {crewmate.error ? <Problem error={crewmate.error} retry={() => void crewmate.refetch()} /> : null}
      {crewmate.data?.length === 0 ? <Empty>No crewmate has worked on it yet.</Empty> : null}
      <ol className="lines">
        {crewmate.data?.map((line, index) => (
          <li key={`${line.at}-${index}`} className={`line line-${line.kind}`}>
            <span className="meta">
              {line.kind} · {whenOf(line.at)}
            </span>
            <p>{line.text}</p>
          </li>
        ))}
      </ol>
    </article>
  );
}
