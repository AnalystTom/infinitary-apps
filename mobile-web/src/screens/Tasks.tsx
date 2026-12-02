import { useQuery } from "@tanstack/react-query";
import { api, type TaskRow } from "../api.ts";
import { hrefOf } from "../router.ts";
import { Empty, Loading, Problem } from "../ui.tsx";

export const LANES = [
  { lane: "waiting", label: "Waiting on you" },
  { lane: "working", label: "Working" },
  { lane: "queued", label: "Queued" },
  { lane: "backlog", label: "Backlog" },
  { lane: "done", label: "Done this week" },
] as const;

function TaskLink({ task }: { task: TaskRow }) {
  return (
    <a className="row" href={hrefOf({ screen: "task", key: task.key })}>
      <span className="key">{task.key}</span>
      <span className="title">{task.title}</span>
      {task.activity ? <span className="meta">{task.activity}</span> : null}
    </a>
  );
}

export function Tasks() {
  const tasks = useQuery({ queryKey: ["tasks"], queryFn: api.tasks });
  if (tasks.isPending) return <Loading what="tasks" />;
  if (tasks.error) return <Problem error={tasks.error} retry={() => void tasks.refetch()} />;
  if (tasks.data.length === 0) return <Empty>No tasks yet. Ask your first mate for something on Home.</Empty>;
  return (
    <div className="tasks">
      {LANES.map(({ lane, label }) => {
        const inLane = tasks.data.filter((task) => task.lane === lane);
        if (inLane.length === 0) return null;
        return (
          <section key={lane} aria-labelledby={`lane-${lane}`}>
            <h2 id={`lane-${lane}`}>
              {label} <span className="count">{inLane.length}</span>
            </h2>
            <ul className="list">
              {inLane.map((task) => (
                <li key={task.key}>
                  <TaskLink task={task} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
