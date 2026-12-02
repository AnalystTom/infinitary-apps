import { useQuery } from "@tanstack/react-query";
import { api } from "./api.ts";
import { Icon } from "./icons.tsx";
import { useLiveState } from "./live.ts";
import { hrefOf, type Place, usePlace } from "./router.ts";
import { Activity } from "./screens/Activity.tsx";
import { CardScreen } from "./screens/CardScreen.tsx";
import { Cards } from "./screens/Cards.tsx";
import { Chat } from "./screens/Chat.tsx";
import { TaskScreen } from "./screens/TaskScreen.tsx";
import { Tasks } from "./screens/Tasks.tsx";

type Tab = "chat" | "cards" | "tasks" | "activity";

const TABS: { tab: Tab; label: string; icon: Tab }[] = [
  { tab: "chat", label: "Chat", icon: "chat" },
  { tab: "cards", label: "Cards", icon: "cards" },
  { tab: "tasks", label: "Tasks", icon: "tasks" },
  { tab: "activity", label: "Activity", icon: "activity" },
];

const TITLES: Record<Place["screen"], string> = {
  chat: "First mate",
  cards: "Waiting on you",
  tasks: "Tasks",
  activity: "Activity",
  card: "Card",
  task: "Task",
};

const LIVE_WORDS = { connecting: "Connecting", live: "Live", offline: "Reconnecting" } as const;

function Screen({ place }: { place: Place }) {
  if (place.screen === "card") return <CardScreen key={place.id} id={place.id} />;
  if (place.screen === "task") return <TaskScreen key={place.key} taskKey={place.key} />;
  if (place.screen === "tasks") return <Tasks lane={place.lane} />;
  if (place.screen === "cards") return <Cards />;
  if (place.screen === "activity") return <Activity />;
  return <Chat />;
}

function tabOf(place: Place): Tab {
  if (place.screen === "card") return "cards";
  if (place.screen === "task") return "tasks";
  return place.screen;
}

function backOf(place: Place): Place | null {
  if (place.screen === "card") return { screen: "cards" };
  if (place.screen === "task") return { screen: "tasks" };
  return null;
}

export function App() {
  const place = usePlace();
  const live = useLiveState();
  const cards = useQuery({ queryKey: ["cards"], queryFn: api.cards });
  const waiting = cards.data?.length ?? 0;
  const tab = tabOf(place);
  const back = backOf(place);

  return (
    <div className={`app app-${place.screen}`}>
      <header className="top">
        {back ? (
          <a className="top-back" href={hrefOf(back)} aria-label="Back">
            <Icon name="back" />
          </a>
        ) : (
          <img className="top-icon" src="/icon.svg" alt="" width={28} height={28} />
        )}
        <h1>{TITLES[place.screen]}</h1>
        <span className={`live live-${live}`} role="status" aria-label={`Connection: ${LIVE_WORDS[live]}`}>
          {LIVE_WORDS[live]}
        </span>
      </header>
      <main className="screen">
        <Screen place={place} />
      </main>
      <nav className="tabs" aria-label="Sections">
        {TABS.map(({ tab: target, label, icon }) => (
          <a
            key={target}
            href={hrefOf(target === "tasks" ? { screen: "tasks" } : { screen: target })}
            className={tab === target ? "tab current" : "tab"}
            aria-current={tab === target ? "page" : undefined}
          >
            <span className="tab-icon">
              <Icon name={icon} />
              {target === "cards" && waiting > 0 ? <span className="dot-badge">{waiting}</span> : null}
            </span>
            <span className="tab-label">{label}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}
