const request = require("supertest");
const app = require("../src/app");
const { query, resetTestDb } = require("../src/db/db");
const { parseFilters } = require("../src/modules/reports/reportValidation");
const { getParticipationReport, getServiceReport, getStatsReport } = require("../src/modules/reports/reportService");
const { joinQueue, leaveQueue, serveNext } = require("../src/modules/queues/queueService");
const { toCsv } = require("../src/utils/csv");
const { addUser, catchError } = require("./helpers");

beforeEach(async () => {
  await resetTestDb();
});

const addHistoryAt = (userId, serviceId, serviceName, outcome, createdAt) =>
  query(
    "INSERT INTO queue_history (user_id, service_id, service_name, outcome, created_at) VALUES ($1, $2, $3, $4, $5)",
    [userId, serviceId, serviceName, outcome, createdAt]
  );

const addDatedRows = async () => {
  await addUser(7);
  await addHistoryAt(7, 2, "Financial Aid", "Served", "2020-03-09T23:59:59Z");
  await addHistoryAt(7, 2, "Financial Aid", "Served", "2020-03-10T00:00:00Z");
  await addHistoryAt(7, 2, "Financial Aid", "Left queue", "2020-03-15T23:59:59Z");
  await addHistoryAt(7, 2, "Financial Aid", "Served", "2020-03-16T00:00:00Z");
};

const datesFor = (report, userId) =>
  report.rows.filter((row) => row.userId === userId).map((row) => row.date);

const minuteMs = 60 * 1000;

// seeded served rows get updated_at from the insert
// pin it to that clock so every seeded wait is exactly its "joined minutes ago"
const pinSeedServeTimes = async () => {
  const { rows: [first] } = await query("SELECT join_time FROM queue_entries WHERE id = 101");
  const seedNow = new Date(new Date(first.join_time).getTime() + 95 * minuteMs).toISOString();
  await query("UPDATE queue_entries SET updated_at = $1 WHERE status = 'served'", [seedNow]);
};

// queue ids match service ids in the seed
const addEntryAt = (id, serviceId, userId, status, joinTime, updatedAt = joinTime) =>
  query(
    `INSERT INTO queue_entries (id, queue_id, user_id, position, status, join_time, updated_at)
     VALUES ($1, $2, $3, 1, $4, $5, $6)`,
    [id, serviceId, userId, status, joinTime, updatedAt]
  );

// 2020 entries with known waits
const addMayEntries = async () => {
  await addEntryAt(901, 3, 2, "served", "2020-05-01T10:00:00Z", "2020-05-01T10:07:00Z");
  await addEntryAt(902, 3, 3, "served", "2020-05-02T23:00:00Z", "2020-05-02T23:20:00Z");
  await addEntryAt(903, 3, 4, "canceled", "2020-05-03T00:00:00Z");
  await addEntryAt(904, 1, 5, "canceled", "2020-05-02T12:00:00Z");
};

const counts = (rows) => rows.map((row) => [row.name, row.joined, row.served, row.canceled]);

describe("parseFilters", () => {
  test("no filters gives all nulls", async () => {
    expect(await parseFilters({})).toEqual({ from: null, to: null, serviceId: null });
    expect(await parseFilters()).toEqual({ from: null, to: null, serviceId: null });
  });

  test("blank values count as missing", async () => {
    expect(await parseFilters({ from: "", to: "", serviceId: "" })).toEqual({ from: null, to: null, serviceId: null });
  });

  test("valid filters come back parsed", async () => {
    expect(await parseFilters({ from: "2026-01-01", to: "2026-01-31", serviceId: "3" }))
      .toEqual({ from: "2026-01-01", to: "2026-01-31", serviceId: 3 });
  });

  test("accepts a leap day, a single day range and a numeric service id", async () => {
    expect(await parseFilters({ from: "2024-02-29", to: "2024-02-29", serviceId: 1 }))
      .toEqual({ from: "2024-02-29", to: "2024-02-29", serviceId: 1 });
  });

  test.each([
    "2026-2-3", "03/01/2026", "2026-02-30", "2025-02-29", "2026-13-01", "2026-00-10", "2026-04-31", "abc",
    ["2026-01-01", "2026-01-02"],
  ])("rejects from = %p", async (from) => {
    const err = await catchError(() => parseFilters({ from }));
    expect(err.status).toBe(400);
    expect(err.fields).toEqual({ from: "Use a real date in YYYY-MM-DD format." });
  });

  test("rejects a bad to date", async () => {
    const err = await catchError(() => parseFilters({ to: "2026-02-30" }));
    expect(err.status).toBe(400);
    expect(Object.keys(err.fields)).toEqual(["to"]);
  });

  test("rejects from after to", async () => {
    const err = await catchError(() => parseFilters({ from: "2026-03-02", to: "2026-03-01" }));
    expect(err.status).toBe(400);
    expect(err.fields).toEqual({ from: "Start date must be on or before the end date." });
  });

  test.each(["abc", "0", "-1", "1.5", " 2", "2abc", 0, -4, 2.5])("rejects serviceId = %p", async (serviceId) => {
    const err = await catchError(() => parseFilters({ serviceId }));
    expect(err.status).toBe(400);
    expect(err.fields).toEqual({ serviceId: "Service id must be a positive whole number." });
  });

  test("reports every bad field at once", async () => {
    const err = await catchError(() => parseFilters({ from: "nope", to: "2026-02-30", serviceId: "x" }));
    expect(Object.keys(err.fields).sort()).toEqual(["from", "serviceId", "to"]);
  });

  test.each(["999", "99999999999", "123456789012345678901234567890"])("unknown serviceId %p is a 404", async (serviceId) => {
    const err = await catchError(() => parseFilters({ serviceId }));
    expect(err.status).toBe(404);
    expect(err.fields).toEqual({ serviceId: "No service has that id." });
  });
});

describe("getParticipationReport", () => {
  test("seed rows with names, emails and ISO dates, newest first", async () => {
    const report = await getParticipationReport({ from: null, to: null, serviceId: null });
    expect(report.filters).toEqual({ from: null, to: null, serviceId: null });
    expect(new Date(report.generatedAt).toISOString()).toBe(report.generatedAt);
    expect(report.rows.map((row) => [row.serviceName, row.outcome])).toEqual([
      ["Registrar", "Left queue"],
      ["Academic Advising", "Served"],
      ["ID Card Services", "Served"],
    ]);
    expect(report.rows[0]).toEqual({
      userId: 6,
      fullName: "Demo Student",
      email: "demo.student@example.com",
      serviceId: 4,
      serviceName: "Registrar",
      outcome: "Left queue",
      date: report.rows[0].date,
    });
    for (const row of report.rows) expect(new Date(row.date).toISOString()).toBe(row.date);
  });

  test("works with no filters argument", async () => {
    const report = await getParticipationReport();
    expect(report.filters).toEqual({ from: null, to: null, serviceId: null });
    expect(report.rows).toHaveLength(3);
  });

  test("sorts by full name, then newest first", async () => {
    await addUser(7);
    await addUser(8);
    await query("UPDATE user_profiles SET full_name = 'Alice Adams' WHERE user_id = 8");
    await addHistoryAt(7, 1, "Academic Advising", "Served", "2020-01-01T10:00:00Z");
    await addHistoryAt(7, 3, "ID Card Services", "Served", "2020-01-03T10:00:00Z");
    await addHistoryAt(8, 2, "Financial Aid", "Served", "2020-01-05T10:00:00Z");

    const { rows } = await getParticipationReport({});
    expect(rows.map((row) => [row.fullName, row.serviceName])).toEqual([
      ["Alice Adams", "Financial Aid"],
      ["Demo Student", "Registrar"],
      ["Demo Student", "Academic Advising"],
      ["Demo Student", "ID Card Services"],
      ["Test User 7", "ID Card Services"],
      ["Test User 7", "Academic Advising"],
    ]);
  });

  test("a user without a profile sorts last with null name and email", async () => {
    await query("INSERT INTO user_credentials (id, email, password_hash) VALUES (9, 'noprofile@example.com', 'x')");
    await addHistoryAt(9, 1, "Academic Advising", "Served", "2020-01-01T10:00:00Z");
    await addHistoryAt(9, 1, "Academic Advising", "Served", "2020-01-02T10:00:00Z");
    await addUser(7);
    await addHistoryAt(7, 1, "Academic Advising", "Served", "2020-01-01T10:00:00Z");

    const { rows } = await getParticipationReport({});
    expect(rows.map((row) => [row.userId, row.fullName])).toEqual([
      [6, "Demo Student"], [6, "Demo Student"], [6, "Demo Student"],
      [7, "Test User 7"],
      [9, null], [9, null],
    ]);
    expect(rows[4]).toMatchObject({ email: null, date: "2020-01-02T10:00:00.000Z" });
  });

  test("from keeps rows from the start of that day on", async () => {
    await addDatedRows();
    const report = await getParticipationReport({ from: "2020-03-10" });
    expect(datesFor(report, 7)).toEqual([
      "2020-03-16T00:00:00.000Z",
      "2020-03-15T23:59:59.000Z",
      "2020-03-10T00:00:00.000Z",
    ]);
    expect(datesFor(report, 6)).toHaveLength(3);
  });

  test("to includes the whole last day", async () => {
    await addDatedRows();
    const report = await getParticipationReport({ to: "2020-03-15" });
    expect(report.rows.map((row) => row.date)).toEqual([
      "2020-03-15T23:59:59.000Z",
      "2020-03-10T00:00:00.000Z",
      "2020-03-09T23:59:59.000Z",
    ]);
  });

  test("from and to together", async () => {
    await addDatedRows();
    const report = await getParticipationReport({ from: "2020-03-10", to: "2020-03-15" });
    expect(report.rows.map((row) => [row.date, row.outcome])).toEqual([
      ["2020-03-15T23:59:59.000Z", "Left queue"],
      ["2020-03-10T00:00:00.000Z", "Served"],
    ]);
    expect(report.filters).toEqual({ from: "2020-03-10", to: "2020-03-15", serviceId: null });
  });

  test("serviceId keeps only that service", async () => {
    await addDatedRows();
    const advising = await getParticipationReport({ serviceId: 1 });
    expect(advising.rows).toHaveLength(1);
    expect(advising.rows[0]).toMatchObject({ userId: 6, serviceId: 1, serviceName: "Academic Advising" });

    const aid = await getParticipationReport({ serviceId: 2 });
    expect(aid.rows).toHaveLength(4);
    expect(aid.rows.every((row) => row.serviceId === 2 && row.userId === 7)).toBe(true);
  });

  test("all three filters together", async () => {
    await addDatedRows();
    const report = await getParticipationReport({ from: "2020-03-15", to: "2020-03-16", serviceId: 2 });
    expect(report.rows.map((row) => row.date)).toEqual(["2020-03-16T00:00:00.000Z", "2020-03-15T23:59:59.000Z"]);
  });

  test("nothing matching gives an empty rows array", async () => {
    const report = await getParticipationReport({ from: "2000-01-01", to: "2000-01-02" });
    expect(report.rows).toEqual([]);
    expect((await getParticipationReport({ serviceId: 2 })).rows).toEqual([]);
  });

  test("a row whose service was deleted still shows, with a null serviceId", async () => {
    await query("DELETE FROM services WHERE id = 3");
    const { rows } = await getParticipationReport({});
    expect(rows.find((row) => row.serviceName === "ID Card Services")).toMatchObject({ serviceId: null });
  });
});

describe("getServiceReport", () => {
  test("seed services with queue status and counts, sorted by name", async () => {
    const report = await getServiceReport({});
    expect(report.filters).toEqual({ from: null, to: null, serviceId: null });
    expect(new Date(report.generatedAt).toISOString()).toBe(report.generatedAt);
    expect(report.rows.map((row) => [row.name, row.queueStatus, row.waitingNow, row.joined, row.served, row.canceled])).toEqual([
      ["Academic Advising", "open", 1, 3, 2, 0],
      ["Financial Aid", "open", 2, 5, 3, 0],
      ["ID Card Services", "open", 0, 2, 2, 0],
      ["Registrar", "open", 1, 5, 4, 0],
    ]);
    expect(report.rows[1]).toEqual({
      serviceId: 2,
      name: "Financial Aid",
      description: "Help with FAFSA, scholarships, grants and checking your aid status.",
      durationMinutes: 10,
      priority: "high",
      queueStatus: "open",
      waitingNow: 2,
      joined: 5,
      served: 3,
      canceled: 0,
    });
  });

  test("works with no filters argument", async () => {
    expect((await getServiceReport()).rows).toHaveLength(4);
  });

  test("a new service with no entries sorts by name and shows zeros", async () => {
    await query("INSERT INTO services (id, name, description, duration_minutes, priority) VALUES (5, 'Abroad Office', 'Study abroad.', 30, 'low')");
    await query("INSERT INTO queues (id, service_id, status) VALUES (5, 5, 'closed')");
    const { rows } = await getServiceReport({});
    expect(rows.map((row) => row.name)).toEqual(["Abroad Office", "Academic Advising", "Financial Aid", "ID Card Services", "Registrar"]);
    expect(rows[0]).toEqual({
      serviceId: 5,
      name: "Abroad Office",
      description: "Study abroad.",
      durationMinutes: 30,
      priority: "low",
      queueStatus: "closed",
      waitingNow: 0,
      joined: 0,
      served: 0,
      canceled: 0,
    });
  });

  test("the date range changes the counts but not waitingNow", async () => {
    await addMayEntries();
    const { rows } = await getServiceReport({ from: "2020-05-01", to: "2020-05-02" });
    expect(counts(rows)).toEqual([
      ["Academic Advising", 1, 0, 1],
      ["Financial Aid", 0, 0, 0],
      ["ID Card Services", 2, 2, 0],
      ["Registrar", 0, 0, 0],
    ]);
    expect(rows.map((row) => row.waitingNow)).toEqual([1, 2, 0, 1]);
  });

  test("an entry that joined on the to day counts, the next day does not", async () => {
    await addMayEntries();
    const before = await getServiceReport({ from: "2020-05-02", to: "2020-05-02", serviceId: 3 });
    expect(counts(before.rows)).toEqual([["ID Card Services", 1, 1, 0]]);
    const after = await getServiceReport({ from: "2020-05-02", to: "2020-05-03", serviceId: 3 });
    expect(counts(after.rows)).toEqual([["ID Card Services", 2, 1, 1]]);
  });

  test("serviceId keeps only that service", async () => {
    await addMayEntries();
    const report = await getServiceReport({ serviceId: 3 });
    expect(report.filters).toEqual({ from: null, to: null, serviceId: 3 });
    expect(counts(report.rows)).toEqual([["ID Card Services", 5, 4, 1]]);
  });

  test("people who leave count as canceled", async () => {
    await addUser(7);
    await joinQueue(7, { serviceId: 3 });
    await leaveQueue(7);
    const { rows } = await getServiceReport({ serviceId: 3 });
    expect(rows[0]).toMatchObject({ waitingNow: 0, joined: 3, served: 2, canceled: 1 });
  });
});

describe("getStatsReport", () => {
  test("seed averages worked out by hand", async () => {
    await pinSeedServeTimes();
    const report = await getStatsReport({});
    expect(report.filters).toEqual({ from: null, to: null, serviceId: null });
    expect(new Date(report.generatedAt).toISOString()).toBe(report.generatedAt);
    expect(report.byService).toEqual([
      // served 95 and 80 minutes after joining
      { serviceId: 1, name: "Academic Advising", joined: 3, served: 2, canceled: 0, avgWaitMinutes: 87.5 },
      // 110, 100, 75
      { serviceId: 2, name: "Financial Aid", joined: 5, served: 3, canceled: 0, avgWaitMinutes: 95 },
      // 70, 50
      { serviceId: 3, name: "ID Card Services", joined: 2, served: 2, canceled: 0, avgWaitMinutes: 60 },
      // 120, 105, 90, 60 = 93.75
      { serviceId: 4, name: "Registrar", joined: 5, served: 4, canceled: 0, avgWaitMinutes: 93.8 },
    ]);
    // 955 minutes over 11 served = 86.82; the average of the averages would be 84.1
    expect(report.totals).toEqual({ joined: 15, served: 11, canceled: 0, waitingNow: 4, avgWaitMinutes: 86.8 });
  });

  test("works with no filters argument", async () => {
    expect((await getStatsReport()).byService).toHaveLength(4);
  });

  test("inserted entries with known waits give an exact average", async () => {
    await addMayEntries();
    const report = await getStatsReport({ from: "2020-05-01", to: "2020-05-02" });
    expect(report.byService.map((row) => [row.name, row.served, row.avgWaitMinutes])).toEqual([
      ["Academic Advising", 0, null],
      ["Financial Aid", 0, null],
      ["ID Card Services", 2, 13.5],
      ["Registrar", 0, null],
    ]);
    expect(report.totals).toEqual({ joined: 3, served: 2, canceled: 1, waitingNow: 4, avgWaitMinutes: 13.5 });
  });

  test("serviceId narrows both byService and totals", async () => {
    await pinSeedServeTimes();
    await addMayEntries();
    const report = await getStatsReport({ serviceId: 3 });
    // 70 + 50 + 7 + 20 = 147 over 4 = 36.75
    expect(report.byService).toEqual([
      { serviceId: 3, name: "ID Card Services", joined: 5, served: 4, canceled: 1, avgWaitMinutes: 36.8 },
    ]);
    expect(report.totals).toEqual({ joined: 5, served: 4, canceled: 1, waitingNow: 0, avgWaitMinutes: 36.8 });
  });

  test("a range with nothing in it gives zeros, null averages and the live waitingNow", async () => {
    const report = await getStatsReport({ from: "2000-01-01", to: "2000-01-31" });
    expect(report.byService.every((row) => row.joined === 0 && row.avgWaitMinutes === null)).toBe(true);
    expect(report.totals).toEqual({ joined: 0, served: 0, canceled: 0, waitingNow: 4, avgWaitMinutes: null });
  });

  test("a real serve through the queue counts toward the average", async () => {
    await addUser(7);
    await joinQueue(7, { serviceId: 3 });
    await serveNext(3);
    const report = await getStatsReport({ serviceId: 3 });
    expect(report.byService[0]).toMatchObject({ joined: 3, served: 3 });
    expect(report.byService[0].avgWaitMinutes).toBeGreaterThan(0);
  });
});

describe.each(["/api/reports/services", "/api/reports/stats"])("GET %s", (url) => {
  test("401 without a user", async () => {
    await request(app).get(url).expect(401);
  });

  test("403 for a normal user", async () => {
    await request(app).get(url).set("x-user-id", "6").expect(403);
  });

  test("200 for the admin with filters applied", async () => {
    const res = await request(app).get(`${url}?serviceId=2&from=2000-01-01`).set("x-user-id", "1");
    expect(res.status).toBe(200);
    expect(res.body.filters).toEqual({ from: "2000-01-01", to: null, serviceId: 2 });
    expect(res.body.rows ?? res.body.byService).toHaveLength(1);
  });

  test("400 for bad filters, with fields", async () => {
    const res = await request(app).get(`${url}?from=2026-03-02&to=2026-03-01`).set("x-user-id", "1");
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fields)).toEqual(["from"]);
  });

  test("404 for an unknown service", async () => {
    await request(app).get(`${url}?serviceId=999`).set("x-user-id", "1").expect(404);
  });
});

describe("GET /api/reports/participation", () => {
  const url = "/api/reports/participation";

  test("401 without a user", async () => {
    await request(app).get(url).expect(401);
  });

  test("403 for a normal user", async () => {
    await request(app).get(url).set("x-user-id", "6").expect(403);
  });

  test("200 for the admin with the report", async () => {
    const res = await request(app).get(url).set("x-user-id", "1");
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["filters", "generatedAt", "rows"]);
    expect(res.body.rows).toHaveLength(3);
  });

  test("query string filters are applied", async () => {
    const res = await request(app).get(`${url}?serviceId=1&from=2000-01-01`).set("x-user-id", "1");
    expect(res.status).toBe(200);
    expect(res.body.filters).toEqual({ from: "2000-01-01", to: null, serviceId: 1 });
    expect(res.body.rows).toHaveLength(1);
  });

  test("400 for bad filters, with fields", async () => {
    const res = await request(app).get(`${url}?from=2026-02-30&serviceId=abc`).set("x-user-id", "1");
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fields).sort()).toEqual(["from", "serviceId"]);
  });

  test("404 for an unknown service", async () => {
    const res = await request(app).get(`${url}?serviceId=999`).set("x-user-id", "1");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Service not found.", fields: { serviceId: "No service has that id." } });
  });
});

describe("toCsv", () => {
  const columns = [{ key: "a", header: "A" }, { key: "b", header: "B" }];
  // the line after the header
  const line = (value) => toCsv([{ key: "v", header: "V" }], [{ v: value }]).slice("V\r\n".length);

  test("header line first, rows in column order, joined with CRLF", () => {
    expect(toCsv(columns, [{ b: 2, a: 1 }, { a: "x", b: "y" }])).toBe("A,B\r\n1,2\r\nx,y");
  });

  test("no rows gives just the header", () => {
    expect(toCsv(columns, [])).toBe("A,B");
  });

  test("headers are escaped too", () => {
    expect(toCsv([{ key: "a", header: "Wait, min" }], [])).toBe("\"Wait, min\"");
  });

  test("a comma wraps the value in quotes", () => {
    expect(line("Khan, Muneeb")).toBe("\"Khan, Muneeb\"");
  });

  test("quotes are doubled and wrapped", () => {
    expect(line("the \"best\" queue")).toBe("\"the \"\"best\"\" queue\"");
  });

  test.each([["line\nbreak"], ["carriage\rreturn"], ["both\r\nkinds"]])("%p is wrapped in quotes", (value) => {
    expect(line(value)).toBe(`"${value}"`);
  });

  test("null and undefined become empty", () => {
    expect(toCsv(columns, [{ a: null }])).toBe("A,B\r\n,");
  });

  test("dates become ISO strings", () => {
    expect(line(new Date("2026-03-15T12:30:00Z"))).toBe("2026-03-15T12:30:00.000Z");
  });

  test.each([[0, "0"], [42, "42"], [93.8, "93.8"], [-5, "-5"]])("number %p stays a number", (value, expected) => {
    expect(line(value)).toBe(expected);
  });

  test("booleans become text", () => {
    expect(line(false)).toBe("false");
  });

  test.each(["=SUM(A1:A9)", "+1", "-1", "@cmd", "\tx"])("text starting with a formula character %p gets a leading quote", (value) => {
    expect(line(value)).toBe(`'${value}`);
  });

  test("a formula that also needs quoting gets both", () => {
    expect(line("=HYPERLINK(\"x\",\"y\")")).toBe("\"'=HYPERLINK(\"\"x\"\",\"\"y\"\")\"");
    expect(line("\rx")).toBe("\"'\rx\"");
  });

  test("text with a formula character later on is left alone", () => {
    expect(line("a=b")).toBe("a=b");
  });
});

describe("CSV downloads", () => {
  const bom = "﻿";
  const getCsv = (path) => request(app).get(path).set("x-user-id", "1");
  const linesOf = (res) => res.text.slice(1).split("\r\n");
  const today = () => new Date().toISOString().slice(0, 10);

  test.each(["participation", "services", "stats"])("%s.csv sends a utf-8 csv attachment with a BOM", async (name) => {
    const before = today();
    const res = await getCsv(`/api/reports/${name}.csv`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect([before, today()].map((day) => `attachment; filename="queuesmart-${name}-${day}.csv"`))
      .toContain(res.headers["content-disposition"]);
    expect(res.text.startsWith(bom)).toBe(true);
  });

  test("participation.csv has friendly headers and one line per row", async () => {
    const lines = linesOf(await getCsv("/api/reports/participation.csv"));
    expect(lines[0]).toBe("Full name,Email,User ID,Service,Outcome,Date (UTC)");
    expect(lines).toHaveLength(4);
    expect(lines[1]).toMatch(/^Demo Student,demo\.student@example\.com,6,Registrar,Left queue,\d{4}-\d{2}-\d{2}T/);
  });

  test("services.csv has friendly headers and one line per service", async () => {
    const lines = linesOf(await getCsv("/api/reports/services.csv"));
    expect(lines[0]).toBe("Service,Description,Duration (min),Priority,Queue status,Waiting now,Joined,Served,Canceled");
    expect(lines).toHaveLength(5);
    expect(lines[2]).toBe("Financial Aid,\"Help with FAFSA, scholarships, grants and checking your aid status.\",10,high,open,2,5,3,0");
  });

  test("stats.csv ends with an All services totals row", async () => {
    await pinSeedServeTimes();
    const lines = linesOf(await getCsv("/api/reports/stats.csv"));
    expect(lines).toEqual([
      "Service,Joined,Served,Canceled,Avg wait (min)",
      "Academic Advising,3,2,0,87.5",
      "Financial Aid,5,3,0,95",
      "ID Card Services,2,2,0,60",
      "Registrar,5,4,0,93.8",
      "All services,15,11,0,86.8",
    ]);
  });

  test("a null average is an empty cell", async () => {
    const lines = linesOf(await getCsv("/api/reports/stats.csv?from=2000-01-01&to=2000-01-02&serviceId=3"));
    expect(lines).toEqual(["Service,Joined,Served,Canceled,Avg wait (min)", "ID Card Services,0,0,0,", "All services,0,0,0,"]);
  });

  test("filters apply to the CSV", async () => {
    await addDatedRows();
    expect(linesOf(await getCsv("/api/reports/participation.csv?serviceId=2&from=2020-03-10&to=2020-03-15"))).toHaveLength(3);
    expect(linesOf(await getCsv("/api/reports/services.csv?serviceId=4"))).toHaveLength(2);
    expect(linesOf(await getCsv("/api/reports/participation.csv?from=2000-01-01&to=2000-01-01"))).toEqual(["Full name,Email,User ID,Service,Outcome,Date (UTC)"]);
  });

  test("user typed names cannot start a formula", async () => {
    await addUser(7);
    await query("UPDATE user_profiles SET full_name = '=HYPERLINK(\"http://x\")' WHERE user_id = 7");
    await addHistoryAt(7, 1, "Academic Advising", "Served", "2020-01-01T10:00:00Z");
    const lines = linesOf(await getCsv("/api/reports/participation.csv?serviceId=1&to=2020-01-01"));
    expect(lines[1]).toBe("\"'=HYPERLINK(\"\"http://x\"\")\",test7@example.com,7,Academic Advising,Served,2020-01-01T10:00:00.000Z");
  });

  describe.each(["participation", "services", "stats"])("%s.csv errors", (name) => {
    const url = `/api/reports/${name}.csv`;

    test("401 without a user", async () => {
      await request(app).get(url).expect(401);
    });

    test("403 for a normal user", async () => {
      await request(app).get(url).set("x-user-id", "6").expect(403);
    });

    test("400 JSON for bad filters", async () => {
      const res = await getCsv(`${url}?to=2026-02-30`);
      expect(res.status).toBe(400);
      expect(res.body.fields).toEqual({ to: "Use a real date in YYYY-MM-DD format." });
    });

    test("404 for an unknown service", async () => {
      await getCsv(`${url}?serviceId=999`).expect(404);
    });
  });
});
