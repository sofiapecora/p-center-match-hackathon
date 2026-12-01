import { expect, test, type Page } from "@playwright/test";

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  // Nothing may be loaded from another host at runtime.
  page.on("request", (r) => { const url = new URL(r.url()); if (url.protocol.startsWith("http") && url.hostname !== "127.0.0.1") errors.push(`external request: ${r.url()}`); });
  return errors;
}
/** A cheap hash of the canvas, plus the number of "above the ceiling" red pixels and of distinct colours. */
const canvasStats = (page: Page) => page.getByTestId("stage3d").evaluate((el) => {
  const canvas = el as HTMLCanvasElement;
  const px = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
  let hash = 0, alert = 0;
  const colours = new Set<number>();
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i]!, g = px[i + 1]!, b = px[i + 2]!;
    hash = (hash * 31 + r + g * 3 + b * 7) | 0;
    if (Math.abs(r - 255) < 8 && Math.abs(g - 90) < 14 && Math.abs(b - 54) < 14) alert++;
    colours.add((r >> 4) * 256 + (g >> 4) * 16 + (b >> 4));
  }
  return { hash, alert, colours: colours.size };
});
const verdict = (page: Page, code: string) => page.locator(`[data-sport="${code}"]`).getAttribute("data-verdict");
const noRoundCornersOrGradients = (page: Page) => page.evaluate(() => [...document.querySelectorAll("*")].flatMap((el) => {
  const s = getComputedStyle(el);
  return s.borderRadius !== "0px" || /gradient/.test(s.backgroundImage) || / [1-9]\d*px [1-9]\d*px 0px(?! -)/.test("") ? [el.tagName + "." + el.className] : [];
}));
const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const width of [1300, 400]) {
  test(`sample to ledger, suggestions and 3D at ${width}px`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "How it works" })).toBeVisible();
    await page.screenshot({ path: `tests/screens/${width}-1-empty.png`, fullPage: true });

    // No confirm step: the sample goes straight to the results, with every value editable in 01.
    await page.getByRole("button", { name: "See an example" }).click();
    await expect(page.getByRole("button", { name: "Edit Hall B Length" })).toBeVisible();

    await expect(page.getByTestId("ledger")).toBeVisible();
    for (const [code, expected] of [["AR", "WI"], ["CA", "WI"], ["PB", "MI"], ["MG", "MI"], ["BO", "MI"]]) expect(await verdict(page, code!)).toBe(expected);
    await expect(page.getByTestId("suggestion")).toBeVisible();
    await expect(page.getByTestId("source-tag")).toContainText("no AI text");

    await page.waitForTimeout(800);
    const first = await canvasStats(page);
    expect(first.colours).toBeGreaterThan(30);
    await page.screenshot({ path: `tests/screens/${width}-3-results.png`, fullPage: true });
    await page.getByRole("button", { name: "Tue and Thu evenings" }).click();
    await page.waitForTimeout(800);
    expect((await canvasStats(page)).hash).not.toBe(first.hash);
    await page.getByRole("button", { name: "Mon and Wed evenings" }).click();

    // Lower Hall A, where casting is fitted, to 6 m: the casting marker turns red.
    await page.locator("details.try").evaluate((d) => { (d as HTMLDetailsElement).open = true; }); // what-if controls sit behind "What if…"
    await page.getByLabel("Try a different value").selectOption("A.ceiling");
    await page.waitForTimeout(500);
    const before = (await canvasStats(page)).alert;
    await page.getByTestId("slider").fill("6");
    await page.waitForTimeout(900);
    expect((await canvasStats(page)).alert).toBeGreaterThan(width < 500 ? before + 1 : before + 20);
    await page.getByTestId("stage3d").screenshot({ path: `tests/screens/${width}-4-ceiling-6m.png` });
    await page.getByRole("button", { name: "Reset to confirmed values" }).click();

    // Keyboard control of the camera.
    await page.getByTestId("stage3d").focus();
    const still = await canvasStats(page);
    await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(300);
    expect((await canvasStats(page)).hash).not.toBe(still.hash);

    await page.getByRole("button", { name: "2D plan" }).click();
    await expect(page.getByRole("img", { name: /Floor fitting/ })).toBeVisible();
    await page.screenshot({ path: `tests/screens/${width}-5-plan.png`, fullPage: false });
    await page.getByRole("button", { name: "3D", exact: true }).click();
    await expect(page.getByTestId("stage3d")).toBeVisible();

    // Permission switch changes the verdicts.
    await page.locator("details.try").evaluate((d) => { (d as HTMLDetailsElement).open = true; }); // what-if controls sit behind "What if…"
    await page.getByRole("group", { name: "Permanent installations allowed (what-if)" }).getByRole("button", { name: "Yes" }).click();
    expect(await verdict(page, "PB")).toBe("WI");

    // A sport in the overview opens its details; a record there opens its source.
    await page.getByTestId("ledger").getByRole("button", { name: /Archery/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: /Show record/ }).first().click();
    await expect(page.getByRole("dialog").last()).toContainText("evidence");
    await page.screenshot({ path: `tests/screens/${width}-6-record.png` });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    expect(await noRoundCornersOrGradients(page)).toEqual([]);
    expect(await noSidewaysScroll(page)).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });
}

test("the example goes straight to results with a report to download", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await page.getByRole("button", { name: "See an example" }).click();
  await expect(page.getByText("Preliminary screening")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download report (PDF)" })).toBeVisible();
  expect(await verdict(page, "AR")).toBe("WI");
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".report")).toContainText("All seven sports");
  await page.emulateMedia({ media: "screen" });
  expect(errors).toEqual([]);
});

test("typed dimensions work without a model, and an outdoor site has no floor fitting", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Enter the size by hand" }).click();
  for (const [label, value] of [["Hall 1 Length", "30"], ["Hall 1 Width", "18"], ["Hall 1 Clear ceiling height", "6"]]) {
    await page.getByRole("button", { name: `Edit ${label}`, exact: true }).click();
    await page.getByLabel(label!, { exact: true }).fill(value!);
    await page.getByLabel(label!, { exact: true }).press("Enter");
  }
  expect(await verdict(page, "AR")).toBe("WI");
  expect(await verdict(page, "CA")).toBe("MI");

  await page.getByText(/^More details/).first().click();
  await page.getByRole("button", { name: "Edit Hall 1 kind" }).click();
  await page.getByLabel("Hall 1 kind").selectOption("outdoor_area");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Edit Hall 1 Setting" }).click();
  await page.getByLabel("Hall 1 Setting").selectOption("outdoor");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("No floor fitting for this site.")).toBeVisible();
  expect(await verdict(page, "PB")).toBe("NS");
  expect(errors).toEqual([]);
});

test("the guided tour changes evening slots and stops on request", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1300, height: 900 }, reducedMotion: "no-preference" });
  const page = await context.newPage();
  const errors = watchErrors(page);
  await page.goto("http://127.0.0.1:8799/");
  await page.getByRole("button", { name: "See an example" }).click();
  await page.getByRole("button", { name: "Play tour" }).click();
  await expect(page.getByRole("button", { name: "Tue and Thu evenings" })).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
  await page.screenshot({ path: "tests/screens/1300-tour.png" });
  const fps = await page.evaluate(() => new Promise<number>((resolve) => {
    let frames = 0; const start = performance.now();
    const tick = () => { frames++; if (performance.now() - start < 2000) requestAnimationFrame(tick); else resolve(frames / 2); };
    requestAnimationFrame(tick);
  }));
  console.log(`      frame rate during the tour: ${fps.toFixed(0)} fps (headless)`);
  await page.getByRole("button", { name: "Stop tour" }).click();
  await expect(page.getByRole("button", { name: "Play tour" })).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});
