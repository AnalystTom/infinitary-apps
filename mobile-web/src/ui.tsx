import { type FormEvent, type ReactNode } from "react";
import type { UseMutationResult } from "@tanstack/react-query";

export function Loading({ what }: { what: string }) {
  return (
    <p className="quiet" role="status">
      Loading {what}…
    </p>
  );
}

export function Problem({ error, retry }: { error: Error; retry?: () => void }) {
  return (
    <div className="problem" role="alert">
      <p>{error.message}</p>
      {retry ? (
        <button type="button" className="secondary" onClick={retry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function whenOf(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const minutes = Math.round((Date.now() - at.getTime()) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return at.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

type ComposerProps = {
  label: string;
  placeholder: string;
  send: UseMutationResult<unknown, Error, string>;
  sendLabel?: string;
};

export function Composer({ label, placeholder, send, sendLabel = "Send" }: ComposerProps) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const text = String(new FormData(form).get("text") ?? "").trim();
    if (!text) return;
    send.mutate(text, { onSuccess: () => form.reset() });
  }

  return (
    <form className="composer" onSubmit={submit}>
      <label className="visually-hidden" htmlFor={`composer-${label}`}>
        {label}
      </label>
      <textarea
        id={`composer-${label}`}
        name="text"
        rows={1}
        placeholder={placeholder}
        disabled={send.isPending}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <button type="submit" disabled={send.isPending}>
        {send.isPending ? "Sending…" : sendLabel}
      </button>
      {send.error ? <p className="inline-problem" role="alert">{send.error.message}</p> : null}
      {send.isSuccess && !send.isPending ? <p className="sent" role="status">Sent</p> : null}
    </form>
  );
}
