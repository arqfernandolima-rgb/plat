# Plat

A plan library for production homebuilders: template plans in Autodesk Forma / ACC Docs, a web app for
metadata and search, and AutoCAD tools that carry every plan from template to community to lot.

Start with `CLAUDE.md` (project brief) and `spikes/SPIKES.md` (Phase 0).

## Quick start
1. `cp .env.example .env` and fill in the APS app and hub values.
2. Database (optional for Phase 0): in the Supabase SQL editor run `db/001_schema.sql`,
   `db/002_vector_search.sql`, `db/003_attribute_map.sql`, then a customer seed such as
   `customers/lennar/seed.sql`. `db/examples.sql` runs a self-test that rolls back.
3. Phase 0: ask Claude Code to "implement and run spike S1 from spikes/SPIKES.md", then S2 to S8 in order,
   recording outcomes in `spikes/SPIKE_RESULTS.md`.
4. Web app: `cd web && npm install && npm run dev`.

## Customer datasets
- `customers/lennar/` Lennar demo data (public names and exteriors, generated geometry).
  Regenerate the fixture: `pip install ezdxf shapely && python customers/lennar/prototype/beckman.py`
  Regenerate the seed: `python customers/lennar/make_seed.py`
