// Drawings in Forma as real DWGs, through cloud AutoCAD (automation.ts):
// - toDwg: a DXF file in Forma gets a new version that is the same drawing saved as DWG, renamed .dwg (same item, so
//   its history, links and custom attributes carry on);
// - drawingText: any version of a drawing as DXF text for the drawing reader (a DXF is downloaded as is, a DWG goes
//   through AutoCAD's DXFOUT and a short stop in Plat's storage bucket).
import "server-only";
import { convert, reportTail } from "./automation";
import { type Client, enc } from "./checks";
import { serviceDb, storeFile } from "./db";
import { downloadVersion } from "./files";

const JSONAPI = "application/vnd.api+json";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const object = (urn: string) => { const [bucket, key] = urn.split("os.object:")[1].split(/\/(.+)/); return { bucket, key }; };

export const isDwg = (name: string) => /\.dwg$/i.test(name);
export const asDwg = (name: string) => name.replace(/\.dxf$/i, ".dwg");

/** A signed download URL for one file version (good for 60 minutes), with its name and storage size. */
export async function versionDownload(c: Client, project: string, version: string) {
  const v = await c.must("GET", `/data/v1/projects/${enc(project)}/versions/${enc(version)}`);
  const urn: string | undefined = v.data?.relationships?.storage?.data?.id;
  if (!urn) throw new Error("This version has no stored file.");
  const { bucket, key } = object(urn);
  const signed = await c.must("GET", `/oss/v2/buckets/${bucket}/objects/${enc(key)}/signeds3download?minutesExpiration=60`);
  const a = v.data.attributes;
  return { url: signed.url as string, name: String(a.name), size: Number(a.storageSize ?? 0), number: Number(a.versionNumber ?? 0),
    by: (a.lastModifiedUserName ?? a.createUserName ?? null) as string | null, at: (a.lastModifiedTime ?? a.createTime ?? null) as string | null };
}

/** Same drawing, new version, as DWG (after `edit`, script lines AutoCAD runs first). Returns the new version. */
export async function toDwg(c: Client, project: string, file: { folder_urn: string; item_urn: string; version_urn: string; file_name: string },
  edit = "") {
  const name = asDwg(file.file_name);
  const src = await versionDownload(c, project, file.version_urn);
  const storage = await c.must("POST", `/data/v1/projects/${enc(project)}/storage`, {
    jsonapi: { version: "1.0" },
    data: { type: "objects", attributes: { name }, relationships: { target: { data: { type: "folders", id: file.folder_urn } } } },
  }, JSONAPI);
  const urn: string = storage.data.id;
  const { bucket, key } = object(urn);
  const up = await c.must("GET", `/oss/v2/buckets/${bucket}/objects/${enc(key)}/signeds3upload?minutesExpiration=60`);
  const w = await convert(src.url, isDwg(src.name) ? "dwg" : "dxf", "dwg", up.urls[0], 150_000, edit);
  if (w.status !== "success") throw new Error(`AutoCAD couldn't save ${file.file_name} as DWG (${w.status}). ${await reportTail(w.report, 700)}`);
  await c.must("POST", `/oss/v2/buckets/${bucket}/objects/${enc(key)}/signeds3upload`, { uploadKey: up.uploadKey });
  for (let i = 0; ; i++) {
    const r = await c.api("POST", `/data/v1/projects/${enc(project)}/versions`, {
      jsonapi: { version: "1.0" },
      data: { type: "versions", attributes: { name, extension: { type: "versions:autodesk.bim360:File", version: "1.0" } },
        relationships: { item: { data: { type: "items", id: file.item_urn } }, storage: { data: { type: "objects", id: urn } } } },
    }, JSONAPI);
    if (r.ok) return { version: r.json.data.id as string, number: Number(r.json.data.attributes?.versionNumber ?? 0), name, seconds: w.seconds };
    if (r.status !== 429 || i >= 3) throw new Error(`New version of ${file.file_name} refused (${r.status}): ${JSON.stringify(r.json).slice(0, 200)}`);
    await sleep(10_000 * (i + 1));
  }
}

/** A drawing version as DXF text: a DXF as stored, a DWG saved out by cloud AutoCAD. */
export type DrawingText = { text: string; name: string; via: "file" | "automation"; seconds: number; size: number;
  number: number; by: string | null; at: string | null };

export async function drawingText(c: Client, project: string, version: string): Promise<DrawingText> {
  const t0 = Date.now();
  const src = await versionDownload(c, project, version);
  const meta = { name: src.name, size: src.size, number: src.number, by: src.by, at: src.at };
  if (!isDwg(src.name)) {
    const bytes = await downloadVersion(c, project, version);
    return { text: bytes.toString("utf8"), via: "file", seconds: Math.round((Date.now() - t0) / 1000), ...meta };
  }
  const text = await dxfFromUrl(src.url, src.name);
  return { text, via: "automation", seconds: Math.round((Date.now() - t0) / 1000), ...meta };
}

/** A DWG at `url` as DXF text: cloud AutoCAD's DXFOUT, with a short stop in Plat's storage bucket. */
async function dxfFromUrl(url: string, name: string): Promise<string> {
  const d = serviceDb();
  const path = `forma-reads/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.dxf`;
  const sign = await fetch(`${d.url}/storage/v1/object/upload/sign/renderings/${path}`, { method: "POST", headers: d.headers, body: "{}", cache: "no-store" });
  const signed = await sign.json().catch(() => ({}));
  if (!sign.ok || !signed.url) throw new Error(`Couldn't make an upload URL for the DXF (${sign.status}).`);
  const w = await convert(url, "dwg", "dxf", `${d.url}/storage/v1${signed.url}`);
  if (w.status !== "success") throw new Error(`AutoCAD couldn't read ${name} (${w.status}). ${await reportTail(w.report, 300)}`);
  const res = await fetch(`${d.url}/storage/v1/object/renderings/${path}`, { headers: d.auth, cache: "no-store" });
  if (!res.ok) throw new Error(`The DXF from AutoCAD wasn't stored (${res.status}).`);
  const text = await res.text();
  await fetch(`${d.url}/storage/v1/object/renderings/${path}`, { method: "DELETE", headers: d.auth, cache: "no-store" }).catch(() => null);
  return text;
}

/** A DWG someone picked (add a plan) as DXF text; the DWG waits in the storage bucket while AutoCAD reads it. */
export async function dxfFromDwg(bytes: Buffer, name: string): Promise<string> {
  const path = `forma-reads/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.dwg`;
  const url = await storeFile(path, bytes, "application/acad");
  try {
    return await dxfFromUrl(url, name);
  } finally {
    const d = serviceDb();
    await fetch(`${d.url}/storage/v1/object/renderings/${path}`, { method: "DELETE", headers: d.auth, cache: "no-store" }).catch(() => null);
  }
}
