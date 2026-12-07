const test = require("node:test");
const assert = require("node:assert/strict");
const { handleCommand } = require("../src/commands");

test("#menu displays the main menu", () => {
  assert.match(handleCommand("#menu"), /Menú principal/);
});

test("#help displays exactly the same menu as #menu", () => {
  assert.equal(handleCommand("#help"), handleCommand("#menu"));
});

test("commands ignore surrounding spaces and letter case", () => {
  assert.equal(handleCommand("  #HELP  "), handleCommand("#menu"));
});

test("unknown commands return null", () => {
  assert.equal(handleCommand("#unknown"), null);
  assert.equal(handleCommand("/menu"), null);
});
