# Optional local semantic search for the notebook

Diehao already has the right raw material for team memory: a Markdown
Global Notebook, group history, tags, pins, and keyword search. What it
does not have yet is a way to find a note when the user remembers the
idea but not the exact words. That is where local semantic search fits,
as an optional layer rather than a new dependency for everyone.

## A small, local-first design

1. Split notes and saved replies into short fragments with stable ids,
   keeping title, tags, group, author, and updated time as metadata.
2. Embed fragments locally. A deterministic hashing baseline works
   offline with no model download; a real local embedding model can
   replace it later without changing the index format.
3. Store vectors in a compact local index. [turbovec](https://github.com/RyanCodrai/turbovec)
   is one MIT-licensed option: a Rust vector index with 2- or 4-bit
   compressed embeddings, so a large notebook stays small on disk.
4. Search hybrid, not vector-only: fuse keyword/BM25 ranking with
   vector ranking (for example reciprocal rank fusion), then rerank a
   short candidate pool exactly. Exact terms, names, and ids still win;
   paraphrases and cross-language matches (Chinese, English, Spanish)
   stop being invisible.
5. Return fragments, not whole notes, with the source note and score
   shown. The group only receives the few fragments that match, which
   saves quota compared with dumping the notebook into every round.

## Privacy and safety rules

- Indexing is opt-in and local. Notes never leave the device for search.
- Keep one index per corpus/profile, with an allowlist of what may be
  indexed. Secrets, passwords, and session material are never indexed.
- Deleting a note deletes its fragments and vectors in the same action.
- The index is a cache, not the source of truth: it can be rebuilt
  from the Markdown notebook at any time, and a corrupt index fails
  closed to plain keyword search.

## How to know it works

Measure recall against exact search on a small labelled set of real
queries (exact term, paraphrase, cross-language, tag + idea) before
shipping. Report index size, query latency, and recall@10 next to the
keyword baseline. If hybrid search does not beat keyword search on
that set, keep keyword search and drop the layer.

This is a design note, not a dependency proposal: no code changes, and
the app keeps working exactly as today for users who never enable it.
