import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ARTICLE_DIRS = /(^|\/)(blog|posts|articles|guides|resources|learn)\//i;
const NOT_ARTICLE = /(^|\/)(README|CHANGELOG|CONTRIBUTING|AGENTS|CLAUDE|index|SKILL)\.mdx?$|(^|\/)(node_modules|test|tests|fixtures|floorplan|\.pr-proof|\.agents|\.claude|skills)\//i;
const ARTICLE_IMAGE = /^public\/images\/articles\//;
const PROSE_WORDS = 350;

const isArticlePath = (path, config) =>
  /\.mdx?$/i.test(path) && !NOT_ARTICLE.test(path) && (config.articleDirs ? config.articleDirs.some((dir) => path.startsWith(`${dir.replace(/\/$/, "")}/`)) : ARTICLE_DIRS.test(path));

const parts = (text) => /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
const field = (head, name) => new RegExp(`^${name}:\\s*["']?([\\w-]+)`, "m").exec(head)?.[1] ?? null;
const hashOf = (body) => createHash("sha256").update(body.replaceAll("\r\n", "\n").trim()).digest("hex");

const proseWords = (source) => {
  const text = [...source.matchAll(/>([^<>{}]{25,})</g), ...source.matchAll(/["'`]([A-Z][^"'`{}<>]{60,})["'`]/g)].map((match) => match[1]).join(" ");
  return text.split(/\s+/).filter(Boolean).length;
};

const HOW = "Put the text in RoBots Outrank first (articles.hand-over), then use Send to site, so the owner can edit it there";

export function articleProblems(root, files, config) {
  return files.flatMap(({ path, status }) => {
    const full = join(root, path);
    if (status === "D" || !existsSync(full)) return [];
    if (isArticlePath(path, config)) {
      const [, head, body] = parts(readFileSync(full, "utf8")) ?? [null, "", ""];
      const id = field(head, "outrank_article");
      if (!id) return status === "A" ? [`${path}: this article is not in RoBots Outrank. ${HOW}`] : [];
      if (field(head, "outrank_hash") !== hashOf(body)) return [`${path}: the text was changed outside RoBots Outrank. Make the edit on article ${id} there, and it updates this file`];
      return [];
    }
    if (status === "A" && /\.(tsx|jsx|astro|vue|svelte|html)$/i.test(path) && ARTICLE_DIRS.test(path) && !NOT_ARTICLE.test(path) && proseWords(readFileSync(full, "utf8")) >= PROSE_WORDS)
      return [`${path}: this page holds an article written into code, so the owner cannot edit it. ${HOW}, and render the Markdown file`];
    return [];
  });
}

export const isArticleOnly = (files, config) => files.length > 0 && files.every(({ path }) => isArticlePath(path, config) || ARTICLE_IMAGE.test(path)) && files.some(({ path }) => isArticlePath(path, config));
