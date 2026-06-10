import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createServer } from "../src/server";

let baseUrl: string;
let stop: () => void;

beforeAll(() => {
  process.env.KINDERGARTEN_SEED = "0";
  const { server } = createServer({ dbPath: ":memory:", port: 0 });
  baseUrl = server.url.origin;
  stop = () => server.stop(true);
});

afterAll(() => stop());

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}

describe("teachers", () => {
  test("create, list, update, delete", async () => {
    const created = await call("POST", "/teachers", { name: "Ms. Reyes", role: "Lead Teacher" });
    expect(created.status).toBe(201);
    const id = created.data.id;

    const list = await call("GET", "/teachers");
    expect(list.data.map((t: any) => t.name)).toContain("Ms. Reyes");

    const updated = await call("PUT", `/teachers/${id}`, { name: "Ms. Reyes", email: "r@kg.test" });
    expect(updated.status).toBe(200);

    const deleted = await call("DELETE", `/teachers/${id}`);
    expect(deleted.status).toBe(200);
    expect((await call("DELETE", `/teachers/${id}`)).status).toBe(404);
  });

  test("rejects missing name", async () => {
    expect((await call("POST", "/teachers", { name: "  " })).status).toBe(400);
  });
});

describe("groups and children", () => {
  let groupId: number;

  test("group CRUD with validation", async () => {
    expect((await call("POST", "/groups", { name: "Bees", capacity: 0 })).status).toBe(400);
    expect((await call("POST", "/groups", { name: "Bees", capacity: 2, teacher_id: 9999 })).status).toBe(400);

    const created = await call("POST", "/groups", { name: "Bees", capacity: 2 });
    expect(created.status).toBe(201);
    groupId = created.data.id;
  });

  test("children CRUD, search, and capacity enforcement", async () => {
    const child = (first: string, last: string) =>
      call("POST", "/children", { first_name: first, last_name: last, group_id: groupId });

    expect((await child("Maya", "Lin")).status).toBe(201);
    expect((await child("Tom", "Ito")).status).toBe(201);

    // Group capacity is 2 — a third child must be rejected.
    const overflow = await child("Zoe", "Park");
    expect(overflow.status).toBe(400);
    expect(overflow.data.error).toContain("capacity");

    const search = await call("GET", "/children?search=Maya");
    expect(search.data).toHaveLength(1);
    expect(search.data[0].group_name).toBe("Bees");

    // Capacity can't drop below current enrollment.
    expect((await call("PUT", `/groups/${groupId}`, { name: "Bees", capacity: 1 })).status).toBe(400);

    // Group with enrolled children can't be deleted.
    expect((await call("DELETE", `/groups/${groupId}`)).status).toBe(400);
  });

  test("rejects invalid birth date", async () => {
    const res = await call("POST", "/children", {
      first_name: "Bad",
      last_name: "Date",
      birth_date: "not-a-date",
    });
    expect(res.status).toBe(400);
  });
});

describe("attendance", () => {
  test("mark, upsert, clear, and validate", async () => {
    const created = await call("POST", "/children", { first_name: "Ada", last_name: "Wong" });
    const childId = created.data.id;
    const date = "2026-06-10";

    expect((await call("POST", "/attendance", { child_id: childId, date, status: "tardy" })).status).toBe(400);
    expect((await call("POST", "/attendance", { child_id: childId, date: "junk", status: "present" })).status).toBe(400);
    expect((await call("POST", "/attendance", { child_id: 9999, date, status: "present" })).status).toBe(400);

    expect((await call("POST", "/attendance", { child_id: childId, date, status: "present" })).status).toBe(200);
    // Same child + date upserts rather than duplicating.
    expect((await call("POST", "/attendance", { child_id: childId, date, status: "late" })).status).toBe(200);

    const day = await call("GET", `/attendance?date=${date}`);
    const record = day.data.find((r: any) => r.child_id === childId);
    expect(record.status).toBe("late");

    expect((await call("POST", "/attendance", { child_id: childId, date, status: null })).status).toBe(200);
    const cleared = await call("GET", `/attendance?date=${date}`);
    expect(cleared.data.find((r: any) => r.child_id === childId).status).toBeNull();

    expect((await call("GET", "/attendance")).status).toBe(400);
  });
});

describe("stats and static files", () => {
  test("stats reflect data", async () => {
    const stats = await call("GET", "/stats");
    expect(stats.status).toBe(200);
    expect(stats.data.children).toBeGreaterThan(0);
    expect(Array.isArray(stats.data.groupOccupancy)).toBe(true);
  });

  test("serves the SPA shell and blocks path traversal", async () => {
    const index = await fetch(baseUrl + "/");
    expect(index.status).toBe(200);
    expect(await index.text()).toContain("Sunshine Kindergarten");

    expect((await fetch(baseUrl + "/app.js")).status).toBe(200);
    expect((await fetch(baseUrl + "/../package.json")).status).toBe(404);
    expect((await fetch(baseUrl + "/%2e%2e/package.json")).status).toBe(404);
  });
});
