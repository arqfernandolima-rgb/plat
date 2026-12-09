# Plat to Revit (test)

Builds a Revit model of a plan from Plat's building data. Two ways to drive it:

- **Dynamo** (nothing to install): `Plat - Build Revit model.dyn` runs `plat_build.py` (embedded in the graph) on the
  JSON from `customers/<builder>/export_revit.py`. Revit 2025-2027, new project from the architectural template,
  Manage > Dynamo > open the graph > Run. Re-running replaces what the last run made (Comments = "Plat <code>").
- **A Revit MCP with code execution** (community `mcp-server-for-revit`, `send_code_to_revit`): the same steps as C#,
  run one at a time. Autodesk's Revit Public MCP (Read / Write / Experimental) cannot create geometry or run code; it
  reads the model, exports views and (Experimental) makes views, sheets and schedules.

Data: `python3 customers/lennar/export_revit.py 2186 P --stretch 56,2 --version 3` (Bayberry as saved in Forma,
version 3: rear stretched 2 ft). `python3 revit/make_dyn.py <json path>` rewrites the graph after `plat_build.py` changes.
