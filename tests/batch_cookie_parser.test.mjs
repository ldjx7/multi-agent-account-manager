import assert from "node:assert/strict";
import test from "node:test";
import { parseBatchCookieItems } from "../src/batch_cookie_parser.ts";

test("normalizes uploaded files and preserves their order before pasted input", () => {
  assert.deepEqual(
    parseBatchCookieItems("paste=cookie", [
      { alias: "  uploaded  ", rawCookies: "  session=one  " },
      { alias: "ignored", rawCookies: "  " },
    ]),
    [
      { alias: "uploaded", rawCookies: "session=one" },
      { alias: "", rawCookies: "paste=cookie" },
    ],
  );
});

test("parses newline-delimited aliases using pipe and four-dash separators", () => {
  assert.deepEqual(parseBatchCookieItems("first | a=1; b=2\nsecond----sid=xyz"), [
    { alias: "first", rawCookies: "a=1; b=2" },
    { alias: "second", rawCookies: "sid=xyz" },
  ]);
});

test("accepts arrays of cookie arrays and named cookie objects", () => {
  assert.deepEqual(parseBatchCookieItems('[[{"name":"sid","value":"a"}]]'), [
    { alias: "", rawCookies: '[{"name":"sid","value":"a"}]' },
  ]);
  assert.deepEqual(
    parseBatchCookieItems('[{"alias":" primary ","cookies":[{"name":"sid"}]},{"name":"backup","cookies":[]}]'),
    [
      { alias: "primary", rawCookies: '[{"name":"sid"}]' },
      { alias: "backup", rawCookies: "[]" },
    ],
  );
});

test("parses separator-delimited blocks with comment aliases", () => {
  assert.deepEqual(parseBatchCookieItems("# account one\nsid=1\n---\n# account two\nsid=2"), [
    { alias: "account one", rawCookies: "sid=1" },
    { alias: "account two", rawCookies: "sid=2" },
  ]);
});

test("keeps a Netscape cookie file intact", () => {
  const cookieFile = "# Netscape HTTP Cookie File\n.example.com\tTRUE\t/\tFALSE\t0\tsid\tvalue";
  assert.deepEqual(parseBatchCookieItems(cookieFile), [{ alias: "", rawCookies: cookieFile }]);
});

test("falls back to line parsing for incomplete JSON and ignores blank lines", () => {
  assert.deepEqual(parseBatchCookieItems("{broken\n\naccount|sid=1"), [
    { alias: "", rawCookies: "{broken" },
    { alias: "account", rawCookies: "sid=1" },
  ]);
});
