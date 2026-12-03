// The school's documents, split into sections and searched with BM25.
// Lexical search is enough for a few dozen pages and needs no embedding service; for a larger
// knowledge base the same interface can sit on top of a vector index.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface Chunk {
  id: string;
  source: string;
  title: string;
  text: string;
}

const STOP = new Set(("si sau de la in cu pe pentru din care ce un o este sunt e a al ai ale cel cea mai " +
  "и в во на с по для что как это не а the a an of to in for and or is are").split(" "));

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD").replace(/\p{Mn}/gu, "") // ă -> a, ș -> s (Cyrillic й loses its breve, harmless for search)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w.length > 5 ? w.slice(0, 5) : w)); // crude stemming: "lecții", "lecția", "lecțiile" meet at "lecti"
}

export function loadChunks(dir: string): Chunk[] {
  const chunks: Chunk[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".md")).sort()) {
    const md = readFileSync(join(dir, file), "utf8");
    const docTitle = /^# (.+)$/m.exec(md)?.[1] ?? file;
    const parts = md.split(/^## /m);
    parts.forEach((part, i) => {
      if (i === 0) {
        const intro = part.replace(/^# .+$/m, "").trim();
        if (intro) chunks.push({ id: `${file}#0`, source: file, title: docTitle, text: intro });
        return;
      }
      const [title, ...body] = part.split("\n");
      chunks.push({ id: `${file}#${i}`, source: file, title: `${docTitle} / ${title.trim()}`, text: body.join("\n").trim() });
    });
  }
  return chunks;
}

export class Index {
  private docs: { chunk: Chunk; tf: Map<string, number>; len: number }[];
  private df = new Map<string, number>();
  private avgLen: number;

  readonly chunks: Chunk[];

  constructor(chunks: Chunk[]) {
    this.chunks = chunks;
    this.docs = chunks.map((chunk) => {
      const tf = new Map<string, number>();
      const toks = tokenize(`${chunk.title} ${chunk.text}`);
      for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      return { chunk, tf, len: toks.length };
    });
    this.avgLen = this.docs.reduce((s, d) => s + d.len, 0) / Math.max(1, this.docs.length);
  }

  search(query: string, k = 3): { chunk: Chunk; score: number }[] {
    const q = [...new Set(tokenize(query))];
    const n = this.docs.length;
    const k1 = 1.4;
    const b = 0.75;
    return this.docs
      .map(({ chunk, tf, len }) => {
        let score = 0;
        for (const t of q) {
          const f = tf.get(t);
          if (!f) continue;
          const idf = Math.log(1 + (n - this.df.get(t)! + 0.5) / (this.df.get(t)! + 0.5));
          score += (idf * f * (k1 + 1)) / (f + k1 * (1 - b + (b * len) / this.avgLen));
        }
        return { chunk, score };
      })
      .filter((r) => r.score > 0)
      .sort((a, b2) => b2.score - a.score)
      .slice(0, k);
  }
}
