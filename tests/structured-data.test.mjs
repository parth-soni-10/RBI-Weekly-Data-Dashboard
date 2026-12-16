// tests/structured-data.test.mjs - every JSON-LD block parses and says what it
// claims.
//
// Item 111 removed the five `Dataset` nodes (and the `DataCatalog` that pointed
// at them) from `/`: Google Search stopped using `Dataset` markup on 5 November
// 2025, the site asserts no redistribution licence, and two of the five `url`
// values answered 404. What is left still has to be true, so this walks every
// page, parses every block, and checks the fields each type promises:
//
//   - every HTML page carries at least one block, and every block parses;
//   - a node that defines a type carries that type's required fields (a bare
//     {@type, @id} is a reference to another node, not a definition);
//   - no `Dataset` or `DataCatalog` comes back, and no `license` is claimed;
//   - the dead data addresses the removed nodes pointed at are gone.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(ROOT, "public");

/** Every page the site ships: public/*.html and the dated week pages. */
function pages() {
  // 404.html is the error page: it carries no structured data on purpose.
  const list = fs
    .readdirSync(PUBLIC)
    .filter((name) => name.endsWith(".html") && name !== "404.html")
    .map((name) => path.join(PUBLIC, name));
  const dated = path.join(PUBLIC, "forex-reserves");
  if (fs.existsSync(dated)) {
    for (const name of fs.readdirSync(dated).filter((n) => n.endsWith(".html"))) {
      list.push(path.join(dated, name));
    }
  }
  return list.map((file) => ({ file, relative: path.relative(ROOT, file), html: fs.readFileSync(file, "utf8") }));
}

const PAGES = pages();

/** The parsed body of every `application/ld+json` script on a page. */
function blocks(html) {
  return [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
}

/** Top-level nodes of a block: a `@graph` or a single node. */
function nodesOf(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed["@graph"])) return parsed["@graph"];
  return [parsed];
}

/** Every node in the block, nested ones included. */
function walkNodes(value, out = []) {
  if (Array.isArray(value)) {
    for (const item of value) walkNodes(item, out);
    return out;
  }
  if (value && typeof value === "object") {
    if (typeof value["@type"] === "string" || Array.isArray(value["@type"])) out.push(value);
    for (const child of Object.values(value)) walkNodes(child, out);
  }
  return out;
}

/** A node that only points at another (`{@type, @id}`) promises no fields. */
function isReference(node) {
  return Object.keys(node).every((key) => key === "@type" || key === "@id");
}

function typeOf(node) {
  return Array.isArray(node["@type"]) ? node["@type"][0] : node["@type"];
}

/** What each type must carry, and how to test each field. */
const REQUIRED = {
  Organization: { name: "string", url: "string" },
  WebSite: { name: "string", url: "string", inLanguage: "string" },
  WebApplication: { name: "string", url: "string", applicationCategory: "string", isAccessibleForFree: "boolean" },
  CollectionPage: { name: "string", url: "string", inLanguage: "string" },
  FAQPage: { name: "string", mainEntity: "array" },
  Question: { name: "string", acceptedAnswer: "object" },
  Answer: { text: "string" },
  Article: { headline: "string", datePublished: "string", author: "object", publisher: "object" },
  // The dated pages describe one item of the weekly series, so the node is
  // typed as both; it carries the same fields either way.
  DataFeedItem: { headline: "string", datePublished: "string" },
  BreadcrumbList: { itemListElement: "array" },
  ListItem: { position: "number", name: "string", item: "string" },
  Person: { name: "string" },
  ImageObject: { url: "string", width: "number", height: "number" },
  ContactPoint: { contactType: "string", email: "string" },
  PostalAddress: { addressCountry: "string" },
  Thing: { name: "string" },
};

const TYPES = (node) => (Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]]);

test("every page ships a structured data block that parses", () => {
  assert.ok(PAGES.length > 50, "the scan found the site's pages");
  for (const page of PAGES) {
    const raw = blocks(page.html);
    assert.ok(raw.length >= 1, `${page.relative} has no JSON-LD block`);
    for (const body of raw) {
      assert.doesNotThrow(() => JSON.parse(body), `${page.relative} has a block that is not JSON`);
    }
  }
});

test("each type carries the fields it claims", () => {
  const problems = [];
  for (const page of PAGES) {
    for (const body of blocks(page.html)) {
      const parsed = JSON.parse(body);
      for (const node of walkNodes(nodesOf(parsed))) {
        if (isReference(node)) continue;
        for (const type of TYPES(node)) {
          const required = REQUIRED[type];
          if (!required) {
            problems.push(`${page.relative}: ${type} has no rule here - add one deliberately`);
            continue;
          }
          for (const [key, kind] of Object.entries(required)) {
            const value = node[key];
            const actual = Array.isArray(value) ? "array" : typeof value;
            if (actual !== kind) problems.push(`${page.relative}: ${type}.${key} is ${actual}, expected ${kind}`);
          }
        }
      }
    }
  }
  assert.deepEqual(problems, [], problems.join("\n"));
});

test("the FAQ markup answers every question it asks", () => {
  const about = PAGES.find((page) => page.relative.endsWith("about.html")).html;
  const faq = JSON.parse(blocks(about)[0])["@graph"].find((node) => node["@type"] === "FAQPage");
  assert.ok(faq, "about.html still carries its FAQPage");
  assert.ok(Array.isArray(faq.mainEntity) && faq.mainEntity.length >= 3, "three questions");
  for (const question of faq.mainEntity) {
    assert.equal(question["@type"], "Question");
    assert.ok(question.name.length > 12, "the question is a real question");
    assert.equal(question.acceptedAnswer["@type"], "Answer");
    assert.ok(question.acceptedAnswer.text.length > 40, "the answer is a real answer");
  }
});

test("the FAQ markup is visible on the about page", () => {
  const about = PAGES.find((page) => page.relative.endsWith("about.html")).html;
  const faq = JSON.parse(blocks(about)[0])["@graph"].find((node) => node["@type"] === "FAQPage");
  const visible = about
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  assert.ok(about.includes('<h2 id="faq">Frequently asked questions</h2>'), "the FAQ has a visible heading");
  for (const question of faq.mainEntity) {
    assert.ok(visible.includes(question.name), `the question is visible: ${question.name}`);
    assert.ok(visible.includes(question.acceptedAnswer.text), `the answer is visible: ${question.name}`);
  }
});

test("about, contact and privacy define the Organization node they reference", () => {
  const home = PAGES.find((page) => page.relative.endsWith("index.html"));
  const homeOrg = JSON.parse(blocks(home.html)[0])["@graph"].find((node) => node["@type"] === "Organization");
  assert.ok(homeOrg, "the home page defines the Organization");

  for (const name of ["about.html", "contact.html", "privacy.html"]) {
    const page = PAGES.find((entry) => entry.relative.endsWith(name));
    const graph = JSON.parse(blocks(page.html)[0])["@graph"];
    const org = graph.find((node) => node["@type"] === "Organization");
    assert.ok(org, `${name} defines its Organization node`);
    assert.deepEqual(org, homeOrg, `${name} uses the same Organization node as the home page`);

    const defined = new Set(graph.map((node) => node["@id"]).filter(Boolean));
    const references = [];
    const collect = (value) => {
      if (Array.isArray(value)) return value.forEach(collect);
      if (!value || typeof value !== "object") return;
      if (typeof value["@id"] === "string" && Object.keys(value).every((key) => key === "@id" || key === "@type")) {
        references.push(value["@id"]);
      }
      for (const child of Object.values(value)) collect(child);
    };
    collect(graph);
    for (const ref of references) assert.ok(defined.has(ref), `${name} references undefined ${ref}`);
  }
});

test("the article markup carries the week it describes", () => {
  const dated = PAGES.filter((page) => page.relative.includes("forex-reserves"));
  assert.ok(dated.length >= 50, "the dated pages are scanned");
  for (const page of dated) {
    const graph = nodesOf(JSON.parse(blocks(page.html)[0]));
    const article = graph.find((node) => TYPES(node).includes("Article"));
    const year = page.relative.match(/(\d{4})-\d{2}-\d{2}\.html$/)[1];
    assert.ok(article.headline.includes(year), `${page.relative}: the headline names its week`);
    assert.match(article.datePublished, /^\d{4}-\d{2}-\d{2}/, `${page.relative}: a publish date`);
    assert.ok(article.author && article.publisher, `${page.relative}: an author and a publisher`);
  }
});

test("no Dataset, no DataCatalog and no licence claim comes back", () => {
  for (const page of PAGES) {
    for (const body of blocks(page.html)) {
      const parsed = JSON.parse(body);
      for (const node of walkNodes(nodesOf(parsed))) {
        for (const type of TYPES(node)) {
          assert.ok(type !== "Dataset", `${page.relative}: Dataset markup is back, and Google Search does not read it`);
          assert.ok(type !== "DataCatalog", `${page.relative}: DataCatalog markup is back, and it has nothing to list`);
        }
      }
      assert.ok(!/"license"\s*:/.test(body), `${page.relative}: the page claims a licence it does not assert`);
      assert.ok(!/"encodingFormat"\s*:/.test(body) || /"distribution"\s*:/.test(body), `${page.relative}: half a distribution entry`);
    }
  }
});

test("the removed data addresses are gone", () => {
  const dead = ["/data/sentiment-history.json", "/data/fii-dii-history.json"];
  for (const page of PAGES) {
    for (const address of dead) {
      assert.ok(!page.html.includes(address), `${page.relative} still points at ${address}, which answered 404`);
    }
  }
});
