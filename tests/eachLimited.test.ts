import assert from "node:assert/strict";
import { test } from "node:test";
import { eachLimited } from "../lib/eachLimited.ts";

test("every item is done once, never more than the limit at a time", async () => {
  const done: number[] = [];
  let running = 0;
  let most = 0;
  await eachLimited(Array.from({ length: 23 }, (_, i) => i), 5, async i => {
    most = Math.max(most, ++running);
    await new Promise(resolve => setTimeout(resolve, i % 3));
    running -= 1;
    done.push(i);
  });
  assert.equal(most, 5);
  assert.deepEqual(done.sort((a, b) => a - b), Array.from({ length: 23 }, (_, i) => i));
});

test("no items, and fewer items than the limit", async () => {
  await eachLimited([], 5, async () => assert.fail());
  let count = 0;
  await eachLimited([1, 2], 5, async () => { count += 1; });
  assert.equal(count, 2);
});
