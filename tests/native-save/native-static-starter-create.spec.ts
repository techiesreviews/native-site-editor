import { expect, test, type Page } from '@playwright/test';
import { selectText } from './click-text';
import { storedDrafts } from './drafts';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { NATIVE_STARTER_VERSION } from '../../worker/starter';

// Native source only: the ordinary demo fixture supplies the pre-creation account.
test('Create site commits the native starter and every public page works without JavaScript', { tag: "@native-static" }, async ({ page, context, browser, baseURL }) => {
  test.skip(!process.env.ASE_NATIVE_STARTER_SOURCE, 'Run test:browser:native-static -- --spec native-static-starter-create.');
  expect(process.env.ASE_NATIVE_STARTER_SOURCE).toBe('native-static');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.addCookies([
    { name: 'ase_demo_signed_out', value: '1', url: baseURL! },
    { name: 'ase_demo_browser', value: `native-create-${Date.now()}`, url: baseURL! },
  ]);
  await page.request.post(`${baseURL}/__demo/onboarding`, { data: { reset: true, repositories: 'none', installed: false } });
  await page.goto(baseURL!);
  await page.getByRole('link', { name: 'Continue with GitHub' }).click();
  await page.getByRole('button', { name: 'Add from GitHub', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Create your site' })).toBeVisible();
  await page.getByLabel('Repository name').fill('native-proof');
  await page.getByRole('radio', { name: /Starter site/ }).check();
  await page.getByRole('button', { name: 'Create site' }).click();
  await expect(page.getByRole('heading', { name: 'Your site is ready' })).toBeVisible({ timeout: 30_000 });
  const state = await (await page.request.get(`${baseURL}/__demo/onboarding`)).json();
  expect(state.created).toEqual([{ name: 'native-proof', private: true, description: 'A website edited with Native Site Editor' }]);
  expect(state.installs).toBe(1);
  expect(state.authorizations).toBe(1);
  expect(state.starterFetches).toBe(0); // No codeload/template request.
  // The ready page's thumbnail is the new home page itself: its components drawn without scripts (declarative shadow roots).
  const thumbnail = page.locator('.wizard-preview__frame');
  await expect(thumbnail).toHaveAttribute('srcdoc', /shadowrootmode/, { timeout: 30_000 });
  await expect(page.frameLocator('.wizard-preview__frame').getByRole('heading', { name: 'A short, clear headline for the page.' })).toBeVisible();
  const head = await (await page.request.get(`${baseURL}/__demo/head?repo=native-proof`)).json();
  expect(head.commit).toMatch(/^[a-f0-9]{40}$/);

  const root = resolve('public/native-static-starter', NATIVE_STARTER_VERSION);
  const manifest = JSON.parse(readFileSync(resolve(root, 'manifest.json'), 'utf8')) as {
    files: { path: string; size: number; sha256: string }[]; inline: { path: string; content: string }[];
  };
  const repositories = await (await page.request.get(`${baseURL}/api/repositories`)).json();
  const repository = repositories.find((entry: { name: string }) => entry.name === 'native-proof');
  expect(repository).toBeTruthy();
  const snapshotResponse = await page.request.get(`${baseURL}/api/snapshot?repo=${encodeURIComponent(repository.full_name)}&branch=main`);
  expect(snapshotResponse.status()).toBe(200);
  const snapshot = await snapshotResponse.json();
  expect(snapshot.commit).toBe(head.commit);
  expect(snapshot.tree).toBeDefined();
  expect(snapshot.tree.filter((entry: { type: string }) => entry.type === 'blob').map((entry: { path: string }) => entry.path).sort())
    .toEqual([...manifest.files, ...manifest.inline].map(entry => entry.path).sort());
  const committed = new Map<string, Buffer>();
  for (const entry of [...manifest.files, ...manifest.inline]) {
    const response = await page.request.get(`${baseURL}/__demo/file?repo=native-proof&path=${encodeURIComponent(entry.path)}`);
    expect(response.status(), entry.path).toBe(200);
    const bytes = await response.body();
    committed.set(entry.path, bytes);
    if ('sha256' in entry) {
      const original = readFileSync(resolve(root, 'files', `${entry.path}.asset`));
      expect(original.length).toBe(entry.size);
      expect(createHash('sha256').update(original).digest('hex')).toBe(entry.sha256);
      // The worker deliberately removes the template's deployment address and noindex (also AGENTS.md's note on it).
      const expected = entry.path.endsWith('.png') ? original : Buffer.from(original.toString('utf8')
        .split('https://native-site-editor-starter-test.lexvd.workers.dev').join('')
        .replace(entry.path.endsWith('.html') && entry.path !== '404.html' ? /[ \t]*<meta name="robots" content="noindex">\r?\n?/g : /$^/, '')
        .replace(entry.path === 'AGENTS.md' ? / The site is kept out of search results[^\n]*? because this is a test domain\./g : /$^/, ''));
      expect(bytes.equals(expected), entry.path).toBe(true);
    } else if (entry.path === '.nojekyll') {
      // GitHub Pages publishes every file as is (slice 81): committed empty, as vendored.
      expect(bytes.length).toBe(0);
    } else {
      expect(entry.path).toBe('.editor/config.json');
      expect(bytes.toString()).toBe(JSON.stringify({ site: { name: 'Native proof' } }, null, 2) + '\n');
    }
  }
  const html = [...committed.keys()].filter(path => path.endsWith('.html'));
  const routes = html.filter(path => !path.startsWith('components/'));
  expect(routes.sort()).toEqual([
    '404.html', 'about/index.html', 'index.html', 'work/fern-and-kettle/index.html',
    'work/harbour-lane-pottery/index.html', 'work/meadow-row-allotments/index.html',
  ]);
  for (const path of html) expect(committed.get(path)!.toString()).not.toMatch(/data-key=|data-native-|astro-native|public\/template|\.editor\/loader/i);
  const png = [...committed.keys()].find(path => path.endsWith('.png'))!;
  expect(png).toBeTruthy();
  expect(committed.get(png)!.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  expect(errors).toEqual([]);

  // A plain byte server: no editor routes or HTML transform.
  const requests: string[] = [];
  const server = createServer((request, response) => {
    const path = new URL(request.url!, 'http://localhost').pathname;
    requests.push(path);
    const file = path.endsWith('/') ? `${path.slice(1)}index.html` : path.slice(1);
    const bytes = file.startsWith('.editor/') ? undefined : committed.get(file);
    response.statusCode = bytes ? 200 : 404;
    const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.png') ? 'image/png' : 'text/plain';
    response.setHeader('Content-Type', type);
    response.end(bytes);
  });
  const staticContext = await browser.newContext({ javaScriptEnabled: false });
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Static listener did not bind');
    const origin = `http://127.0.0.1:${address.port}`;
    const publicPage = await staticContext.newPage();
    const network: { url: string; status: number; type: string }[] = [];
    publicPage.on('response', response => network.push({ url: response.url(), status: response.status(), type: response.request().resourceType() }));
    for (const path of routes) {
      const route = path === 'index.html' ? '/' : path.endsWith('/index.html') ? `/${path.slice(0, -10)}` : `/${path}`;
      const response = await publicPage.goto(`${origin}${route}`);
      expect(response!.status()).toBe(200);
      expect((await response!.body()).equals(committed.get(path)!)).toBe(true);
      const source = committed.get(path)!.toString();
      const text = (tag: string) => new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(source)![1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
      await expect(publicPage.locator('h1')).toBeVisible();
      await expect(publicPage.locator('h1')).toHaveText(text('h1'));
      await expect(publicPage).toHaveTitle(text('title'));
      await expect(publicPage.locator('main')).toBeVisible();
      for (const reference of await publicPage.locator('link[rel=stylesheet], link[rel=icon], meta[property="og:image"]').all()) {
        const target = (await reference.getAttribute('href')) ?? (await reference.getAttribute('content'));
        expect(target).toMatch(/^\//);
        expect((await staticContext.request.get(`${origin}${target}`)).status(), target!).toBe(200);
      }
      const scripts = publicPage.locator('script:not([type="application/ld+json"])');
      await expect(scripts).toHaveCount(1);
      await expect(scripts).toHaveAttribute('type', 'module');
      await expect(scripts).toHaveAttribute('src', '/components/components.js');
      await expect(scripts).toHaveText('');
      for (const metadata of await publicPage.locator('script[type="application/ld+json"]').all()) expect(JSON.parse((await metadata.textContent())!)).toHaveProperty('@context', 'https://schema.org');
      for (const image of await publicPage.locator('img').all()) expect(await image.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    }
    expect(network.some(entry => entry.type === 'stylesheet')).toBe(true);
    // Every image remains available byte for byte, including metadata assets.
    for (const path of [...committed.keys()].filter(path => path.startsWith('images/'))) {
      const response = await staticContext.request.get(`${origin}/${path}`);
      expect(response.status(), path).toBe(200);
      expect((await response.body()).equals(committed.get(path)!)).toBe(true);
    }
    for (const entry of network) { expect(entry.url.startsWith(origin)).toBe(true); expect(entry.status, entry.url).toBe(200); }
    expect(requests.some(path => path.includes('.editor') || /\.(?:js|mjs)$/.test(path))).toBe(false);
    expect((await staticContext.request.get(`${origin}/.editor/config.json`)).status()).toBe(404);
    const pngResponse = await staticContext.request.get(`${origin}/${png}`);
    expect((await pngResponse.body()).equals(committed.get(png)!)).toBe(true);
    for (const path of [...committed.keys()].filter(path => path.endsWith('.css'))) {
      expect((await (await staticContext.request.get(`${origin}/${path}`)).body()).equals(committed.get(path)!)).toBe(true);
    }

    // The same committed bytes also render components with the site's own loader.
    const componentContext = await browser.newContext({ javaScriptEnabled: true });
    try {
      const componentPage = await componentContext.newPage();
      const componentErrors: string[] = [];
      const componentNetwork: { url: string; status: number }[] = [];
      componentPage.on('pageerror', error => componentErrors.push(error.message));
      componentPage.on('response', response => componentNetwork.push({ url: response.url(), status: response.status() }));
      await componentPage.goto(origin);
      const tags = [...new Set([...committed.get('index.html')!.toString().matchAll(/<([a-z][a-z0-9]*-[a-z0-9-]+)\b/g)].map(([, tag]) => tag))];
      expect(tags).toContain('site-header');
      for (const tag of tags) {
        await expect(componentPage.locator(`${tag}:not(:defined)`)).toHaveCount(0);
        await expect.poll(() => componentPage.locator(tag).evaluateAll(elements => elements.every(element => element.shadowRoot !== null))).toBe(true);
        await expect.poll(() => componentNetwork.some(entry => entry.url === `${origin}/components/${tag}/${tag}.css` && entry.status === 200)).toBe(true);
      }
      await expect(componentPage.locator('site-header nav')).toBeVisible();
      await expect(componentPage.locator('h1[slot="title"]')).toBeVisible();
      expect(componentNetwork.some(entry => entry.url === `${origin}/components/components.js` && entry.status === 200)).toBe(true);
      for (const entry of componentNetwork) {
        expect(entry.url.startsWith(origin)).toBe(true);
        expect(entry.status, entry.url).toBe(200);
      }
      expect(componentErrors).toEqual([]);
    } finally {
      await componentContext.close();
    }
  } finally {
    await staticContext.close();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

// Lex's report (2026-10-09): Start your site → Starter site in an empty
// repository, then the hero: its edit bar offers Layout and Tone, both while
// the starter is only drafts and once it is saved.
test('the Starter site drafted into an empty repository offers Layout and Tone on its hero, before and after the first save', { tag: '@native-static' }, async ({ page, baseURL }) => {
  test.skip(!process.env.ASE_NATIVE_STARTER_SOURCE, 'Run test:browser:native-static -- --spec native-static-starter-create.');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const frame = page.frameLocator('.native-preview-frame');
  const bar = page.getByRole('toolbar', { name: 'Edit bar', exact: true });
  await draftStarter(page, baseURL!);
  const heroFields = async () => {
    const heading = frame.locator('section-hero > h1[slot="title"]');
    await expect(heading).toBeVisible({ timeout: 30_000 });
    await selectText(heading);
    await heading.press('Escape');
    await expect(bar.locator('.edit-bar__kind')).toHaveText('Section hero');
    // Variants sit behind one Variants button.
    await bar.getByRole('button', { name: 'Variants', exact: true }).click();
    const variants = page.getByRole('dialog').filter({ has: page.getByRole('combobox', { name: 'Layout', exact: true }) });
    await expect(variants.getByRole('combobox', { name: 'Layout', exact: true }).locator('option')).toHaveText(['Default', 'Centered']);
    await expect(variants.getByRole('combobox', { name: 'Tone', exact: true }).locator('option')).toHaveText(['No tone (follows the page)', 'Light', 'Dark', 'Brand', 'Accent']);
    await page.keyboard.press('Escape');
  };
  await heroFields();
  expect((await (await page.request.get(`${baseURL}/__demo/head?repo=starter-drafts`)).json()).commit, 'drafts only').toBeNull();

  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.locator('.publish-menu__message')).toContainText('Saved to GitHub', { timeout: 30_000 });
  await page.reload();
  await heroFields();
  expect(errors).toEqual([]);
});

// A reload can come before the browser has stored that a save's drafts are gone. They are then dropped as equal to
// GitHub's files once the page shows. Without their text, only Recent work remains in the preview.
test('the published starter stays on screen when a reload still finds its drafts', { tag: '@native-static' }, async ({ page, baseURL }) => {
  test.skip(!process.env.ASE_NATIVE_STARTER_SOURCE, 'Run test:browser:native-static -- --spec native-static-starter-create.');
  const template = 'components/section-hero/section-hero.html';
  const hero = page.frameLocator('.native-preview-frame').locator('section-hero > h1[slot="title"]');
  await draftStarter(page, baseURL!);
  await expect(hero).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await storedDrafts(page)).map(draft => draft.path)).toContain(template);
  const first = await storedDrafts(page);
  const kept = await draftRecords(page);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.locator('.publish-menu__message')).toContainText('Saved to GitHub', { timeout: 30_000 });
  await expect.poll(() => storedDrafts(page)).toEqual([]);
  const saved = async (path: string) => {
    const response = await page.request.get(`${baseURL}/__demo/file?repo=starter-drafts&path=${encodeURIComponent(path)}`);
    expect(response.status(), path).toBe(200);
    return response.text();
  };
  for (const path of ['index.html', template]) {
    expect(await saved(path), path).toBe(first.find(draft => draft.path === path)?.content);
  }
  await draftRecords(page, kept);

  // Hold the comparison until the preview has drawn the page from the still-present drafts.
  await page.addInitScript(() => {
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    const held = new Promise<void>(resolve => { window.addEventListener('compare-drafts', () => resolve(), { once: true }); });
    crypto.subtle.digest = async (...args) => { Object.assign(window, { comparing: true }); await held; return digest(...args); };
  });
  await page.reload();
  await expect(hero).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => 'comparing' in window);
  expect((await storedDrafts(page)).map(draft => draft.path)).toContain(template);
  await page.evaluate(() => { window.dispatchEvent(new Event('compare-drafts')); });
  await expect.poll(() => storedDrafts(page)).toEqual([]);
  // Watch every frame after the drafts go. A late redraw can hide the heading even after it first looked right.
  const stayedVisible = await hero.evaluate(async () => {
    const until = performance.now() + 1_500;
    do {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const heading = document.querySelector('section-hero > h1[slot="title"]');
      if (!heading?.getClientRects().length || heading.textContent?.trim() !== 'A short, clear headline for the page.') return false;
    } while (performance.now() < until);
    return true;
  });
  expect(stayedVisible, 'the heading stayed on screen through later redraws').toBe(true);
  await expect(hero).toBeVisible();
});

/** Chooses Starter site in an empty repository: the whole starter is then drafts. */
async function draftStarter(page: Page, baseURL: string) {
  await page.goto(baseURL);
  const control = (data: unknown) => page.request.post(`${baseURL}/__demo/onboarding`, { data });
  await control({ reset: true });
  await control({ repositories: 'none', add: [{ name: 'starter-drafts', kind: 'empty' }] });
  const repositories = (await (await page.request.get(`${baseURL}/api/repositories?refresh=1`)).json()) as { id: number; name: string }[];
  const repository = repositories.find(entry => entry.name === 'starter-drafts')!;
  await page.goto(`${baseURL}/#repo=${repository.id}&branch=main`);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Start your site' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Starter site/ }).click();
}

/** The browser's stored draft records as they are, or `records` put back in their place. */
async function draftRecords(page: Page, records?: [IDBValidKey, unknown][]) {
  return page.evaluate(async records => {
    const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const db = await done(indexedDB.open('native-site-editor-drafts'));
    try {
      const store = db.transaction('drafts', records ? 'readwrite' : 'readonly').objectStore('drafts');
      if (records) { await Promise.all(records.map(([key, value]) => done(store.put(value, key)))); return records; }
      const [keys, values] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
      return keys.map((key, index): [IDBValidKey, unknown] => [key, values[index]]);
    } finally { db.close(); }
  }, records);
}
