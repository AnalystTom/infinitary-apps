import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { type Answers, api, type CardQuestion } from "../api.ts";
import { navigate } from "../router.ts";
import { Composer, Empty, Loading, Problem, whenOf } from "../ui.tsx";

function Question({ question }: { question: CardQuestion }) {
  const options = question.options ? question.options.split("|") : [];
  const label = question.name.replaceAll("_", " ");
  if ((question.kind === "radio" || question.kind === "checkbox") && options.length > 0) {
    return (
      <fieldset className="question">
        <legend>{label}</legend>
        {options.map((option) => (
          <label key={option} className="choice-option">
            <input type={question.kind} name={question.name} value={option} />
            {option.replaceAll("_", " ")}
          </label>
        ))}
      </fieldset>
    );
  }
  if (question.kind === "select") {
    return (
      <label className="question">
        {label}
        <select name={question.name} defaultValue="">
          <option value="">Choose…</option>
          {options.map((option) => (
            <option key={option} value={option}>
              {option.replaceAll("_", " ")}
            </option>
          ))}
        </select>
      </label>
    );
  }
  if (question.kind === "textarea" || question.name === "anything_else") {
    return (
      <label className="question">
        {label}
        <textarea name={question.name} rows={3} />
      </label>
    );
  }
  return (
    <label className="question">
      {label}
      <input type={question.kind === "number" ? "number" : "text"} name={question.name} />
    </label>
  );
}

function answersOf(form: HTMLFormElement): Answers {
  const answers: Answers = {};
  for (const [name, value] of new FormData(form)) {
    if (typeof value !== "string" || value.trim() === "") continue;
    answers[name] = [...(answers[name] ?? []), value];
  }
  return answers;
}

export function CardScreen({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const card = useQuery({ queryKey: ["card", id], queryFn: () => api.card(id) });
  const thread = useQuery({ queryKey: ["thread", id], queryFn: () => api.thread(id), enabled: !card.data?.closed });
  const refresh = () => queryClient.invalidateQueries({ predicate: (query) => ["cards", "card", "thread", "conversation"].includes(String(query.queryKey[0])) });
  const act = useMutation({
    mutationFn: ({ action, answers }: { action: string; answers: Answers }) =>
      api.act(id, action, card.data?.version, answers),
    onSuccess: async () => {
      await refresh();
      navigate({ screen: "home" });
    },
  });
  const close = useMutation({
    mutationFn: () => api.close(id),
    onSuccess: async () => {
      await refresh();
      navigate({ screen: "home" });
    },
  });
  const reply = useMutation({ mutationFn: (text: string) => api.reply(id, text), onSuccess: refresh });

  if (card.isPending) return <Loading what="the card" />;
  if (card.error) return <Problem error={card.error} retry={() => void card.refetch()} />;
  const shown = card.data;

  function press(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    if (!submitter?.value) return;
    act.mutate({ action: submitter.value, answers: answersOf(event.currentTarget) });
  }

  return (
    <article className="card-detail">
      <a className="back" href="#/">
        ‹ Home
      </a>
      <p className={`kind kind-${shown.kind}`}>{shown.kind}</p>
      <h2>{shown.title}</h2>
      {shown.from ? <p className="meta">From {shown.from}</p> : null}
      <div className="body">{shown.body}</div>
      {shown.closed ? (
        <Empty>This card is closed.</Empty>
      ) : (
        <form className="card-form" onSubmit={press}>
          {shown.questions.map((question) => (
            <Question key={question.name} question={question} />
          ))}
          {shown.actions.length > 0 ? (
            <div className="actions">
              {shown.actions.map((action) => (
                <button
                  key={action.id}
                  type="submit"
                  value={action.id}
                  className={action.recommended ? "primary" : "secondary"}
                  disabled={act.isPending}
                >
                  {action.label}
                </button>
              ))}
            </div>
          ) : null}
          {act.error ? <p className="inline-problem" role="alert">{act.error.message}</p> : null}
        </form>
      )}
      {!shown.closed ? (
        <section className="thread" aria-labelledby="thread-heading">
          <h3 id="thread-heading">Replies</h3>
          {thread.data?.length === 0 ? <Empty>No replies yet.</Empty> : null}
          <ol className="rounds">
            {thread.data?.map((line) => (
              <li key={`${line.at}-${line.who}`} className="round">
                <p className={line.who === "captain" || line.who === "you" ? "bubble you" : "bubble mate"}>
                  {line.text}
                </p>
                <span className="meta">
                  {line.who} · {whenOf(line.at)}
                </span>
              </li>
            ))}
          </ol>
          <Composer label="Reply on this card" placeholder="Reply on this card" send={reply} />
          <button type="button" className="secondary close" onClick={() => close.mutate()} disabled={close.isPending}>
            Close card
          </button>
          {close.error ? <p className="inline-problem" role="alert">{close.error.message}</p> : null}
        </section>
      ) : null}
    </article>
  );
}
