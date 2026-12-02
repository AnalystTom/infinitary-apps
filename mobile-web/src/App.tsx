import { useQuery } from "@tanstack/react-query";
import { api } from "./api.ts";
import { useLiveState } from "./live.ts";
import { hrefOf, type Place, usePlace } from "./router.ts";
import { Activity } from "./screens/Activity.tsx";
import { CardScreen } from "./screens/CardScreen.tsx";
import { Home } from "./screens/Home.tsx";
import { TaskScreen } from "./screens/TaskScreen.tsx";
import { Tasks } from "./screens/Tasks.tsx";

const TABS: { place: Place; label: string }[] = [
  { place: { screen: "home" }, label: "Home" },
  { place: { screen: "tasks" }, label: "Tasks" },
  { place: { screen: "activity" }, label: "Activity" },
];

const LIVE_WORDS = { connecting: "Connecting", live: "Live", offline: "Reconnecting" } as const;

function Screen({ place }: { place: Place }) {
  if (place.screen === "card") return <CardScreen key={place.id} id={place.id} />;
  if (place.screen === "task") return <TaskScreen key={place.key} taskKey={place.key} />;
  if (place.screen === "tasks") return <Tasks />;
  if (place.screen === "activity") return <Activity />;
  return <Home />;
}

function tabOf(place: Place): Place["screen"] {
  if (place.screen === "card") return "home";
  if (place.screen === "task") return "tasks";
  return place.screen;
}

export function App() {
  const place = usePlace();
  const live = useLiveState();
  const cards = useQuery({ queryKey: ["cards"], queryFn: api.cards });
  const waiting = cards.data?.length ?? 0;
  const tab = tabOf(place);

  return (
    <div className="app">
      <header className="top">
        <h1>Infinitary</h1>
        <span className={`live live-${live}`} role="status" aria-label={`Connection: ${LIVE_WORDS[live]}`}>
          {LIVE_WORDS[live]}
        </span>
      </header>
      <main className="screen">
        <Screen place={place} />
      </main>
      <nav className="tabs" aria-label="Sections">
        {TABS.map(({ place: target, label }) => (
          <a
            key={label}
            href={hrefOf(target)}
            className={tab === target.screen ? "tab current" : "tab"}
            aria-current={tab === target.screen ? "page" : undefined}
          >
            {label}
            {target.screen === "home" && waiting > 0 ? <span className="badge">{waiting}</span> : null}
          </a>
        ))}
      </nav>
    </div>
  );
}
