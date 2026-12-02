import { useQuery } from "@tanstack/react-query";
import { api } from "../api.ts";
import { Icon } from "../icons.tsx";
import { hrefOf, type Lane } from "../router.ts";
import { Empty, Loading, Problem } from "../ui.tsx";

export const LANES: { lane: Lane; label: string }[] = [
  { lane: "waiting", label: "Waiting" },
  { lane: "working", label: "Working" },
  { lane: "queued", label: "Queued" },
  { lane: "backlog", label: "Backlog" },
  { lane: "done", label: "Done" },
];

export function Tasks({ lane }: { lane?: Lane }) {
  const tasks = useQuery({ queryKey: ["tasks"], queryFn: api.tasks });
  if (tasks.isPending) return <Loading what="tasks" />;
  if (tasks.error) return <Problem error={tasks.error} retry={() => void tasks.refetch()} />;
  if (tasks.data.length === 0) return <Empty title="No tasks yet">Ask your first mate for something in Chat.</Empty>;
  const counts = new Map(LANES.map(({ lane: one }) => [one, tasks.data.filter((task) => task.lane === one).length]));
  const shown = lane ?? LANES.find(({ lane: one }) => (counts.get(one) ?? 0) > 0)?.lane ?? "working";
  const inLane = tasks.data.filter((task) => task.lane === shown);

  return (
    <div className="tasks">
      <nav className="segments" aria-label="Task lanes">
        {LANES.map(({ lane: one, label }) => (
          <a
            key={one}
            href={hrefOf({ screen: "tasks", lane: one })}
            className={one === shown ? "segment current" : "segment"}
            aria-current={one === shown ? "page" : undefined}
          >
            {label}
            <span className="segment-count">{counts.get(one)}</span>
          </a>
        ))}
      </nav>
      {inLane.length === 0 ? <Empty>No tasks here.</Empty> : null}
      <ul className="rows" aria-label={`${LANES.find((one) => one.lane === shown)?.label} tasks`}>
        {inLane.map((task) => (
          <li key={task.key}>
            <a className="task-row" href={hrefOf({ screen: "task", key: task.key })}>
              <span className="task-text">
                <span className="task-key">{task.key}</span>
                <span className="task-title">{task.title}</span>
              </span>
              {task.activity ? <span className={`state state-${task.activity}`}>{task.activity}</span> : null}
              <Icon name="chevron" size={18} />
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
