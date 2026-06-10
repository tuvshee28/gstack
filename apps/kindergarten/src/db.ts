import { Database } from "bun:sqlite";

export function createDb(path: string): Database {
  const db = new Database(path, { create: true });
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS teachers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Teacher',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      capacity INTEGER NOT NULL DEFAULT 20,
      teacher_id INTEGER REFERENCES teachers(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS children (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      birth_date TEXT NOT NULL DEFAULT '',
      group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
      guardian_name TEXT NOT NULL DEFAULT '',
      guardian_phone TEXT NOT NULL DEFAULT '',
      allergies TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      enrolled_at TEXT NOT NULL DEFAULT (date('now'))
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('present', 'late', 'absent')),
      note TEXT NOT NULL DEFAULT '',
      UNIQUE (child_id, date)
    );
  `);
  return db;
}

export function isEmpty(db: Database): boolean {
  const row = db
    .query<{ n: number }, []>(
      "SELECT (SELECT count(*) FROM teachers) + (SELECT count(*) FROM groups) + (SELECT count(*) FROM children) AS n"
    )
    .get();
  return row !== null && row.n === 0;
}

export function seedDemoData(db: Database): void {
  const insertTeacher = db.prepare(
    "INSERT INTO teachers (name, role, email, phone) VALUES (?, ?, ?, ?)"
  );
  const teachers = [
    ["Maria Lopez", "Lead Teacher", "maria@sunshine.kg", "555-0101"],
    ["James Okafor", "Teacher", "james@sunshine.kg", "555-0102"],
    ["Anna Schmidt", "Assistant Teacher", "anna@sunshine.kg", "555-0103"],
    ["Sophie Tanaka", "Teacher", "sophie@sunshine.kg", "555-0104"],
  ];
  const teacherIds = teachers.map(
    (t) => insertTeacher.run(...(t as [string, string, string, string])).lastInsertRowid
  );

  const insertGroup = db.prepare(
    "INSERT INTO groups (name, capacity, teacher_id) VALUES (?, ?, ?)"
  );
  const groupIds = [
    insertGroup.run("Sunflowers", 12, teacherIds[0]).lastInsertRowid,
    insertGroup.run("Ladybugs", 10, teacherIds[1]).lastInsertRowid,
    insertGroup.run("Dolphins", 14, teacherIds[3]).lastInsertRowid,
  ];

  const insertChild = db.prepare(`
    INSERT INTO children
      (first_name, last_name, birth_date, group_id, guardian_name, guardian_phone, allergies)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const children: [string, string, string, number, string, string, string][] = [
    ["Liam", "Nguyen", "2021-03-14", 0, "Thao Nguyen", "555-0201", ""],
    ["Emma", "Carter", "2021-07-02", 0, "Rachel Carter", "555-0202", "Peanuts"],
    ["Noah", "Kim", "2020-11-21", 0, "Daniel Kim", "555-0203", ""],
    ["Olivia", "Rossi", "2021-01-30", 1, "Giulia Rossi", "555-0204", "Lactose"],
    ["Ava", "Mueller", "2021-09-12", 1, "Karl Mueller", "555-0205", ""],
    ["Lucas", "Silva", "2020-12-05", 1, "Ana Silva", "555-0206", ""],
    ["Mia", "Johnson", "2021-05-19", 2, "Grace Johnson", "555-0207", "Bee stings"],
    ["Ethan", "Brown", "2021-02-08", 2, "Mark Brown", "555-0208", ""],
    ["Sofia", "Garcia", "2021-08-25", 2, "Elena Garcia", "555-0209", ""],
    ["Oliver", "Wilson", "2020-10-17", 2, "Sarah Wilson", "555-0210", "Gluten"],
  ];
  for (const [first, last, dob, groupIdx, guardian, phone, allergies] of children) {
    insertChild.run(first, last, dob, groupIds[groupIdx], guardian, phone, allergies);
  }
}
