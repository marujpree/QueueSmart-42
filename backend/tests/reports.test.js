const request = require("supertest");
const app = require("../src/app");
const { query, resetTestDb } = require("../src/db/db");
const { parseFilters } = require("../src/modules/reports/reportValidation");
const { getParticipationReport } = require("../src/modules/reports/reportService");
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
