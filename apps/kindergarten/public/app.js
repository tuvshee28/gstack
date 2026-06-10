"use strict";

// ---------- API helpers ----------

async function api(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const get = (path) => api(path);
const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body) });
const put = (path, body) => api(path, { method: "PUT", body: JSON.stringify(body) });
const del = (path) => api(path, { method: "DELETE" });

// ---------- Utilities ----------

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function ageFrom(birthDate) {
  if (!birthDate) return "—";
  const ms = Date.now() - new Date(birthDate).getTime();
  const years = ms / (365.25 * 24 * 3600 * 1000);
  return years < 1 ? `${Math.floor(years * 12)} mo` : `${Math.floor(years)} yr`;
}

let toastTimer;
function toast(message, isError = false) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.classList.toggle("error", isError);
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 3000);
}

// ---------- Modal form ----------

const backdrop = document.getElementById("modal-backdrop");

function closeModal() {
  backdrop.classList.add("hidden");
}

backdrop.addEventListener("click", (e) => {
  if (e.target === backdrop) closeModal();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeModal();
});

// fields: [{ name, label, type, options?, value?, required?, row? }]
// Consecutive fields with the same `row` key render side by side.
function openModal(title, fields, onSubmit) {
  document.getElementById("modal-title").textContent = title;
  const form = document.getElementById("modal-form");

  const fieldHtml = (f) => {
    const value = escapeHtml(f.value);
    let control;
    if (f.type === "select") {
      const opts = f.options
        .map(
          (o) =>
            `<option value="${escapeHtml(o.value)}" ${String(o.value) === String(f.value ?? "") ? "selected" : ""}>${escapeHtml(o.label)}</option>`
        )
        .join("");
      control = `<select name="${f.name}">${opts}</select>`;
    } else if (f.type === "textarea") {
      control = `<textarea name="${f.name}" rows="2">${value}</textarea>`;
    } else {
      control = `<input name="${f.name}" type="${f.type || "text"}" value="${value}" ${f.required ? "required" : ""} ${f.type === "number" ? 'min="1"' : ""} />`;
    }
    return `<div class="field"><label>${escapeHtml(f.label)}</label>${control}</div>`;
  };

  let html = "";
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (f.row && fields[i + 1]?.row === f.row) {
      html += `<div class="field-row">${fieldHtml(f)}${fieldHtml(fields[i + 1])}</div>`;
      i++;
    } else {
      html += fieldHtml(f);
    }
  }
  html += `
    <div class="modal-actions">
      <button type="button" id="modal-cancel">Cancel</button>
      <button type="submit" class="btn-primary">Save</button>
    </div>`;
  form.innerHTML = html;

  form.querySelector("#modal-cancel").addEventListener("click", closeModal);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    try {
      await onSubmit(values);
      closeModal();
    } catch (err) {
      toast(err.message, true);
    }
  };

  backdrop.classList.remove("hidden");
  form.querySelector("input, select, textarea")?.focus();
}

async function confirmDelete(label, path) {
  if (!window.confirm(`Delete ${label}? This cannot be undone.`)) return false;
  try {
    await del(path);
    toast(`${label} deleted`);
    return true;
  } catch (err) {
    toast(err.message, true);
    return false;
  }
}

// ---------- Views ----------

const main = document.getElementById("main");

async function renderDashboard() {
  const stats = await get("/stats");
  const unmarked = stats.children - stats.presentToday - stats.absentToday;

  const occupancy = stats.groupOccupancy
    .map((g) => {
      const pct = Math.min(100, Math.round((g.enrolled / g.capacity) * 100));
      return `
        <div class="occupancy-row">
          <div class="occupancy-name">${escapeHtml(g.name)}</div>
          <div class="occupancy-bar"><div class="occupancy-fill ${g.enrolled >= g.capacity ? "full" : ""}" style="width:${pct}%"></div></div>
          <div class="occupancy-count">${g.enrolled} / ${g.capacity}</div>
        </div>`;
    })
    .join("");

  main.innerHTML = `
    <div class="page-header"><h1>Dashboard</h1></div>
    <div class="stat-grid">
      <div class="card"><div class="stat-value">${stats.children}</div><div class="stat-label">Children enrolled</div></div>
      <div class="card"><div class="stat-value">${stats.teachers}</div><div class="stat-label">Teachers</div></div>
      <div class="card"><div class="stat-value">${stats.groups}</div><div class="stat-label">Groups</div></div>
      <div class="card"><div class="stat-value">${stats.presentToday}</div><div class="stat-label">Present today</div></div>
    </div>
    <h2 class="section-title">Today's attendance</h2>
    <div class="card">
      <div class="attendance-summary">
        <span><span class="dot" style="background:var(--present)"></span>${stats.presentToday} present</span>
        <span><span class="dot" style="background:var(--absent)"></span>${stats.absentToday} absent</span>
        <span><span class="dot" style="background:var(--border)"></span>${unmarked} not marked</span>
      </div>
      <a href="#/attendance"><button class="btn-primary">Take attendance</button></a>
    </div>
    <h2 class="section-title">Group occupancy</h2>
    <div class="card">${occupancy || '<div class="empty-state">No groups yet</div>'}</div>`;
}

// ----- Children -----

let childFilters = { search: "", group_id: "" };

async function renderChildren() {
  const [groups, children] = await Promise.all([
    get("/groups"),
    get(
      `/children?search=${encodeURIComponent(childFilters.search)}&group_id=${childFilters.group_id}`
    ),
  ]);

  const rows = children
    .map(
      (c) => `
      <tr>
        <td><strong>${escapeHtml(c.first_name)} ${escapeHtml(c.last_name)}</strong></td>
        <td>${ageFrom(c.birth_date)}</td>
        <td>${c.group_name ? `<span class="badge badge-group">${escapeHtml(c.group_name)}</span>` : "—"}</td>
        <td>${escapeHtml(c.guardian_name) || "—"}<br><small>${escapeHtml(c.guardian_phone)}</small></td>
        <td>${c.allergies ? `<span class="badge badge-allergy">⚠ ${escapeHtml(c.allergies)}</span>` : "—"}</td>
        <td>
          <button class="btn-ghost" data-edit="${c.id}">Edit</button>
          <button class="btn-danger" data-delete="${c.id}" data-name="${escapeHtml(c.first_name)} ${escapeHtml(c.last_name)}">Delete</button>
        </td>
      </tr>`
    )
    .join("");

  const groupOptions = groups
    .map(
      (g) =>
        `<option value="${g.id}" ${String(g.id) === childFilters.group_id ? "selected" : ""}>${escapeHtml(g.name)}</option>`
    )
    .join("");

  main.innerHTML = `
    <div class="page-header">
      <h1>Children</h1>
      <div class="toolbar">
        <input id="child-search" type="search" placeholder="Search name or guardian…" value="${escapeHtml(childFilters.search)}" />
        <select id="child-group-filter">
          <option value="">All groups</option>${groupOptions}
        </select>
        <button class="btn-primary" id="add-child">+ Add child</button>
      </div>
    </div>
    <table>
      <thead><tr><th>Name</th><th>Age</th><th>Group</th><th>Guardian</th><th>Allergies</th><th></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6"><div class="empty-state">No children found</div></td></tr>'}</tbody>
    </table>`;

  const childForm = (child = {}) => [
    { name: "first_name", label: "First name", value: child.first_name, required: true, row: "name" },
    { name: "last_name", label: "Last name", value: child.last_name, required: true, row: "name" },
    { name: "birth_date", label: "Birth date", type: "date", value: child.birth_date },
    {
      name: "group_id",
      label: "Group",
      type: "select",
      value: child.group_id ?? "",
      options: [{ value: "", label: "No group" }, ...groups.map((g) => ({ value: g.id, label: `${g.name} (${g.enrolled}/${g.capacity})` }))],
    },
    { name: "guardian_name", label: "Guardian name", value: child.guardian_name, row: "g" },
    { name: "guardian_phone", label: "Guardian phone", value: child.guardian_phone, row: "g" },
    { name: "allergies", label: "Allergies", value: child.allergies },
    { name: "notes", label: "Notes", type: "textarea", value: child.notes },
  ];

  document.getElementById("add-child").addEventListener("click", () => {
    openModal("Add child", childForm(), async (values) => {
      await post("/children", values);
      toast("Child added");
      renderChildren();
    });
  });

  const searchInput = document.getElementById("child-search");
  let searchDebounce;
  searchInput.addEventListener("input", () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      childFilters.search = searchInput.value;
      renderChildren();
    }, 250);
  });

  document.getElementById("child-group-filter").addEventListener("change", (e) => {
    childFilters.group_id = e.target.value;
    renderChildren();
  });

  bindRowActions(children, {
    label: (c) => `${c.first_name} ${c.last_name}`,
    onEdit: (c) =>
      openModal("Edit child", childForm(c), async (values) => {
        await put(`/children/${c.id}`, values);
        toast("Child updated");
        renderChildren();
      }),
    deletePath: (c) => `/children/${c.id}`,
    refresh: renderChildren,
  });
}

// ----- Attendance -----

let attendanceState = { date: today(), group_id: "" };

async function renderAttendance() {
  const [groups, records] = await Promise.all([
    get("/groups"),
    get(`/attendance?date=${attendanceState.date}&group_id=${attendanceState.group_id}`),
  ]);

  const counts = { present: 0, late: 0, absent: 0 };
  for (const r of records) if (r.status) counts[r.status]++;

  const statusButtons = (r) =>
    ["present", "late", "absent"]
      .map(
        (s) =>
          `<button data-child="${r.child_id}" data-status="${s}" class="${r.status === s ? `on-${s}` : ""}">${s[0].toUpperCase() + s.slice(1)}</button>`
      )
      .join("");

  const rows = records
    .map(
      (r) => `
      <tr>
        <td><strong>${escapeHtml(r.first_name)} ${escapeHtml(r.last_name)}</strong></td>
        <td>${r.group_name ? `<span class="badge badge-group">${escapeHtml(r.group_name)}</span>` : "—"}</td>
        <td><div class="attendance-status">${statusButtons(r)}</div></td>
      </tr>`
    )
    .join("");

  const groupOptions = groups
    .map(
      (g) =>
        `<option value="${g.id}" ${String(g.id) === attendanceState.group_id ? "selected" : ""}>${escapeHtml(g.name)}</option>`
    )
    .join("");

  main.innerHTML = `
    <div class="page-header">
      <h1>Attendance</h1>
      <div class="toolbar">
        <input id="attendance-date" type="date" value="${attendanceState.date}" />
        <select id="attendance-group">
          <option value="">All groups</option>${groupOptions}
        </select>
      </div>
    </div>
    <div class="attendance-summary">
      <span><span class="dot" style="background:var(--present)"></span>${counts.present} present</span>
      <span><span class="dot" style="background:var(--late)"></span>${counts.late} late</span>
      <span><span class="dot" style="background:var(--absent)"></span>${counts.absent} absent</span>
      <span><span class="dot" style="background:var(--border)"></span>${records.length - counts.present - counts.late - counts.absent} not marked</span>
    </div>
    <table>
      <thead><tr><th>Child</th><th>Group</th><th>Status</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="3"><div class="empty-state">No children in this group</div></td></tr>'}</tbody>
    </table>`;

  document.getElementById("attendance-date").addEventListener("change", (e) => {
    if (e.target.value) {
      attendanceState.date = e.target.value;
      renderAttendance();
    }
  });

  document.getElementById("attendance-group").addEventListener("change", (e) => {
    attendanceState.group_id = e.target.value;
    renderAttendance();
  });

  for (const btn of main.querySelectorAll("[data-child]")) {
    btn.addEventListener("click", async () => {
      const childId = Number(btn.dataset.child);
      const current = records.find((r) => r.child_id === childId);
      // Clicking the active status clears it back to "not marked".
      const status = current.status === btn.dataset.status ? null : btn.dataset.status;
      try {
        await post("/attendance", { child_id: childId, date: attendanceState.date, status });
        renderAttendance();
      } catch (err) {
        toast(err.message, true);
      }
    });
  }
}

// ----- Groups -----

async function renderGroups() {
  const [groups, teachers] = await Promise.all([get("/groups"), get("/teachers")]);

  const rows = groups
    .map(
      (g) => `
      <tr>
        <td><strong>${escapeHtml(g.name)}</strong></td>
        <td>${g.teacher_name ? escapeHtml(g.teacher_name) : "—"}</td>
        <td>${g.enrolled} / ${g.capacity}</td>
        <td>
          <button class="btn-ghost" data-edit="${g.id}">Edit</button>
          <button class="btn-danger" data-delete="${g.id}" data-name="${escapeHtml(g.name)}">Delete</button>
        </td>
      </tr>`
    )
    .join("");

  main.innerHTML = `
    <div class="page-header">
      <h1>Groups</h1>
      <button class="btn-primary" id="add-group">+ Add group</button>
    </div>
    <table>
      <thead><tr><th>Name</th><th>Teacher</th><th>Enrollment</th><th></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="4"><div class="empty-state">No groups yet</div></td></tr>'}</tbody>
    </table>`;

  const groupForm = (group = {}) => [
    { name: "name", label: "Group name", value: group.name, required: true },
    { name: "capacity", label: "Capacity", type: "number", value: group.capacity ?? 15, required: true },
    {
      name: "teacher_id",
      label: "Lead teacher",
      type: "select",
      value: group.teacher_id ?? "",
      options: [{ value: "", label: "Unassigned" }, ...teachers.map((t) => ({ value: t.id, label: t.name }))],
    },
  ];

  document.getElementById("add-group").addEventListener("click", () => {
    openModal("Add group", groupForm(), async (values) => {
      await post("/groups", values);
      toast("Group added");
      renderGroups();
    });
  });

  bindRowActions(groups, {
    label: (g) => g.name,
    onEdit: (g) =>
      openModal("Edit group", groupForm(g), async (values) => {
        await put(`/groups/${g.id}`, values);
        toast("Group updated");
        renderGroups();
      }),
    deletePath: (g) => `/groups/${g.id}`,
    refresh: renderGroups,
  });
}

// ----- Teachers -----

async function renderTeachers() {
  const teachers = await get("/teachers");

  const rows = teachers
    .map(
      (t) => `
      <tr>
        <td><strong>${escapeHtml(t.name)}</strong></td>
        <td>${escapeHtml(t.role)}</td>
        <td>${escapeHtml(t.email) || "—"}</td>
        <td>${escapeHtml(t.phone) || "—"}</td>
        <td>${t.group_count > 0 ? `<span class="badge badge-group">${t.group_count} group${t.group_count > 1 ? "s" : ""}</span>` : "—"}</td>
        <td>
          <button class="btn-ghost" data-edit="${t.id}">Edit</button>
          <button class="btn-danger" data-delete="${t.id}" data-name="${escapeHtml(t.name)}">Delete</button>
        </td>
      </tr>`
    )
    .join("");

  main.innerHTML = `
    <div class="page-header">
      <h1>Teachers</h1>
      <button class="btn-primary" id="add-teacher">+ Add teacher</button>
    </div>
    <table>
      <thead><tr><th>Name</th><th>Role</th><th>Email</th><th>Phone</th><th>Leads</th><th></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6"><div class="empty-state">No teachers yet</div></td></tr>'}</tbody>
    </table>`;

  const teacherForm = (teacher = {}) => [
    { name: "name", label: "Full name", value: teacher.name, required: true },
    {
      name: "role",
      label: "Role",
      type: "select",
      value: teacher.role ?? "Teacher",
      options: ["Lead Teacher", "Teacher", "Assistant Teacher", "Substitute"].map((r) => ({ value: r, label: r })),
    },
    { name: "email", label: "Email", type: "email", value: teacher.email, row: "c" },
    { name: "phone", label: "Phone", value: teacher.phone, row: "c" },
  ];

  document.getElementById("add-teacher").addEventListener("click", () => {
    openModal("Add teacher", teacherForm(), async (values) => {
      await post("/teachers", values);
      toast("Teacher added");
      renderTeachers();
    });
  });

  bindRowActions(teachers, {
    label: (t) => t.name,
    onEdit: (t) =>
      openModal("Edit teacher", teacherForm(t), async (values) => {
        await put(`/teachers/${t.id}`, values);
        toast("Teacher updated");
        renderTeachers();
      }),
    deletePath: (t) => `/teachers/${t.id}`,
    refresh: renderTeachers,
  });
}

// Wires up the Edit/Delete buttons rendered in each table row.
function bindRowActions(items, { label, onEdit, deletePath, refresh }) {
  for (const btn of main.querySelectorAll("[data-edit]")) {
    btn.addEventListener("click", () => {
      const item = items.find((i) => i.id === Number(btn.dataset.edit));
      if (item) onEdit(item);
    });
  }
  for (const btn of main.querySelectorAll("[data-delete]")) {
    btn.addEventListener("click", async () => {
      const item = items.find((i) => i.id === Number(btn.dataset.delete));
      if (item && (await confirmDelete(label(item), deletePath(item)))) refresh();
    });
  }
}

// ---------- Router ----------

const routes = {
  dashboard: renderDashboard,
  children: renderChildren,
  attendance: renderAttendance,
  groups: renderGroups,
  teachers: renderTeachers,
};

async function navigate() {
  const route = location.hash.replace(/^#\//, "") || "dashboard";
  const render = routes[route] ?? renderDashboard;
  for (const link of document.querySelectorAll("nav a")) {
    link.classList.toggle("active", link.dataset.route === route);
  }
  try {
    await render();
  } catch (err) {
    main.innerHTML = `<div class="empty-state">Failed to load: ${escapeHtml(err.message)}</div>`;
  }
}

window.addEventListener("hashchange", navigate);
navigate();
