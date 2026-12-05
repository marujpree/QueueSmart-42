const request = require("supertest");
const app = require("../src/app");
const { query } = require("../src/db/db");

// seeded waits: Advising (1) 15 min, Financial Aid (2) 20, ID Card (3) 0, Registrar (4) 20
const group = (ids, category = "Records") =>
  Promise.all(ids.map((id) => query("UPDATE services SET category = $1 WHERE id = $2", [category, id])));
const ask = (id) => request(app).get(`/api/queues/${id}/alternative`).set("x-user-id", "6");

test("suggests the shortest wait in the same category, ignoring letter case", async () => {
  await group([4, 1]);
  await group([3], "records");
  const res = await ask(4).expect(200);
  expect(res.body.alternative).toEqual({ serviceId: 3, name: "ID Card Services", waitMinutes: 0, minutesSaved: 20 });
});

test("suggests a switch that saves exactly 10 minutes", async () => {
  await group([4, 2]);
  await query("UPDATE services SET duration_minutes = 5 WHERE id = 2");
  expect((await ask(4)).body.alternative).toMatchObject({ serviceId: 2, minutesSaved: 10 });
});

test("nothing when the saving is under 10 minutes", async () => {
  await group([4, 1]);
  expect((await ask(4)).body.alternative).toBeNull();
});

test("nothing for a service without a category", async () => {
  expect((await ask(4)).body.alternative).toBeNull();
});

test("never suggests another category or a closed service", async () => {
  await group([4, 3]);
  await group([1, 2], "Money");
  await query("UPDATE queues SET status = 'closed' WHERE service_id = 3");
  expect((await ask(4)).body.alternative).toBeNull();
});

test("needs a signed-in user and a real service", async () => {
  await request(app).get("/api/queues/4/alternative").expect(401);
  await ask(999).expect(404);
});

test("admins can set, keep and validate a category", async () => {
  const patch = (body) => request(app).patch("/api/services/1").set("x-user-id", "1").send(body);
  expect((await patch({ category: " Advising " })).body.service.category).toBe("Advising");
  expect((await patch({ isOpen: false })).body.service.category).toBe("Advising");
  expect((await patch({ category: "x".repeat(51) })).body.fields.category).toBeDefined();
  expect((await patch({ category: 5 })).status).toBe(400);
});
