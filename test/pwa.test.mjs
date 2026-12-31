import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.webmanifest"), "utf8"));
const serviceWorker = fs.readFileSync(path.join(root, "sw.js"), "utf8");
const pagesWorkflow = fs.readFileSync(path.join(root, ".github", "workflows", "pages.yml"), "utf8");

test("the app reports service-worker updates and reloads after controller change", () => {
  assert.match(app, /const hadController = Boolean\(navigator\.serviceWorker\.controller\);/);
  assert.match(app, /registration\.waiting && hadController/);
  assert.match(app, /navigator\.serviceWorker\.addEventListener\("controllerchange"/);
  assert.match(app, /Launchpad updated for offline use\. Reloading…/);
  assert.match(app, /window\.location\.reload\(\);/);
});

test("the service worker caches a versioned shell and only falls back to HTML for navigations", () => {
  assert.match(serviceWorker, /const CACHE_NAME = "touchscreen-launchpad-v\d+";/);
  assert.match(serviceWorker, /"\.\/src\/bootstrap\.js\?version=\d+"/);
  assert.match(serviceWorker, /"\.\/app\.js\?version=\d+"/);
  assert.match(serviceWorker, /self\.skipWaiting\(\)/);
  assert.match(serviceWorker, /self\.clients\.claim\(\)/);
  assert.match(serviceWorker, /const CACHE_PREFIX = "touchscreen-launchpad-";/);
  assert.match(serviceWorker, /cacheName\.startsWith\(CACHE_PREFIX\)/);
  assert.match(serviceWorker, /caches\.open\(CACHE_NAME\)/);
  assert.match(serviceWorker, /const isNavigationRequest = event\.request\.mode === "navigate"/);
  assert.match(serviceWorker, /isNavigationRequest[\s\S]*caches\.open\(CACHE_NAME\)/);
  for (const moduleName of ["arrangement", "audio-lifecycle", "clocked-sequencer", "effects", "history", "input-adapter", "midi", "midi-file", "migrations", "performance-engine", "performance-export", "recording", "sample-editor", "sample-library", "sequencer", "slices", "transport", "voice-registry", "wav"]) {
    assert.match(serviceWorker, new RegExp(`"\\.\\/src\\/${moduleName}\\.js\\?version=\\d+"`));
  }
  assert.match(serviceWorker, /"\.\/src\/storage\/indexed-db\.js\?version=\d+"/);
  assert.match(serviceWorker, /"\.\/src\/storage\/local-settings\.js\?version=\d+"/);
});

test("manifest and app shell use relative installable-PWA metadata", () => {
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.scope, "./");
  assert.equal(manifest.display, "standalone");
  assert.ok(manifest.icons.length > 0);
  assert.match(html, /<link rel="manifest" href="manifest\.webmanifest" \/>/);
  assert.match(html, /<meta name="theme-color" content="#070b16" \/>/);
});

test("Pages validates and stages the same module graph that local checks exercise", () => {
  assert.match(pagesWorkflow, /npm run validate/);
  assert.match(pagesWorkflow, /cp -R src _site\/src/);
  assert.doesNotMatch(pagesWorkflow, /codex\/launchpad-\*/);
  assert.match(pagesWorkflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(pagesWorkflow, /actions\/checkout@[0-9a-f]{40}/g);
  assert.match(pagesWorkflow, /actions\/configure-pages@[0-9a-f]{40}/);
  assert.match(pagesWorkflow, /actions\/upload-pages-artifact@[0-9a-f]{40}/);
  assert.match(pagesWorkflow, /actions\/deploy-pages@[0-9a-f]{40}/);
});


const siteUrl = new URL("https://launchpad.test/project/");

function cacheKey(url) {
  const key = new URL(url);
  key.hash = "";
  return key.href;
}

function moduleReferences(source, importer) {
  // Parse static declarations without evaluating the browser module.
  const parser = spawnSync(process.execPath, [
    "--no-warnings", "--experimental-vm-modules", "--input-type=module", "-e",
    'import { SourceTextModule } from "node:vm"; import { readFileSync } from "node:fs"; ' +
      'process.stdout.write(JSON.stringify(new SourceTextModule(readFileSync(0, "utf8")).dependencySpecifiers));',
  ], { input: source, encoding: "utf8" });
  assert.equal(parser.status, 0, "Unable to parse browser module " + importer + ": " + parser.stderr);
  const staticReferences = JSON.parse(parser.stdout);
  const trivia = /(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*(?:\r?\n|$))*/.source;
  const dynamicStart = new RegExp("\\bimport" + trivia + "\\(", "g");
  const dynamicPattern = new RegExp("\\bimport" + trivia + "\\(" + trivia +
    "([\"'])([^\"']+)\\1" + trivia + "\\)", "g");
  const dynamicCalls = [...source.matchAll(dynamicStart)];
  const dynamicReferences = [...source.matchAll(dynamicPattern)].map((match) => match[2]);
  assert.equal(dynamicReferences.length, dynamicCalls.length, "Nonliteral or unsupported dynamic import in " + importer);
  return [...staticReferences, ...dynamicReferences];
}

function walkModuleUrls(entries, readSource) {
  const visited = new Map();

  function visit(reference, importer) {
    const url = new URL(reference, importer);
    assert.ok(url.origin === siteUrl.origin && url.pathname.startsWith(siteUrl.pathname),
      "Module escapes the site root: " + url.href + " from " + importer);
    if (visited.has(url.href)) return;
    visited.set(url.href, String(importer));
    for (const dependency of moduleReferences(readSource(url), url.href)) {
      assert.match(dependency, /^(?:\.{1,2}\/|\/|https?:\/\/)/, "Unsupported module reference from " + url.href);
      visit(dependency, url);
    }
  }

  for (const entry of entries) visit(entry, new URL("index.html", siteUrl));
  return visited;
}

function missingCacheKeys(modules, cachedUrls) {
  return [...modules].filter(([url]) => !cachedUrls.has(cacheKey(url)));
}

test("every reachable browser module URL is in the service worker precache", () => {
  function attribute(attributes, name) {
    return attributes.match(new RegExp("(?:^|\\s)" + name + "\\s*=\\s*([\"'])(.*?)\\1", "i"))?.[2];
  }

  const moduleScripts = [...html.matchAll(/<script\b([^>]*)>/gi)]
    .map((match) => match[1])
    .filter((attributes) => attribute(attributes, "type")?.toLowerCase() === "module");
  assert.ok(moduleScripts.length, "Expected an HTML module entrypoint");
  const entries = moduleScripts.map((attributes) => {
    const src = attribute(attributes, "src");
    assert.ok(src, "Inline module scripts need an explicit graph entry");
    return src;
  });

  const modules = walkModuleUrls(entries, (url) => {
    const relativePath = decodeURIComponent(url.pathname.slice(siteUrl.pathname.length));
    const file = path.resolve(root, relativePath);
    const relative = path.relative(root, file);
    assert.ok(!relative.startsWith("..") && !path.isAbsolute(relative), "Module path escapes the site root: " + url.href);
    assert.ok(fs.existsSync(file), "Browser module does not exist: " + url.href);
    return fs.readFileSync(file, "utf8");
  });

  const shell = serviceWorker.match(/\bconst\s+APP_SHELL\s*=\s*(\[[\s\S]*?\])\s*;/)?.[1];
  assert.ok(shell, "Service worker must declare its APP_SHELL precache list");
  const references = vm.runInNewContext(shell);
  const workerUrl = new URL("sw.js", siteUrl);
  const cachedUrls = new Set(Array.from(references, (reference) => cacheKey(new URL(reference, workerUrl))));
  const missing = missingCacheKeys(modules, cachedUrls);
  assert.deepEqual(missing, [], "Browser modules missing from the precache (URL and importer):\n" +
    missing.map(([url, importer]) => url + " from " + importer).join("\n"));
});

test("module graph cache checks distinguish queries and resolve nested imports", () => {
  const sources = new Map([
    ["/project/src/entry.js", 'import "./shared.js?version=1"; import "./shared.js?version=2"; export * from "./nested/child.js";'],
    ["/project/src/shared.js", ""],
    ["/project/src/nested/child.js", 'import "../shared.js"; import("../entry.js");'],
  ]);
  const modules = walkModuleUrls(["src/entry.js"], (url) => {
    assert.ok(sources.has(url.pathname), "Unexpected fixture module: " + url.href);
    return sources.get(url.pathname);
  });
  const cached = new Set([
    new URL("src/entry.js", siteUrl).href,
    new URL("src/shared.js?version=1", siteUrl).href,
    new URL("src/nested/child.js", siteUrl).href,
  ]);
  assert.deepEqual(missingCacheKeys(modules, cached), [[
    new URL("src/shared.js?version=2", siteUrl).href,
    new URL("src/entry.js", siteUrl).href,
  ], [
    new URL("src/shared.js", siteUrl).href,
    new URL("src/nested/child.js", siteUrl).href,
  ]]);
});


test("compact imports and re-exports retain their exact precache URLs", () => {
  const sources = new Map([
    ["/project/app.js", [
      'import{createHistory as alternateHistory}from"./src/history.js?version=79";',
      'export{createHistory}from"./src/history.js?version=80";',
      'import"./src/side.js";',
      'import/* gap */"./src/side.js?version=81";',
      'export{createHistory as otherHistory}from/* gap */"./src/history.js?version=82";',
      'import/* gap */("./src/side.js?version=83");',
      'import{"createHistory" as stringHistory/* gap \' */}from"./src/history.js?version=84";',
    ].join("\n")],
    ["/project/src/history.js", ""],
    ["/project/src/side.js", ""],
  ]);
  const modules = walkModuleUrls(["app.js"], (url) => {
    assert.ok(sources.has(url.pathname), "Unexpected fixture module: " + url.href);
    return sources.get(url.pathname);
  });
  const cached = new Set([
    new URL("app.js", siteUrl).href,
    new URL("src/history.js?version=78", siteUrl).href,
    new URL("src/side.js", siteUrl).href,
  ]);
  assert.deepEqual(missingCacheKeys(modules, cached), [
    [new URL("src/history.js?version=79", siteUrl).href, new URL("app.js", siteUrl).href],
    [new URL("src/history.js?version=80", siteUrl).href, new URL("app.js", siteUrl).href],
    [new URL("src/side.js?version=81", siteUrl).href, new URL("app.js", siteUrl).href],
    [new URL("src/history.js?version=82", siteUrl).href, new URL("app.js", siteUrl).href],
    [new URL("src/history.js?version=84", siteUrl).href, new URL("app.js", siteUrl).href],
    [new URL("src/side.js?version=83", siteUrl).href, new URL("app.js", siteUrl).href],
  ]);
});
