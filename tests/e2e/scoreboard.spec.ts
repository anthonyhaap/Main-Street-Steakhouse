import { expect, test } from "@playwright/test";

/**
 * The Sunday board.
 *
 * The live page needs a session, a drafted league and an afternoon of real
 * football, so the fixture at /preview/matchups is what a test can hold still:
 * one invented week, and a switch that runs the clock from kickoff to Monday
 * night. The assertions are the sentences and the odds, because those are the
 * things the page exists to say.
 */

test("the board runs a Sunday forward", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/preview/matchups");

  const hero = page.locator(".sb[data-hero='true']");
  await expect(hero).toHaveCount(1);
  await expect(hero).toHaveAttribute("data-mine", "true");

  // Nothing kicked: the projection is the number, and no odds are claimed
  // beyond what the projections say.
  await page.getByRole("button", { name: "Nothing kicked", exact: true }).click();
  await expect(hero.getByText("Projected to win")).toBeVisible();
  await expect(hero.locator(".sb__proj").first()).toHaveText("projected");

  // One o'clock: football is on, and the card says how much.
  await page.getByRole("button", { name: "One o'clock games on", exact: true }).click();
  await expect(hero.getByText(/Live · \d+ players in action/i)).toBeVisible();
  await expect(hero.getByText("Win probability")).toBeVisible();

  // Monday night: one man against an empty bench, named, with a number.
  await page.getByRole("button", { name: "Monday night", exact: true }).click();
  await expect(hero.locator(".sb__line")).toHaveText(/You need [\d.]+ from \w+\. He's projected [\d.]+\./);

  expect(errors).toEqual([]);
});

test("the odds are stated in text, not only in colour", async ({ page }) => {
  await page.goto("/preview/matchups");
  const nums = page.locator(".sb[data-hero='true'] .sb__odds-nums span");
  await expect(nums).toHaveCount(2);
  for (const text of await nums.allTextContents()) {
    expect(text).toMatch(/^(<1%|>99%|\d{1,3}%)$/);
  }
  // And the bar carries the same split for a screen reader.
  await expect(page.locator(".sb[data-hero='true'] .sb__bar")).toHaveAttribute(
    "aria-label", /%.*%/,
  );
});

test("both lineups open with a game state on every row", async ({ page }) => {
  await page.goto("/preview/matchups");
  await page.getByRole("button", { name: "Late window", exact: true }).click();

  const hero = page.locator(".sb[data-hero='true']");
  await hero.getByRole("button", { name: /Both lineups/ }).click();

  // One row per roster slot, both starters in it — nine slots, two marks apiece.
  const rows = hero.locator(".sb__vs-row");
  await expect(rows).toHaveCount(9);
  await expect(rows.first().locator(".sb__mark")).toHaveCount(2);
  await expect(rows.first().locator(".sb__mark").first()).toBeVisible();
});

test("the board takes the glass on a phone", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "a claim about a phone's width");
  await page.goto("/preview/matchups");
  await page.getByRole("button", { name: "Late window", exact: true }).click();

  const width = page.viewportSize()!.width;
  const hero = page.locator(".sb[data-hero='true']");

  // The card is the page. Four nested boxes used to inset the lineup — the
  // page's gutter, the hero's own padding, two borders and the row — and by
  // the time a name was printed it had 125px of a 390px screen to do it in.
  for (const card of [hero, page.locator(".sb-list .sb").first()]) {
    const box = await card.boundingBox();
    expect(box!.x).toBeLessThanOrEqual(1);
    expect(box!.width).toBeGreaterThanOrEqual(width - 1);
  }

  await hero.getByRole("button", { name: /Both lineups/ }).click();
  const row = (await hero.locator(".sb__vs-row").first().boundingBox())!;
  // The live rail on the card's left edge is the only thing the row gives up.
  expect(row.x).toBeLessThanOrEqual(3);
  expect(row.width).toBeGreaterThanOrEqual(width - 4);

  // Two halves of one row, equal, with the slot between them narrow enough
  // that the pixels go to the players rather than to the pill.
  const cells = hero.locator(".sb__vs-row").first().locator(".sb__vs-cell");
  const [a, h] = [await cells.first().boundingBox(), await cells.last().boundingBox()];
  expect(Math.abs(a!.width - h!.width)).toBeLessThanOrEqual(1);
  const pill = (await hero.locator(".sb__vs-row .pos").first().boundingBox())!;
  expect(pill.width).toBeLessThanOrEqual(44);
  // And neither half is reached by the other: a projection under a name that
  // could not shrink used to land on top of the number opposite it.
  expect(pill.x).toBeGreaterThanOrEqual(a!.x + a!.width - 1);
  expect(pill.x + pill.width).toBeLessThanOrEqual(h!.x + 1);

  // Nothing bought the width by scrolling the document sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
    .toBeLessThanOrEqual(0);

  // The lineup's own header is two halves, not two thirds and a hole. Hiding
  // the "Lineups" label on a phone does not leave an empty middle track —
  // `display: none` removes the grid item — so the home team used to slide
  // into the `auto` column, size itself to its content, and leave a phantom
  // `1fr` at the end. The away name was cut to "Dry Ag…" against a home name
  // sitting comfortably, which is the tell: two tracks, and both names whole.
  const tracks = await hero.locator(".sb__vs-head")
    .evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(" ").map(parseFloat));
  expect(tracks).toHaveLength(2);
  expect(Math.abs(tracks[0] - tracks[1])).toBeLessThanOrEqual(1);
  const names = hero.locator(".sb__vs-head .sb__vs-team b");
  for (let i = 0; i < await names.count(); i++) {
    const [scroll, client] = await names.nth(i)
      .evaluate((e) => [e.scrollWidth, e.clientWidth]);
    expect(scroll, `"${await names.nth(i).innerText()}" is truncated`)
      .toBeLessThanOrEqual(client + 1);
  }
});

test("the state chip keeps its line on a phone, in every state", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "a claim about a phone's width");
  await page.goto("/preview/matchups");

  // The card's top row held four things — the state, "Your table" and two
  // icon buttons — and the one that gave was the only one carrying a fact:
  // "Live · 6 players in action" broke over two lines and doubled the height
  // of the first thing on the card.
  for (const stage of ["Nothing kicked", "One o'clock games on", "Late window", "Monday night"]) {
    await page.getByRole("button", { name: stage, exact: true }).click();
    const chips = page.locator(".sb__top .badge");
    for (let i = 0; i < await chips.count(); i++) {
      const box = (await chips.nth(i).boundingBox())!;
      expect(box.height, `${stage}: "${await chips.nth(i).innerText()}" wrapped`)
        .toBeLessThanOrEqual(26);
    }
  }
});

test("the numbers say when they were written", async ({ page }) => {
  await page.goto("/preview/matchups");
  await expect(page.getByText(/Scores .*(ago|not yet scored)/)).toBeVisible();
});

test("the argument happens on the game it is about", async ({ page }) => {
  await page.goto("/preview/matchups");
  await page.getByRole("button", { name: "Late window", exact: true }).click();

  const hero = page.locator(".sb[data-hero='true']");

  // The closed line carries the count and the last thing said, so a quiet
  // thread and a loud one do not look the same.
  await expect(hero.locator(".sb__talk-n")).toHaveText("4");
  await expect(hero.locator(".sb__talk-teaser")).toContainText("Kicker's on bye");

  const messages = hero.locator(".talk__msg");
  await expect(messages).toHaveCount(4);
  await expect(messages.first()).toContainText("Starting Robinson over Gibbs is a choice.");

  // Who said it, and from which side of the game.
  await expect(messages.first()).toHaveAttribute("data-mine", "true");
  await expect(messages.nth(1)).toHaveAttribute("data-side", "away");
  // A third party heckling somebody else's table belongs to neither side.
  await expect(messages.nth(2)).not.toHaveAttribute("data-side", /home|away/);

  // A fixture has no session, so it gets the thread and no way to post.
  await expect(hero.locator(".talk__form")).toHaveCount(0);
});

test("a game nobody has talked about invites the first line", async ({ page }) => {
  await page.goto("/preview/matchups");
  await page.getByRole("button", { name: "Late window", exact: true }).click();

  const quiet = page.locator(".sb-list .sb").first();
  await expect(quiet.locator(".sb__talk-n")).toHaveCount(0);
  await expect(quiet.locator(".sb__talk-teaser")).toHaveText("Say something about this one");
});

test("playoff odds are withheld until the draft", async ({ page }) => {
  await page.goto("/preview/standings");

  await page.getByRole("button", { name: "Before the draft" }).click();
  await expect(page.getByText(/Playoff odds unlock after the draft/)).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Playoffs" })).toHaveCount(0);
  await expect(page.getByText("Listed alphabetically · no seeding until week one")).toBeVisible();

  // Mid-season, the same board publishes them.
  await page.getByRole("button", { name: "Week 11" }).click();
  await expect(page.getByRole("columnheader", { name: "Playoffs" })).toBeVisible();
  // The table's own note; the race card under it says the same words.
  await expect(page.locator(".note").getByText(/simulated seasons/)).toBeVisible();
});

test("a card can be sent to the chat from the board it is on", async ({ page }) => {
  await page.goto("/preview/matchups");

  // The share page and its opengraph image have existed since the card was
  // built; the only way to reach them was the Tuesday recap on the front page,
  // which is not where anybody is sitting when the thing worth sending
  // happens.
  const send = page.getByRole("button", { name: "Send this game to the chat" });
  await expect(send.first()).toBeVisible();
  await send.first().click();

  // League and week, the two sides, and the link that unfurls — the same three
  // lines the Tuesday recap sends, so the chat hears one voice.
  const sent = page.locator("pre.note");
  await expect(sent).toContainText("Main Street Steakhouse · Week 11");
  await expect(sent).toContainText(/https:\/\/steakhouse\.football\/share\/matchup\/m1$/);
  await expect(sent).toContainText(/Ray [\d.]+ — Dev [\d.]+/);
});

test("before kickoff it sends the projections, not a nil-nil", async ({ page }) => {
  await page.goto("/preview/matchups");
  await page.getByRole("button", { name: "Nothing kicked", exact: true }).click();
  await page.getByRole("button", { name: "Send this game to the chat" }).first().click();

  await expect(page.locator("pre.note")).toContainText(/Ray \(proj\. [\d.]+\) vs\. Dev \(proj\. [\d.]+\)/);
});

test("a quarterfinal week reads like one", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/preview/matchups");
  await page.getByRole("button", { name: "Quarterfinals", exact: true }).click();

  // The week says what it is, and what it is for.
  await expect(page.locator(".po-head__title")).toHaveText("Quarterfinals");
  await expect(page.locator(".po-head__line")).toContainText("Win or go home");

  // Your game is still on top, named as a quarterfinal, seeds on both sides,
  // and it says who is waiting: the 3 seed's winner gets the 2.
  const hero = page.locator(".sb[data-hero='true']");
  await expect(hero).toHaveAttribute("data-round", "quarterfinal");
  await expect(hero.locator(".sb__round")).toHaveText("Quarterfinal");
  await expect(hero.locator(".sb__seed")).toHaveText(["6", "3"]);
  await expect(hero.locator(".sb__stakes")).toHaveText(
    "Winner gets (2) Ribeye Rebellion in the semifinals. Loser is done.");

  // The byes are named, not missing, with who they get.
  const byes = page.locator(".po-bye--row");
  await expect(byes).toHaveCount(2);
  await expect(byes.first()).toContainText("Tomahawk Club");
  await expect(byes.first()).toContainText("Gets the winner of (4) Gridiron Butchers vs (5) Prime Cut.");

  // And the teams that missed the cut are set apart, in the Turd Bowl.
  const turd = page.locator("section[aria-label='Turd Bowl'] .sb");
  await expect(turd).toHaveCount(1);
  await expect(turd.locator(".sb__round")).toHaveText("Turd Bowl");
  await expect(turd.locator(".sb__stakes")).toHaveText(
    "Turd Bowl: win and you play on for seventh. Lose and the season is over.");

  expect(errors).toEqual([]);
});

test("the playoff page draws both brackets, projected and real", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/preview/playoffs");

  // November: no bracket yet, so it is the standings' bracket, and says so.
  await page.getByRole("button", { name: "November", exact: true }).click();
  await expect(page.getByText("If the season ended today")).toBeVisible();
  const qf = page.locator("section[aria-label='Quarterfinals']");
  await expect(qf.locator(".bk__game")).toHaveCount(2);
  await expect(qf.locator(".bk__bye")).toHaveCount(2);
  await expect(qf.locator(".bk__game").first().locator(".bk__seed")).toHaveText(["3", "6"]);

  // Semifinal Sunday: the first round is decided, the 4–5 winner is in with the 1.
  await page.getByRole("button", { name: "Semifinal Sunday", exact: true }).click();
  const sf = page.locator("section[aria-label='Semifinals'] .bk__game");
  await expect(sf).toHaveCount(2);
  await expect(sf.first()).toContainText("Prime Cut");
  await expect(sf.first()).toContainText("Wagyu Warriors");
  await expect(sf.first()).toHaveAttribute("href", /\/matchups\/s1\?week=16/);
  // The final is not set yet, and says who it will be.
  await expect(page.locator("section[aria-label='Championship'] .bk__row[data-empty='true']").first())
    .toContainText("Winner of");

  // The Turd Bowl: the best first-round winner sits out the semifinal.
  await page.getByRole("tab", { name: "Turd Bowl" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Turd Bowl");
  const tsf = page.locator("section[aria-label='Semifinal']");
  await expect(tsf.locator(".bk__bye")).toContainText("Ribeye Rebellion");
  await expect(tsf.locator(".bk__game")).toContainText("Flank Steak Fury");

  // It's over: a champion, and a seventh-place finisher.
  await page.getByRole("button", { name: "It's over", exact: true }).click();
  await expect(page.locator(".bk__winner")).toContainText("Seventh place");
  await expect(page.locator(".bk__winner")).toContainText("Ground Round");
  await page.getByRole("tab", { name: "Playoffs" }).click();
  await expect(page.locator(".bk__winner")).toContainText("Champion");
  await expect(page.locator(".bk__winner")).toContainText("Dry Aged Dynasty");

  expect(errors).toEqual([]);
});
