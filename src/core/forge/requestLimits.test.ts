import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ForgeError } from "./forge";
import { BitbucketClient } from "./providers/bitbucket/client";
import { DataCenterClient } from "./providers/bitbucket/dataCenterClient";
import { conditionalGets } from "./providers/github/conditionalGets";
import { GitHubForge } from "./providers/github/githubForge";
import { GitLabClient } from "./providers/gitlab/client";

// Intent: a request to where the project lives fails at its time limit, its
// answer's body included, on every provider. Two crewmate requests once waited
// half a day on a GitHub read whose answer never finished reading.

const LIMIT_MS = 30_000;

type Stall = "no-answer" | "body-never-ends";

/**
 * A host that stalls every request. `body-never-ends` sends a JSON answer's
 * headers and a first part of its list, the way GitHub starts a run listing,
 * then never sends the rest.
 */
async function stallingHost(stall: Stall) {
  const open = new Set<ServerResponse>();
  let reached!: () => void;
  const requested = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const server = createServer((_req, res) => {
    open.add(res);
    if (stall === "body-never-ends") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", ETag: '"w1"' });
      res.write('{"total_count":100,"workflow_runs":[{"id":1,"status":"completed"}');
    }
    reached();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requested,
    close: async () => {
      for (const res of open) res.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** The fetch each client is given, noting when an answer's headers reached it. */
function watchedFetch() {
  let arrived!: () => void;
  const headers = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fetch(input, init);
    arrived();
    return response;
  }) as typeof fetch;
  return { fetcher, headers };
}

const token = async () => "fixture-token";

const clients: Record<string, (url: string, fetcher: typeof fetch) => () => Promise<unknown>> = {
  // The app's GitHub client reads through the shared conditional-read store, as it does at home.
  GitHub: (url, fetcher) => {
    const forge = new GitHubForge(
      { kind: "github", host: "github.com", dir: "" },
      { token, fetch: conditionalGets(fetcher), apiBaseUrl: url },
    );
    return () => forge.api.call("GET", "/repos/octo/meter/actions/runs?head_sha=abc&per_page=100");
  },
  GitLab: (url, fetcher) => {
    const client = new GitLabClient("gitlab.com", { token, fetch: fetcher, apiBaseUrl: url });
    return () => client.call("GET", "/projects/octo%2Fmeter/pipelines");
  },
  "Bitbucket Cloud": (url, fetcher) => {
    const client = new BitbucketClient("bitbucket.org", { token, fetch: fetcher, apiBaseUrl: url });
    return () => client.call("GET", "/repositories/octo/meter/pipelines");
  },
  "Bitbucket Data Center": (url, fetcher) => {
    const client = new DataCenterClient("bitbucket.example.com", {
      token,
      fetch: fetcher,
      serverUrl: url,
    });
    return () => client.call("GET", "/rest/api/latest/projects/OCTO/repos/meter/commits");
  },
};

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  vi.useRealTimers();
  await close?.();
  close = undefined;
});

/** Whether `pending` has settled, after the event loop has had its turn. */
async function settled(pending: Promise<unknown>): Promise<boolean> {
  let done = false;
  pending.then(
    () => {
      done = true;
    },
    () => {
      done = true;
    },
  );
  await new Promise((resolve) => setImmediate(resolve));
  return done;
}

describe("a request to where the project lives ends at its time limit", () => {
  for (const [name, client] of Object.entries(clients)) {
    for (const stall of ["no-answer", "body-never-ends"] as const) {
      it(`${name}: a host that ${stall === "no-answer" ? "never answers" : "never finishes the body"} fails as transient at ${LIMIT_MS / 1000} seconds`, async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        const host = await stallingHost(stall);
        close = host.close;
        const { fetcher, headers } = watchedFetch();
        const pending = client(host.url, fetcher)();
        pending.catch(() => {});
        await host.requested;
        if (stall === "body-never-ends") await headers;

        vi.advanceTimersByTime(LIMIT_MS - 1);
        expect(await settled(pending)).toBe(false);
        vi.advanceTimersByTime(1);

        const failure = await pending.then(
          () => undefined,
          (caught: unknown) => caught,
        );
        expect(failure).toBeInstanceOf(ForgeError);
        expect((failure as ForgeError).failure).toBe("transient");
      });
    }
  }
});
