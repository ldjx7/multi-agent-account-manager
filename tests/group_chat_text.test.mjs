import assert from "node:assert/strict";
import test from "node:test";

Object.defineProperty(globalThis, "document", {
  configurable: true,
  value: { documentElement: {}, title: "" },
});
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: { getItem: () => null, setItem: () => {} },
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { language: "en-US" },
});

const { extractComposerAtMentions } = await import("../src/group_chat/mentions.ts");
const { renderMessageTextWithMentions, formatMessageTextForCopy } = await import(
  "../src/group_chat/markdown.ts"
);

test("extracts and deduplicates explicitly disambiguated member mentions", () => {
  const member = {
    key: { providerId: "openai", uuid: "1234567890abcdef" },
    alias: "Alex",
    providerShort: "GPT",
  };
  assert.deepEqual(extractComposerAtMentions("Hi @Alex(GPT#123456) and @Alex", [member]), {
    hasMention: true,
    isAll: false,
    targets: [member.key],
    labels: ["Alex"],
  });
});

test("recognizes whole-group mentions and ignores embedded email-style at signs", () => {
  const member = {
    key: { providerId: "openai", uuid: "1234567890abcdef" },
    alias: "Alex",
    providerShort: "GPT",
  };
  assert.equal(extractComposerAtMentions("notify @all!", [member]).isAll, true);
  assert.equal(extractComposerAtMentions("mail@alex.example.com", [member]).hasMention, false);
});

test("escapes HTML while retaining supported Markdown formatting", () => {
  const html = renderMessageTextWithMentions('<img src=x onerror="run()"> **safe**', []);
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /<strong>safe<\/strong>/);
});

test("renders fenced code through the shared escaped code-block renderer", () => {
  const html = renderMessageTextWithMentions("```js\n<script>\n```", []);
  assert.match(html, /class="md-code-block"/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<code><script>/);
});

test("cleans internal option markers when copying message text", () => {
  assert.equal(
    formatMessageTextForCopy("A\n[[muse_options]]\n- one\n[[/muse_options]]\n[[hatch_widget:x]]\n\nB"),
    "A\n- one\n\nB",
  );
});
