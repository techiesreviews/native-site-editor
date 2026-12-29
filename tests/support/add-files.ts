import { expect, type Locator } from "@playwright/test";

/** Media, or a picker, has read the site's files: until then it refuses added files with
 * "Repository images are loading." Its count for screen readers is written once the read is in. */
export async function libraryRead(library: Locator) {
  await expect(library.locator('.media-library__browse > [role="status"]')).toHaveText(/^\d+ of \d+ files/);
}

type Files = Parameters<Locator["setInputFiles"]>[0];

/** Add files through Media's or a picker's own file input, once the library takes them. */
export async function addFiles(library: Locator, files: Files) {
  await libraryRead(library);
  await library.locator('input[name="media-upload"]').setInputFiles(files);
}
