import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Round } from "../api.ts";
import { hrefOf } from "../router.ts";
import { Composer, Empty, Loading, Problem } from "../ui.tsx";

function withoutContext(text: string): string {
  return text.split("\nCurrent settings (context, not permission)")[0]?.trim() ?? text;
}

function RoundView({ round }: { round: Round }) {
  if (round.kind === "choice") {
    return (
      <li className="round choice">
        <p>
          You chose <strong>{round.label}</strong> on{" "}
          <a href={hrefOf({ screen: "card", id: round.card.id })}>{round.card.title}</a>
        </p>
      </li>
    );
  }
  const reply = round.reply?.words ?? round.reply?.text ?? (round.kind === "reply" ? round.answer?.text : undefined);
  return (
    <li className="round">
      {round.kind === "reply" ? (
        <a className="about" href={hrefOf({ screen: "card", id: round.card.id })}>
          On: {round.card.title}
        </a>
      ) : null}
      <p className="bubble you">{withoutContext(round.you)}</p>
      {reply ? <p className="bubble mate">{reply}</p> : null}
    </li>
  );
}

export function Home() {
  const queryClient = useQueryClient();
  const cards = useQuery({ queryKey: ["cards"], queryFn: api.cards });
  const conversation = useQuery({ queryKey: ["conversation"], queryFn: api.conversation });
  const say = useMutation({
    mutationFn: (text: string) => api.say(text),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["conversation"] }),
  });

  return (
    <div className="home">
      <section aria-labelledby="cards-heading">
        <h2 id="cards-heading">Waiting on you</h2>
        {cards.isPending ? <Loading what="cards" /> : null}
        {cards.error ? <Problem error={cards.error} retry={() => void cards.refetch()} /> : null}
        {cards.data?.length === 0 ? <Empty>Nothing waits on you.</Empty> : null}
        {cards.data && cards.data.length > 0 ? (
          <ul className="list">
            {cards.data.map((card) => (
              <li key={card.id}>
                <a className="row" href={hrefOf({ screen: "card", id: card.id })}>
                  <span className={`kind kind-${card.kind}`}>{card.kind}</span>
                  <span className="title">{card.title}</span>
                  {card.from ? <span className="meta">{card.from}</span> : null}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      <section aria-labelledby="mate-heading" className="conversation">
        <h2 id="mate-heading">Your first mate</h2>
        <Composer label="Message your first mate" placeholder="Message your first mate" send={say} />
        {conversation.isPending ? <Loading what="the conversation" /> : null}
        {conversation.error ? (
          <Problem error={conversation.error} retry={() => void conversation.refetch()} />
        ) : null}
        {conversation.data?.rounds.length === 0 ? <Empty>Say what you want done.</Empty> : null}
        {conversation.data ? (
          <ol className="rounds" aria-label="Conversation, newest first">
            {conversation.data.busy ? (
              <li className="round">
                <p className="bubble mate thinking" role="status">
                  Thinking…
                </p>
              </li>
            ) : null}
            {conversation.data.rounds.map((round) => (
              <RoundView key={round.id} round={round} />
            ))}
          </ol>
        ) : null}
      </section>
    </div>
  );
}
