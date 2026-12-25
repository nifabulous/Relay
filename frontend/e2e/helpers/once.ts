import { expect, test, type TestInfo } from "@playwright/test";

/**
 * For tests that set their own viewports, so running them in every project would only repeat them. They run in
 * `desktop` and skip elsewhere. If that project is renamed or removed, they fail instead of skipping everywhere.
 */
export function onceInDesktopProject(testInfo: TestInfo) {
  const PROJECT = "desktop";
  expect(testInfo.config.projects.map(({ name }) => name)).toContain(PROJECT);
  test.skip(testInfo.project.name !== PROJECT, `sets its own viewports, so the ${PROJECT} project covers it`);
}
