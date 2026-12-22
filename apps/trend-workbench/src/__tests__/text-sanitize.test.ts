import assert from "node:assert/strict";
import test from "node:test";

import {
  sanitizeDisplayText,
  sanitizeDisplayValue,
} from "../lib/text-sanitize.ts";

test("sanitizeDisplayText strips emoji, forbidden Unicode symbols, em dash and forbidden word", () => {
  const emoji = String.fromCodePoint(0x1f499);
  const arrow = String.fromCodePoint(0x2192);
  const check = String.fromCodePoint(0x2713);
  const emDash = String.fromCodePoint(0x2014);
  const raw = `妈妈${emoji}说：痛点A${arrow}痛点B ${check} 结论${emDash}待核验（大盘）`;

  const cleaned = sanitizeDisplayText(raw);
  assert.equal(cleaned.includes(emoji), false);
  assert.equal(cleaned.includes(arrow), false);
  assert.equal(cleaned.includes(check), false);
  assert.equal(cleaned.includes(emDash), false);
  assert.equal(cleaned.includes("大盘"), false);
  assert.match(cleaned, /全量样本/);
  assert.match(cleaned, /妈妈说/);
  assert.match(cleaned, /痛点A/);
  assert.match(cleaned, /痛点B/);
});

test("sanitizeDisplayValue recursively cleans nested objects and arrays without mutating numbers or booleans", () => {
  const emoji = String.fromCodePoint(0x1f499);
  const input = {
    quote: `真实原声${emoji}`,
    counts: { n: 288, ok: true },
    items: [{ text: `第一条${String.fromCodePoint(0x2192)}下一条` }, null],
  };
  const output = sanitizeDisplayValue(input);
  assert.equal(output.quote, "真实原声");
  assert.equal(output.counts.n, 288);
  assert.equal(output.counts.ok, true);
  assert.equal(output.items[0]?.text, "第一条下一条");
  assert.equal(output.items[1], null);
  // 原始对象不被就地改写。
  assert.equal(input.quote.includes(emoji), true);
});
