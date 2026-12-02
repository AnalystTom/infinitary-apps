import { useQuery } from "@tanstack/react-query";
import { api } from "../api.ts";
import { hrefOf } from "../router.ts";
import { Empty, Loading, Problem, whenOf } from "../ui.tsx";

export function Activity() {
  const activity = useQuery({ queryKey: ["activity"], queryFn: api.activity });
  if (activity.isPending) return <Loading what="activity" />;
  if (activity.error) return <Problem error={activity.error} retry={() => void activity.refetch()} />;
  if (activity.data.length === 0) return <Empty>Nothing has happened yet.</Empty>;
  return (
    <ol className="activity" aria-label="Activity, newest first">
      {[...activity.data].reverse().map((line, index) => (
        <li key={`${line.when}-${index}`} className={`line line-${line.kind}`}>
          <span className="meta">
            {whenOf(line.when)}
            {line.task ? (
              <>
                {" · "}
                <a href={hrefOf({ screen: "task", key: line.task })}>{line.task}</a>
              </>
            ) : null}
          </span>
          <p>{line.text}</p>
        </li>
      ))}
    </ol>
  );
}
