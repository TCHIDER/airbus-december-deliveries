import test from "node:test";
import assert from "node:assert/strict";
import { delivery, sync } from "./tracker.mjs";

function item(route, status = "Delivered") {
  return { post: {
    uri: "at://example/post/abc",
    author: { did: "did:plc:hunvjqxtdm4w2vhitn6uzhpx" },
    record: { createdAt: "2026-12-17T10:00:00Z",
      text: "A321-251NX/LR, Example, D-ABCD, A6-XYZ (MSN 12345) | " + status + " " + route }
  }};
}

test("sites, escales et exclusions", () => {
  for (const site of ["TLS","XFW","MIR","YMX","MOB","BFM","TSN"])
    assert.ok(delivery(item(site + " - TER-DEL")));
  for (const route of ["TLS-TLS", "TLS-XFW", "CDG-DXB"])
    assert.equal(delivery(item(route)), undefined);
  assert.equal(delivery(item("TLS-DXB", "First Flight")), undefined);
  const old = item("TLS-DXB");
  old.post.record.createdAt = "2027-01-01T00:00:00Z";
  assert.equal(delivery(old), undefined);
});

test("pagination, reprise et dédoublonnage du relevé initial", async () => {
  const state = { counter: {}, stats: {}, decemberDeliveriesByMsn: { initial: { registrations: "A6XYZ" } } };
  const page = async url => ({ ok: true, json: () => ({
    feed: [item("TLS-DXB")], cursor: url.searchParams.has("cursor") ? null : "next"
  }) });
  await sync(state, page);
  await sync(state, page);
  assert.equal(state.stats.tracker.pages, 2);
  assert.equal(state.decemberDeliveriesByMsn.initial.msn, "12345");
  assert.equal(state.counter.decemberDelivered, 1);
  await assert.rejects(sync(state, async () => ({ok:false,status:429})), /429/);
});
