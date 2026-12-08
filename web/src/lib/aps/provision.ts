// Community project provisioning: the folder tree from acc/folder_structure.json under Project Files, plus the
// custom attribute definitions on the folders Plat manages (plan models, lots). Creates what is missing and never
// renames or deletes, so it can always run again. Dry run lists what exists and what would be created.
/* eslint-disable @typescript-eslint/no-explicit-any -- APS JSON:API payloads are read loosely on purpose */
import "server-only";
import definitions from "@/data/acc_attribute_definitions.json";
import structure from "@/data/acc_folder_structure.json";
import { type Client, defsPath, enc, listDefs, run } from "./checks";

type Node = { name: string; purpose?: string; role?: string; attributes?: string; children?: Node[] };
export type TreeRow = { path: string; depth: number; state: "exists" | "created" | "missing" | "failed"; role?: string };

const JSONAPI = "application/vnd.api+json";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A folder created a moment ago may not be visible to the Docs API yet: retry briefly on 404, 409, 429 and 5xx. */
export async function retrying<T>(fn: () => Promise<T>, ok: (v: T) => boolean, tries = 5): Promise<T> {
  let v = await fn();
  for (let i = 1; i < tries && !ok(v); i++) {
    await sleep(500 * 2 ** (i - 1));
    v = await fn();
  }
  return v;
}
export const transient = (status: number) => [404, 409, 423, 429].includes(status) || status >= 500;
const defs = definitions as {
  definitions: { name: string; type: string; arrayValues?: string[] }[]; appliesTo: Record<string, string[]>;
};

export async function childFolders(c: Client, project: string, parent: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let next: string | undefined = `/data/v1/projects/${enc(project)}/folders/${enc(parent)}/contents?filter[type]=folders&page[limit]=200`;
  while (next) {
    const j: any = await c.must("GET", next);
    for (const f of j.data ?? []) out.set(String(f.attributes.displayName ?? f.attributes.name).trim(), f.id);
    next = j.links?.next?.href;
  }
  return out;
}

export async function createFolder(c: Client, project: string, parent: string, name: string) {
  return c.api("POST", `/data/v1/projects/${enc(project)}/folders`, {
    jsonapi: { version: "1.0" },
    data: {
      type: "folders",
      attributes: { name, extension: { type: "folders:autodesk.bim360:Folder", version: "1.0" } },
      relationships: { parent: { data: { type: "folders", id: parent } } },
    },
  }, JSONAPI);
}

export function provisionCommunity(token: string, hub: string, project: string, dryRun: boolean) {
  return run(dryRun ? "folders-plan" : "folders-create", token, { hub, project, dryRun }, async (c) => {
    const top = await c.all(`/project/v1/hubs/${enc(hub)}/projects/${enc(project)}/topFolders`);
    const root = top.find((f) => f.attributes.displayName === structure.root);
    if (!root) throw new Error(`No "${structure.root}" folder in this project.`);
    const rows: TreeRow[] = [];
    const managed: { name: string; id: string; scope: string }[] = [];

    const walk = async (parent: string | null, nodes: Node[], prefix: string, depth: number) => {
      const existing = parent ? await childFolders(c, project, parent) : new Map<string, string>();
      for (const n of nodes) {
        const path = prefix ? `${prefix} / ${n.name}` : n.name;
        let id = existing.get(n.name) ?? null;
        let state: TreeRow["state"] = id ? "exists" : "missing";
        if (!id && !dryRun && parent) {
          let r = await createFolder(c, project, parent, n.name);
          if (r.status === 409) { // created meanwhile (or a name clash): read it back
            id = (await childFolders(c, project, parent)).get(n.name) ?? null;
            r = { ...r, ok: Boolean(id) };
          } else if (r.ok) {
            id = r.json?.data?.id ?? null;
          }
          state = r.ok && id ? "created" : "failed";
        }
        rows.push({ path, depth, state, role: n.role });
        if (id && n.attributes) managed.push({ name: n.name, id, scope: n.attributes });
        if (n.children?.length) await walk(id, n.children, path, depth + 1);
      }
    };
    await walk(root.id, structure.folders as Node[], "", 0);

    const attributes: Record<string, unknown>[] = [];
    for (const m of managed) {
      const wanted = defs.definitions.filter((d) => defs.appliesTo[d.name]?.includes(m.scope));
      const listed = await retrying(() => listDefs(c, project, m.id).then((l) => ({ l, ok: true }), () => ({ l: [] as any[], ok: false })),
        (v) => v.ok);
      if (!listed.ok) throw new Error(`Couldn't read the custom attributes of ${m.name}.`);
      const have = new Set(listed.l.map((d) => d.name));
      const todo = wanted.filter((d) => !have.has(d.name));
      const failed: { name: string; status: number }[] = [];
      if (!dryRun) {
        for (const d of todo) {
          const r = await retrying(() => c.api("POST", defsPath(project, m.id), d), (x) => x.ok || !transient(x.status));
          if (!r.ok) failed.push({ name: d.name, status: r.status });
        }
      }
      attributes.push({ folder: m.name, scope: m.scope, wanted: wanted.length, alreadyThere: wanted.length - todo.length,
        [dryRun ? "toCreate" : "created"]: todo.length - failed.length, failed });
    }
    const count = (s: TreeRow["state"]) => rows.filter((r) => r.state === s).length;
    return {
      dryRun, folders: rows.length, exists: count("exists"), created: count("created"), missing: count("missing"),
      failed: count("failed"), attributes, tree: rows,
      notInStructure: [...(await childFolders(c, project, root.id)).keys()]
        .filter((n) => !(structure.folders as Node[]).some((f) => f.name === n)),
    };
  });
}
