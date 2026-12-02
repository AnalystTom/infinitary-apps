import { useQuery } from "@tanstack/react-query";
import { api } from "../api.ts";
import { Icon } from "../icons.tsx";
import { hrefOf } from "../router.ts";
import { Empty, Loading, Problem } from "../ui.tsx";

export function Cards() {
  const cards = useQuery({ queryKey: ["cards"], queryFn: api.cards });
  if (cards.isPending) return <Loading what="cards" />;
  if (cards.error) return <Problem error={cards.error} retry={() => void cards.refetch()} />;
  if (cards.data.length === 0) {
    return <Empty title="Nothing waits on you.">New decisions and results from your crew show up here.</Empty>;
  }
  return (
    <ul className="tiles" aria-label="Cards waiting on you">
      {cards.data.map((card) => (
        <li key={card.id}>
          <a className="tile" href={hrefOf({ screen: "card", id: card.id })}>
            <span className="tile-top">
              <span className={`pill pill-${card.kind}`}>{card.kind}</span>
              {card.from ? <span className="muted">{card.from}</span> : null}
            </span>
            <span className="tile-title">{card.title}</span>
            <span className="tile-go">
              Open <Icon name="chevron" size={16} />
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
