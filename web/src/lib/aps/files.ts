// Shared Forma (ACC Docs) file helpers: list a folder with its items' tip versions and Forma links, upload bytes as a
// new item or a new version (retrying Data Management's 429 throttle), download a version, and read or write custom
// attributes. Used by the plan library publisher and community onboarding.
/* eslint-disable @typescript-eslint/no-explicit-any -- APS JSON:API payloads are read loosely on purpose */
import "server-only";
import { bare, type Client, enc } from "./checks";

export type Item = { item: string; version: string; versionNumber: number; size: number | null; web: string | null };
export type Listing = { folders: Map<string, { id: string; web: string | null }>; items: Map<string, Item> };

const JSONAPI = "application/vnd.api+json";
const ext = (type: string) => ({ type, version: "1.0" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The Forma (Docs) page of a folder or file, when the API gave no links.webView. */
export const webUrl = (project: string, folder: string, item?: string) =>
  `https://acc.autodesk.com/docs/files/projects/${bare(project)}?folderUrn=${enc(folder)}` +
  `${item ? `&entityId=${enc(item)}` : ""}&viewModel=detail&moduleId=folders`;

/** Child folders and items of a folder, with each item's tip version (number, size) and Forma web links. */
export async function listFolder(c: Client, project: string, folder: string): Promise<Listing> {
  const folders = new Map<string, { id: string; web: string | null }>();
  const items = new Map<string, Item>();
  let next: string | undefined = `/data/v1/projects/${enc(project)}/folders/${enc(folder)}/contents?page[limit]=200`;
  while (next) {
    const j: any = await c.must("GET", next);
    const versions = new Map<string, any>((j.included ?? []).filter((x: any) => x.type === "versions").map((v: any) => [v.id, v]));
    for (const d of j.data ?? []) {
      const name = String(d.attributes.displayName ?? d.attributes.name).trim();
      const web = d.links?.webView?.href ?? null;
      if (d.type === "folders") folders.set(name, { id: d.id, web: web ?? webUrl(project, d.id) });
      else if (d.type === "items") {
        const tip = d.relationships?.tip?.data?.id;
        const v = versions.get(tip);
        items.set(name, { item: d.id, version: tip, versionNumber: Number(v?.attributes?.versionNumber ?? 1),
          size: v?.attributes?.storageSize ?? null, web: web ?? webUrl(project, folder, d.id) });
      }
    }
    next = j.links?.next?.href;
  }
  return { folders, items };
}

/**
 * Data Management answered 429 "Quota limit exceeded" after about 130 new items in under three minutes: wait and retry
 * (10, 20, 30 s) while the deadline allows, else throw so the caller leaves the file for the next run.
 */
export async function patient(c: Client, method: string, path: string, payload: unknown, deadline: number, contentType?: string) {
  for (let i = 1; ; i++) {
    const r = await c.api(method, path, payload, contentType);
    if (r.ok) return r.json;
    const wait = 10_000 * i;
    if (r.status !== 429 || i > 3 || Date.now() + wait > deadline) {
      throw new Error(`${method} ${path.slice(0, 80)} returned ${r.status}: ${JSON.stringify(r.json).slice(0, 200)}`);
    }
    await sleep(wait);
  }
}

/** Uploads bytes into a folder as a new item, or as a new version of `item`. Returns the new version's URN. */
export async function uploadBytes(c: Client, project: string, folder: string, name: string, bytes: Buffer,
  opts: { item?: string; deadline: number }): Promise<string> {
  const storage = await patient(c, "POST", `/data/v1/projects/${enc(project)}/storage`, {
    jsonapi: { version: "1.0" },
    data: { type: "objects", attributes: { name }, relationships: { target: { data: { type: "folders", id: folder } } } },
  }, opts.deadline, JSONAPI);
  const urn: string = storage.data.id;
  const [bucket, key] = urn.split("os.object:")[1].split(/\/(.+)/);
  const signed = await c.must("GET", `/oss/v2/buckets/${bucket}/objects/${enc(key)}/signeds3upload?minutesExpiration=30`);
  const put = await fetch(signed.urls[0], { method: "PUT", body: new Uint8Array(bytes) });
  c.calls.push({ method: "PUT", path: "(signed S3 url)", status: put.status, ms: 0 });
  if (!put.ok) throw new Error(`S3 upload failed (${put.status}).`);
  await c.must("POST", `/oss/v2/buckets/${bucket}/objects/${enc(key)}/signeds3upload`, { uploadKey: signed.uploadKey });
  if (opts.item) {
    const v = await patient(c, "POST", `/data/v1/projects/${enc(project)}/versions`, {
      jsonapi: { version: "1.0" },
      data: { type: "versions", attributes: { name, extension: ext("versions:autodesk.bim360:File") },
        relationships: { item: { data: { type: "items", id: opts.item } }, storage: { data: { type: "objects", id: urn } } } },
    }, opts.deadline, JSONAPI);
    return v.data.id as string;
  }
  const r = await patient(c, "POST", `/data/v1/projects/${enc(project)}/items`, {
    jsonapi: { version: "1.0" },
    data: { type: "items", attributes: { displayName: name, extension: ext("items:autodesk.bim360:File") },
      relationships: { tip: { data: { type: "versions", id: "1" } }, parent: { data: { type: "folders", id: folder } } } },
    included: [{ type: "versions", id: "1", attributes: { name, extension: ext("versions:autodesk.bim360:File") },
      relationships: { storage: { data: { type: "objects", id: urn } } } }],
  }, opts.deadline, JSONAPI);
  return r.included[0].id as string;
}

/** The bytes of one file version (signed S3 download). Copies between projects go through here: the copy endpoint
 * works only within one project. */
export async function downloadVersion(c: Client, project: string, version: string): Promise<Buffer> {
  const v = await c.must("GET", `/data/v1/projects/${enc(project)}/versions/${enc(version)}`);
  const urn: string | undefined = v.data?.relationships?.storage?.data?.id;
  if (!urn) throw new Error("This version has no stored file.");
  const [bucket, key] = urn.split("os.object:")[1].split(/\/(.+)/);
  const signed = await c.must("GET", `/oss/v2/buckets/${bucket}/objects/${enc(key)}/signeds3download?minutesExpiration=30`);
  const res = await fetch(signed.url, { cache: "no-store" });
  c.calls.push({ method: "GET", path: "(signed S3 url)", status: res.status, ms: 0 });
  if (!res.ok) throw new Error(`S3 download failed (${res.status}).`);
  return Buffer.from(await res.arrayBuffer());
}

/** Writes custom attribute values on a version. Fresh versions lag a moment, so it retries a few times. */
export async function writeAttributes(c: Client, project: string, version: string, values: { id: number; value: string }[]) {
  const path = `/bim360/docs/v1/projects/${bare(project)}/versions/${enc(version)}/custom-attributes:batch-update`;
  for (let i = 0; ; i++) {
    const r = await c.api("POST", path, values);
    if (r.ok) return;
    if (i >= 5 || ![404, 409, 429, 500, 502, 503].includes(r.status)) {
      throw new Error(`attributes: ${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
    }
    await sleep(600 * 2 ** i);
  }
}

/** Custom attribute values by version URN (name -> value). */
export async function readAttributes(c: Client, project: string, versions: string[]) {
  const got = new Map<string, Record<string, string>>();
  for (let i = 0; i < versions.length; i += 50) {
    const j = await c.must("POST", `/bim360/docs/v1/projects/${bare(project)}/versions:batch-get`, { urns: versions.slice(i, i + 50) });
    for (const v of j.results ?? []) got.set(v.urn, Object.fromEntries((v.customAttributes ?? []).map((a: any) => [a.name, String(a.value ?? "")])));
  }
  return got;
}
