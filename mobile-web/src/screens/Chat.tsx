import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Conversation, type Round } from "../api.ts";
import { Icon } from "../icons.tsx";
import { RichText } from "../rich.tsx";
import { hrefOf } from "../router.ts";
import { clockOf, Composer, dayOf, Empty, Loading, Problem } from "../ui.tsx";

function withoutContext(text: string): string {
  return text.split("\nCurrent settings (context, not permission)")[0]?.trim() ?? text;
}

function awaitingReply(conversation: Conversation | undefined): boolean {
  if (!conversation) return false;
  const newest = conversation.rounds[0];
  return conversation.busy || (newest?.kind === "message" && !newest.reply);
}

function CardChip({ id, title }: { id: string; title: string }) {
  return (
    <a className="card-chip" href={hrefOf({ screen: "card", id })}>
      <Icon name="cards" size={14} />
      <span>{title}</span>
    </a>
  );
}

function RoundView({ round }: { round: Round }) {
  if (round.kind === "choice") {
    return (
      <li className="system">
        <span>
          You chose <strong>{round.label}</strong>
        </span>
        <CardChip id={round.card.id} title={round.card.title} />
      </li>
    );
  }
  const reply =
    round.reply?.words ?? round.reply?.text ?? (round.kind === "reply" ? round.answer?.text : undefined);
  const replier = round.kind === "reply" && round.answer?.who === "crewmate" ? "Crewmate" : "First mate";
  return (
    <>
      <li className="message mine">
        {round.kind === "reply" ? <CardChip id={round.card.id} title={round.card.title} /> : null}
        <div className="bubble">
          <RichText text={withoutContext(round.you)} />
        </div>
        <span className="stamp">{clockOf(round.at)}</span>
      </li>
      {reply ? (
        <li className="message theirs">
          <span className="who">{replier}</span>
          <div className="bubble">
            <RichText text={reply} />
          </div>
        </li>
      ) : null}
    </>
  );
}

function Thread({ rounds }: { rounds: Round[] }) {
  const oldestFirst = [...rounds].reverse();
  return (
    <>
      {oldestFirst.map((round, index) => {
        const day = dayOf(round.at);
        const previous = oldestFirst[index - 1];
        return (
          <RoundGroup key={round.id} day={previous && dayOf(previous.at) === day ? null : day} round={round} />
        );
      })}
    </>
  );
}

function RoundGroup({ day, round }: { day: string | null; round: Round }) {
  return (
    <>
      {day ? (
        <li className="day" aria-hidden="true">
          {day}
        </li>
      ) : null}
      <RoundView round={round} />
    </>
  );
}

export function Chat() {
  const queryClient = useQueryClient();
  const cards = useQuery({ queryKey: ["cards"], queryFn: api.cards });
  const conversation = useQuery({
    queryKey: ["conversation"],
    queryFn: api.conversation,
    refetchInterval: (query) => (awaitingReply(query.state.data) ? 2_500 : 60_000),
  });
  const say = useMutation({
    mutationFn: (text: string) => api.say(text),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["conversation"] }),
  });
  const waiting = cards.data?.length ?? 0;
  const thinking = say.isPending || awaitingReply(conversation.data);

  return (
    <div className="chat">
      {waiting > 0 ? (
        <a className="waiting-banner" href={hrefOf({ screen: "cards" })}>
          <span className="badge">{waiting}</span>
          <span>{waiting === 1 ? "1 card waits on you" : `${waiting} cards wait on you`}</span>
          <Icon name="chevron" size={18} />
        </a>
      ) : null}
      <div className="messages">
        <ol className="thread" aria-label="Conversation with your first mate">
          {conversation.isPending ? (
            <li>
              <Loading what="the conversation" />
            </li>
          ) : null}
          {conversation.error ? (
            <li>
              <Problem error={conversation.error} retry={() => void conversation.refetch()} />
            </li>
          ) : null}
          {conversation.data?.rounds.length === 0 && !say.isPending ? (
            <li>
              <Empty title="Say what you want done">Your first mate plans it and hands the work to its crew.</Empty>
            </li>
          ) : null}
          {conversation.data ? <Thread rounds={conversation.data.rounds} /> : null}
          {say.isPending ? (
            <li className="message mine pending">
              <div className="bubble">
                <RichText text={say.variables ?? ""} />
              </div>
              <span className="stamp">Sending…</span>
            </li>
          ) : null}
          {thinking ? (
            <li className="message theirs">
              <div className="bubble typing" role="status" aria-label="Your first mate is thinking">
                <span />
                <span />
                <span />
              </div>
            </li>
          ) : null}
        </ol>
      </div>
      <Composer label="Message your first mate" placeholder="Message your first mate" send={say} />
    </div>
  );
}
