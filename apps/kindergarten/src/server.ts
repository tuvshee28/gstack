import type { Database } from "bun:sqlite";
import path from "node:path";
import { createDb, isEmpty, seedDemoData } from "./db";

const PUBLIC_DIR = path.join(import.meta.dir, "..", "public");
const ATTENDANCE_STATUSES = ["present", "late", "absent"] as const;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function badRequest(message: string): Response {
  return json({ error: message }, 400);
}

function notFound(): Response {
  return json({ error: "Not found" }, 404);
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optionalId(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

export interface ServerOptions {
  dbPath?: string;
  port?: number;
}

export function createServer(options: ServerOptions = {}) {
  const db = createDb(options.dbPath ?? path.join(import.meta.dir, "..", "kindergarten.db"));
  if (process.env.KINDERGARTEN_SEED !== "0" && isEmpty(db)) {
    seedDemoData(db);
  }

  const server = Bun.serve({
    port: options.port ?? Number(process.env.PORT ?? 3000),
    routes: {
      "/api/stats": () => json(getStats(db)),

      "/api/teachers": {
        GET: () =>
          json(
            db
              .query(
                `SELECT t.*, (SELECT count(*) FROM groups g WHERE g.teacher_id = t.id) AS group_count
                 FROM teachers t ORDER BY t.name`
              )
              .all()
          ),
        POST: async (req) => upsertTeacher(db, await req.json(), null),
      },
      "/api/teachers/:id": {
        PUT: async (req) => upsertTeacher(db, await req.json(), Number(req.params.id)),
        DELETE: (req) => deleteRow(db, "teachers", Number(req.params.id)),
      },

      "/api/groups": {
        GET: () => json(listGroups(db)),
        POST: async (req) => upsertGroup(db, await req.json(), null),
      },
      "/api/groups/:id": {
        PUT: async (req) => upsertGroup(db, await req.json(), Number(req.params.id)),
        DELETE: (req) => deleteGroup(db, Number(req.params.id)),
      },

      "/api/children": {
        GET: (req) => json(listChildren(db, new URL(req.url).searchParams)),
        POST: async (req) => upsertChild(db, await req.json(), null),
      },
      "/api/children/:id": {
        PUT: async (req) => upsertChild(db, await req.json(), Number(req.params.id)),
        DELETE: (req) => deleteRow(db, "children", Number(req.params.id)),
      },

      "/api/attendance": {
        GET: (req) => getAttendance(db, new URL(req.url).searchParams),
        POST: async (req) => markAttendance(db, await req.json()),
      },
    },

    fetch(req) {
      return serveStatic(new URL(req.url).pathname);
    },

    error(err) {
      if (err instanceof SyntaxError) return badRequest("Invalid JSON body");
      console.error(err);
      return json({ error: "Internal server error" }, 500);
    },
  });

  return { server, db };
}

async function serveStatic(pathname: string): Promise<Response> {
  const relative = pathname === "/" ? "index.html" : pathname.slice(1);
  const resolved = path.resolve(PUBLIC_DIR, relative);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== path.join(PUBLIC_DIR, "index.html")) {
    return notFound();
  }
  const file = Bun.file(resolved);
  if (!(await file.exists())) return notFound();
  return new Response(file);
}

function getStats(db: Database) {
  const today = new Date().toISOString().slice(0, 10);
  const count = (sql: string, ...params: (string | number)[]) =>
    (db.query<{ n: number }, (string | number)[]>(sql).get(...params) as { n: number }).n;

  return {
    children: count("SELECT count(*) AS n FROM children"),
    teachers: count("SELECT count(*) AS n FROM teachers"),
    groups: count("SELECT count(*) AS n FROM groups"),
    presentToday: count(
      "SELECT count(*) AS n FROM attendance WHERE date = ? AND status IN ('present', 'late')",
      today
    ),
    absentToday: count(
      "SELECT count(*) AS n FROM attendance WHERE date = ? AND status = 'absent'",
      today
    ),
    groupOccupancy: db
      .query(
        `SELECT g.id, g.name, g.capacity,
                (SELECT count(*) FROM children c WHERE c.group_id = g.id) AS enrolled
         FROM groups g ORDER BY g.name`
      )
      .all(),
  };
}

function upsertTeacher(db: Database, body: any, id: number | null): Response {
  const name = str(body.name);
  if (!name) return badRequest("Name is required");
  const role = str(body.role) || "Teacher";
  const email = str(body.email);
  const phone = str(body.phone);

  if (id === null) {
    const r = db
      .prepare("INSERT INTO teachers (name, role, email, phone) VALUES (?, ?, ?, ?)")
      .run(name, role, email, phone);
    return json({ id: r.lastInsertRowid }, 201);
  }
  const r = db
    .prepare("UPDATE teachers SET name = ?, role = ?, email = ?, phone = ? WHERE id = ?")
    .run(name, role, email, phone, id);
  return r.changes === 0 ? notFound() : json({ id });
}

function listGroups(db: Database) {
  return db
    .query(
      `SELECT g.*, t.name AS teacher_name,
              (SELECT count(*) FROM children c WHERE c.group_id = g.id) AS enrolled
       FROM groups g LEFT JOIN teachers t ON t.id = g.teacher_id
       ORDER BY g.name`
    )
    .all();
}

function upsertGroup(db: Database, body: any, id: number | null): Response {
  const name = str(body.name);
  if (!name) return badRequest("Name is required");
  const capacity = Number(body.capacity);
  if (!Number.isInteger(capacity) || capacity < 1) {
    return badRequest("Capacity must be a positive whole number");
  }
  const teacherId = optionalId(body.teacher_id);
  if (teacherId !== null && !rowExists(db, "teachers", teacherId)) {
    return badRequest("Teacher not found");
  }

  if (id === null) {
    const r = db
      .prepare("INSERT INTO groups (name, capacity, teacher_id) VALUES (?, ?, ?)")
      .run(name, capacity, teacherId);
    return json({ id: r.lastInsertRowid }, 201);
  }
  const enrolled = countChildrenInGroup(db, id);
  if (capacity < enrolled) {
    return badRequest(`Capacity cannot be below current enrollment (${enrolled})`);
  }
  const r = db
    .prepare("UPDATE groups SET name = ?, capacity = ?, teacher_id = ? WHERE id = ?")
    .run(name, capacity, teacherId, id);
  return r.changes === 0 ? notFound() : json({ id });
}

function deleteGroup(db: Database, id: number): Response {
  if (countChildrenInGroup(db, id) > 0) {
    return badRequest("Group still has children enrolled — move them to another group first");
  }
  return deleteRow(db, "groups", id);
}

function listChildren(db: Database, params: URLSearchParams) {
  const conditions: string[] = [];
  const values: (string | number)[] = [];
  const search = params.get("search")?.trim();
  if (search) {
    conditions.push("(c.first_name || ' ' || c.last_name LIKE ? OR c.guardian_name LIKE ?)");
    values.push(`%${search}%`, `%${search}%`);
  }
  const groupId = optionalId(params.get("group_id"));
  if (groupId !== null) {
    conditions.push("c.group_id = ?");
    values.push(groupId);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  return db
    .query(
      `SELECT c.*, g.name AS group_name
       FROM children c LEFT JOIN groups g ON g.id = c.group_id
       ${where} ORDER BY c.first_name, c.last_name`
    )
    .all(...values);
}

function upsertChild(db: Database, body: any, id: number | null): Response {
  const firstName = str(body.first_name);
  const lastName = str(body.last_name);
  if (!firstName || !lastName) return badRequest("First and last name are required");
  const birthDate = str(body.birth_date);
  if (birthDate && !isIsoDate(birthDate)) return badRequest("Birth date must be YYYY-MM-DD");

  const groupId = optionalId(body.group_id);
  if (groupId !== null) {
    const group = db
      .query<{ capacity: number }, [number]>("SELECT capacity FROM groups WHERE id = ?")
      .get(groupId);
    if (!group) return badRequest("Group not found");
    const enrolledOthers = countChildrenInGroup(db, groupId, id);
    if (enrolledOthers >= group.capacity) {
      return badRequest("Group is at full capacity");
    }
  }

  const fields = [
    firstName,
    lastName,
    birthDate,
    groupId,
    str(body.guardian_name),
    str(body.guardian_phone),
    str(body.allergies),
    str(body.notes),
  ] as const;

  if (id === null) {
    const r = db
      .prepare(
        `INSERT INTO children
           (first_name, last_name, birth_date, group_id, guardian_name, guardian_phone, allergies, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(...fields);
    return json({ id: r.lastInsertRowid }, 201);
  }
  const r = db
    .prepare(
      `UPDATE children SET first_name = ?, last_name = ?, birth_date = ?, group_id = ?,
         guardian_name = ?, guardian_phone = ?, allergies = ?, notes = ?
       WHERE id = ?`
    )
    .run(...fields, id);
  return r.changes === 0 ? notFound() : json({ id });
}

function getAttendance(db: Database, params: URLSearchParams): Response {
  const date = params.get("date") ?? "";
  if (!isIsoDate(date)) return badRequest("date query param must be YYYY-MM-DD");
  const groupId = optionalId(params.get("group_id"));

  const rows = db
    .query(
      `SELECT c.id AS child_id, c.first_name, c.last_name, c.group_id, g.name AS group_name,
              a.status, a.note
       FROM children c
       LEFT JOIN groups g ON g.id = c.group_id
       LEFT JOIN attendance a ON a.child_id = c.id AND a.date = ?
       ${groupId !== null ? "WHERE c.group_id = ?" : ""}
       ORDER BY c.first_name, c.last_name`
    )
    .all(...(groupId !== null ? [date, groupId] : [date]));
  return json(rows);
}

function markAttendance(db: Database, body: any): Response {
  const childId = optionalId(body.child_id);
  if (childId === null || !rowExists(db, "children", childId)) {
    return badRequest("Unknown child_id");
  }
  const date = str(body.date);
  if (!isIsoDate(date)) return badRequest("date must be YYYY-MM-DD");

  if (body.status === null) {
    db.prepare("DELETE FROM attendance WHERE child_id = ? AND date = ?").run(childId, date);
    return json({ ok: true });
  }
  const status = str(body.status);
  if (!(ATTENDANCE_STATUSES as readonly string[]).includes(status)) {
    return badRequest(`status must be one of: ${ATTENDANCE_STATUSES.join(", ")} (or null to clear)`);
  }
  db.prepare(
    `INSERT INTO attendance (child_id, date, status, note) VALUES (?, ?, ?, ?)
     ON CONFLICT (child_id, date) DO UPDATE SET status = excluded.status, note = excluded.note`
  ).run(childId, date, status, str(body.note));
  return json({ ok: true });
}

function rowExists(db: Database, table: "teachers" | "children", id: number): boolean {
  return db.query(`SELECT 1 FROM ${table} WHERE id = ?`).get(id) !== null;
}

function countChildrenInGroup(db: Database, groupId: number, excludeChildId: number | null = null): number {
  const row = db
    .query<{ n: number }, (number | null)[]>(
      "SELECT count(*) AS n FROM children WHERE group_id = ? AND (? IS NULL OR id != ?)"
    )
    .get(groupId, excludeChildId, excludeChildId);
  return row ? row.n : 0;
}

function deleteRow(db: Database, table: "teachers" | "groups" | "children", id: number): Response {
  const r = db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
  return r.changes === 0 ? notFound() : json({ ok: true });
}

if (import.meta.main) {
  const { server } = createServer();
  console.log(`Kindergarten management app running at ${server.url}`);
}
