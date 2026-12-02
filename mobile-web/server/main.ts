import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AxiFailure, createAxi } from "./axi.ts";
import { createChangeFeed } from "./changes.ts";
import { BadRequest, type Body, routes } from "./routes.ts";

const config = {
  port: Number(process.env.MOBILE_WEB_PORT ?? 47710),
  host: process.env.MOBILE_WEB_HOST ?? "127.0.0.1",
  axiBin: process.env.MOBILE_WEB_AXI_BIN ?? "infinitary-axi",
  allowedLogins: new Set(
    (process.env.MOBILE_WEB_ALLOWED_LOGINS ?? "").split(",").map((one) => one.trim().toLowerCase()).filter(Boolean),
  ),
  staticDir: resolve(fileURLToPath(new URL("../dist", import.meta.url))),
};

if (config.allowedLogins.size === 0) {
  console.error("Set MOBILE_WEB_ALLOWED_LOGINS to the Tailscale logins allowed in, such as you@example.com");
  process.exit(78);
}

const axi = createAxi(config.axiBin);
const attachChanges = createChangeFeed(axi);

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
  ".json": "application/json",
};

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy":
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
};

function sendJson(response: ServerResponse, status: number, data: unknown) {
  response.writeHead(status, { ...SECURITY_HEADERS, "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(data));
}

function loginOf(request: IncomingMessage): string | null {
  const login = request.headers["tailscale-user-login"];
  return typeof login === "string" ? login.toLowerCase() : null;
}

async function bodyOf(request: IncomingMessage): Promise<Body> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > 256 * 1024) throw new BadRequest("Too much to send at once");
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new BadRequest("Send an object");
    return parsed as Body;
  } catch (error) {
    throw error instanceof BadRequest ? error : new BadRequest("Send JSON");
  }
}

async function serveApi(request: IncomingMessage, response: ServerResponse, url: URL) {
  if (request.method === "POST" && request.headers["content-type"] !== "application/json") {
    return sendJson(response, 415, { error: "Send JSON", code: "UNSUPPORTED" });
  }
  if (request.method === "GET" && url.pathname === "/api/changes") return attachChanges(response);
  if (request.method === "GET" && url.pathname === "/api/me") return sendJson(response, 200, { login: loginOf(request) });
  for (const one of routes) {
    if (one.method !== request.method) continue;
    const match = one.pattern.exec(url.pathname);
    if (!match) continue;
    try {
      const body = request.method === "POST" ? await bodyOf(request) : {};
      const [first = "", second = ""] = match.slice(1);
      return sendJson(response, 200, await one.handle(axi, [first, second], url.searchParams, body));
    } catch (error) {
      if (error instanceof BadRequest) return sendJson(response, 400, { error: error.message, code: "BAD_REQUEST" });
      if (error instanceof AxiFailure) return sendJson(response, error.status, { error: error.message, code: error.code });
      console.error(error);
      return sendJson(response, 500, { error: "Something went wrong on bigmachine1", code: "INTERNAL" });
    }
  }
  return sendJson(response, 404, { error: "No such request", code: "NOT_FOUND" });
}

async function serveFile(response: ServerResponse, pathname: string) {
  const wanted = normalize(join(config.staticDir, pathname === "/" ? "index.html" : pathname));
  const inside = wanted.startsWith(config.staticDir + "/");
  const file = inside && extname(wanted) ? wanted : join(config.staticDir, "index.html");
  try {
    const content = await readFile(file);
    const immutable = file.includes("/assets/");
    response.writeHead(200, {
      ...SECURITY_HEADERS,
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
      "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    });
    response.end(content);
  } catch {
    response.writeHead(404, SECURITY_HEADERS);
    response.end("Not found");
  }
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://local");
  const login = loginOf(request);
  if (!login || !config.allowedLogins.has(login)) {
    return sendJson(response, 403, {
      error: "Open this page through Tailscale, signed in as the owner of bigmachine1.",
      code: "FORBIDDEN",
    });
  }
  if (url.pathname.startsWith("/api/")) return void serveApi(request, response, url);
  return void serveFile(response, url.pathname);
});

server.listen(config.port, config.host, () => {
  console.log(`Infinitary mobile web on http://${config.host}:${config.port}`);
});
