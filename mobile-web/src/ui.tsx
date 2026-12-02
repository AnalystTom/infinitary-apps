import type { UseMutationResult } from "@tanstack/react-query";
import type { FormEvent, ReactNode } from "react";
import { Icon } from "./icons.tsx";

export function Loading({ what }: { what: string }) {
  return (
    <div className="loading" role="status">
      <span className="spinner" aria-hidden="true" />
      Loading {what}…
    </div>
  );
}

export function Problem({ error, retry }: { error: Error; retry?: () => void }) {
  return (
    <div className="problem" role="alert">
      <p>{error.message}</p>
      {retry ? (
        <button type="button" className="secondary small" onClick={retry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

export function Empty({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="empty">
      {title ? <p className="empty-title">{title}</p> : null}
      <p>{children}</p>
    </div>
  );
}

export function whenOf(iso: string | number): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const minutes = Math.round((Date.now() - at.getTime()) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return at.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function clockOf(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function dayOf(at: number): string {
  const day = new Date(at);
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  if (day.toDateString() === today.toDateString()) return "Today";
  if (day.toDateString() === yesterday.toDateString()) return "Yesterday";
  return day.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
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
    if (!text || send.isPending) return;
    form.reset();
    send.mutate(text, {
      onError: () => {
        const field = form.elements.namedItem("text");
        if (field instanceof HTMLTextAreaElement && field.value === "") field.value = text;
      },
    });
  }

  return (
    <form className="composer" onSubmit={submit}>
      <div className="composer-row">
        <textarea
          aria-label={label}
          name="text"
          rows={1}
          placeholder={placeholder}
          enterKeyHint="send"
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <button type="submit" className="send" aria-label={sendLabel} disabled={send.isPending}>
          <Icon name="send" size={20} />
        </button>
      </div>
      {send.error ? (
        <p className="inline-problem" role="alert">
          Not sent: {send.error.message}
        </p>
      ) : null}
    </form>
  );
}
