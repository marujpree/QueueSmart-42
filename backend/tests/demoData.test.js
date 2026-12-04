const { addDemoData } = require("../scripts/demoData");
const { listServices } = require("../src/modules/services/service");
const { getShorterAlternative } = require("../src/modules/queues/alternativeService");
const { count } = require("./helpers");

test("demo data produces a suggestion for each pair and is safe to run twice", async () => {
  expect(await addDemoData()).toHaveLength(4);
  const byName = Object.fromEntries((await listServices()).map((s) => [s.name, s.id]));

  expect(await getShorterAlternative(byName["Advising - Main Office"])).toMatchObject({ name: "Advising - Library", minutesSaved: 45 });
  expect(await getShorterAlternative(byName["Tech Help - Student Center"])).toMatchObject({ name: "Tech Help - Library", minutesSaved: 20 });

  const before = [await count("services"), await count("queue_entries"), await count("user_credentials")];
  expect(await addDemoData()).toEqual([]);
  expect([await count("services"), await count("queue_entries"), await count("user_credentials")]).toEqual(before);
}, 30000);
