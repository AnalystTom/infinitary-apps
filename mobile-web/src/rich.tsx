import { Fragment, type ReactNode } from "react";

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) return <code key={index}>{part.slice(1, -1)}</code>;
    return <Fragment key={index}>{part}</Fragment>;
  });
}

const BULLET = /^\s*[-*•]\s+/;

type Run = { list: boolean; lines: string[] };

function runsOf(text: string): Run[] {
  const runs: Run[] = [];
  for (const line of text.trim().split("\n")) {
    const list = BULLET.test(line);
    if (!list && line.trim() === "") {
      runs.push({ list: false, lines: [] });
      continue;
    }
    const last = runs.at(-1);
    if (last && last.list === list && (list || last.lines.length > 0)) last.lines.push(line);
    else runs.push({ list, lines: [line] });
  }
  return runs.filter((run) => run.lines.length > 0);
}

export function RichText({ text }: { text: string }) {
  return (
    <>
      {runsOf(text).map((run, index) =>
        run.list ? (
          <ul key={index}>
            {run.lines.map((line, lineIndex) => (
              <li key={lineIndex}>{inline(line.replace(BULLET, ""))}</li>
            ))}
          </ul>
        ) : (
          <p key={index}>
            {run.lines.map((line, lineIndex) => (
              <Fragment key={lineIndex}>
                {lineIndex > 0 ? <br /> : null}
                {inline(line)}
              </Fragment>
            ))}
          </p>
        ),
      )}
    </>
  );
}
