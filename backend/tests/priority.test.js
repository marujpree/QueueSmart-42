const request = require("supertest");
const app = require("../src/app");
const { suggestPriority } = require("../src/modules/queues/priorityRules");

const join = (body) => request(app).post("/api/queues/join").set("x-user-id", "6").send({ serviceId: 4, ...body });
const adminLine = async () =>
  (await request(app).get("/api/queues/4/entries").set("x-user-id", "1").expect(200)).body.entries;

test.each([
  ["deadline_today", "high"],
  ["accessibility", "high"],
  ["general_question", "low"],
  ["other", "medium"],
  ["", null],
])("reason %j suggests %j", (reason, priority) => {
  expect(suggestPriority(reason)).toBe(priority);
});

test("the admin sees the reason and suggestion, and approving moves the person up", async () => {
  const joined = await join({ reason: "deadline_today" }).expect(201);
  expect(joined.body).toMatchObject({ position: 2, entry: { priority: "medium" } });
  expect(joined.body.entry.reason).toBeUndefined();

  const mine = (await adminLine())[1];
  expect(mine).toMatchObject({ reason: "deadline_today", suggestedPriority: "high", entry: { priority: "medium" } });

  const approved = await request(app).patch(`/api/queues/4/entries/${mine.entry.id}`)
    .set("x-user-id", "1").send({ priority: "high" }).expect(200);
  expect(approved.body.entries[0]).toMatchObject({ position: 1, entry: { userId: 6, priority: "high" } });
});

test("users cannot set their own priority", async () => {
  const res = await join({ priority: "high" }).expect(201);
  expect(res.body).toMatchObject({ position: 2, entry: { priority: "medium" } });
});

test("entries without a reason get no suggestion", async () => {
  expect((await adminLine())[0]).toMatchObject({ reason: null, suggestedPriority: null });
});

test("an unknown reason is rejected", async () => {
  const res = await join({ reason: "constructor" }).expect(400);
  expect(res.body.fields.reason).toBeDefined();
});
