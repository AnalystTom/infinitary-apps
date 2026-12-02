import { useQuery } from "@tanstack/react-query";
import { api } from "../api.ts";
import { hrefOf } from "../router.ts";
import { Empty, Loading, Problem, whenOf } from "../ui.tsx";

export function Activity() {
  const activity = useQuery({ queryKey: ["activity"], queryFn: api.activity });
  if (activity.isPending) return <Loading what="activity" />;
  if (activity.error) return <Problem error={activity.error} retry={() => void activity.refetch()} />;
  if (activity.data.length === 0) return <Empty title="Nothing has happened yet">Work your crew does shows up here.</Empty>;
  return (
    <ol className="timeline" aria-label="Activity, newest first">
      {[...activity.data].reverse().map((line, index) => (
        <li key={`${line.when}-${index}`} className={`event event-${line.kind}`}>
          <span className="event-dot" aria-hidden="true" />
          <div className="event-body">
            <p>{line.text}</p>
            <span className="muted small">
              {whenOf(line.when)}
              {line.task ? (
                <>
                  {" · "}
                  <a href={hrefOf({ screen: "task", key: line.task })}>{line.task}</a>
                </>
              ) : null}
            </span>
          </div>
        </li>
      ))}
    </ol>
  );
}
