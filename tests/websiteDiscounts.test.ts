import assert from "node:assert/strict";
import { test } from "node:test";
import { lineDiscountCut } from "../lib/orderDiscount.ts";
import { discountsByProduct, isWebsiteDiscount, websiteLineDiscount, type WebsiteDiscount } from "../lib/websiteDiscounts.ts";

// What walk-in customers are charged while the website has an offer.
const d = (o: Partial<WebsiteDiscount> = {}): WebsiteDiscount => ({ rulifyProductId: null, slug: "puffer-jacket", name: "Puffer Jacket", percent: 20, fullPrice: 5000, price: 4000, endsAt: null, ...o });
const charged = (price: number, w?: WebsiteDiscount) => price - lineDiscountCut(websiteLineDiscount(w, price), price);

test("the same % comes off the shop's price", () => {
  assert.equal(charged(5000, d()), 4000);
  assert.equal(charged(5500, d()), 4400); // the shop's own price is higher
  assert.equal(charged(5000, undefined), 5000);
});
test("never discounted twice", () => {
  assert.equal(charged(4000, d()), 4000);
  assert.equal(charged(3500, d()), 3500);
});
test("charges the website's exact price when a % would round differently", () => {
  assert.equal(charged(1230, d({ percent: 5, fullPrice: 1230, price: 1169 })), 1169);
});
test("an amount off, and never below 0", () => {
  assert.equal(charged(2350, d({ percent: null, fullPrice: 2350, price: 1999 })), 1999);
  assert.equal(charged(300, d({ percent: null, fullPrice: 700, price: 200 })), 0);
});
test("matches by link, then SKU, then name; ended offers are dropped", () => {
  const products = [{ id: "a", sku: "puffer-jacket", name: "Old name" }, { id: "b", sku: "X1", name: "Linen Pant" }];
  const at = Date.parse("2027-01-02T00:00:00Z");
  assert.deepEqual([...discountsByProduct(products, [d({ rulifyProductId: "b" })], at).keys()], ["b"]);
  assert.deepEqual([...discountsByProduct(products, [d({ rulifyProductId: "gone" }), d({ slug: "linen-pants", name: "linen pant" })], at).keys()], ["a", "b"]);
  assert.equal(discountsByProduct(products, [d({ endsAt: "2027-01-02T00:00:00Z" })], at).size, 0);
  assert.equal(discountsByProduct(products, [d({ endsAt: "2027-01-02T00:00:01Z" })], at).size, 1);
});
test("anything malformed is refused", () => {
  assert.ok(isWebsiteDiscount(d()));
  for (const bad of [null, {}, d({ percent: 0 }), d({ percent: 120 }), d({ price: 5000 }), d({ price: NaN }), d({ endsAt: "soon" })]) assert.ok(!isWebsiteDiscount(bad));
});
