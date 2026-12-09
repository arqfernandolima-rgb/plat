"""Writes 'Plat - Build Revit model.dyn': a String node with the data file path feeding one Python node that runs
plat_build.py, and a Watch node for the report. Usage: python3 make_dyn.py [data path]"""
import json
import pathlib
import sys
import uuid

HERE = pathlib.Path(__file__).resolve().parent
data_path = sys.argv[1] if len(sys.argv) > 1 else r"D:\Apps\plat\revit\2186_Bayberry_P_revit.json"
code = (HERE / "plat_build.py").read_text()
nid = lambda: uuid.uuid4().hex
s_id, s_out = nid(), nid()
p_id, p_in, p_out = nid(), nid(), nid()
w_id, w_in, w_out = nid(), nid(), nid()
port = lambda i, name, desc: {"Id": i, "Name": name, "Description": desc, "UsingDefaultValue": False, "Level": 2,
                              "UseLevels": False, "KeepListStructure": False}
dyn = {
    "Uuid": nid(), "IsCustomNode": False,
    "Description": "Plat: builds a Revit model from a plan's building data (JSON from Plat). Set the path, then Run.",
    "Name": "Plat - Build Revit model", "ElementResolver": {"ResolutionMap": {}}, "Inputs": [], "Outputs": [],
    "Nodes": [
        {"ConcreteType": "CoreNodeModels.Input.StringInput, CoreNodeModels", "NodeType": "StringInputNode",
         "InputValue": data_path, "Id": s_id, "Inputs": [], "Outputs": [port(s_out, "", "String")],
         "Replication": "Disabled", "Description": "Creates a string."},
        {"ConcreteType": "PythonNodeModels.PythonNode, PythonNodeModels", "Code": code, "Engine": "PythonNet3",
         "EngineName": "PythonNet3", "VariableInputPorts": True, "Id": p_id, "NodeType": "PythonScriptNode",
         "Inputs": [port(p_in, "IN[0]", "Input #0")], "Outputs": [port(p_out, "OUT", "Result of the python script")],
         "Replication": "Disabled", "Description": "Runs an embedded Python script."},
        {"ConcreteType": "CoreNodeModels.Watch, CoreNodeModels", "WatchWidth": 520.0, "WatchHeight": 420.0,
         "Id": w_id, "NodeType": "ExtensionNode", "Inputs": [port(w_in, "", "Node to show output from")],
         "Outputs": [port(w_out, "", "Node output")], "Replication": "Disabled",
         "Description": "Visualizes a node's output"},
    ],
    "Connectors": [{"Start": s_out, "End": p_in, "Id": nid(), "IsHidden": "False"},
                   {"Start": p_out, "End": w_in, "Id": nid(), "IsHidden": "False"}],
    "Dependencies": [], "NodeLibraryDependencies": [], "Bindings": [],
    "View": {
        "Dynamo": {"ScaleFactor": 1.0, "HasRunWithoutCrash": True, "IsVisibleInDynamoLibrary": True, "Version": "3.0.0.0",
                   "RunType": "Manual", "RunPeriod": "1000"},
        "Camera": {"Name": "_Background Preview", "EyeX": -17.0, "EyeY": 24.0, "EyeZ": 50.0, "LookX": 12.0, "LookY": -13.0,
                   "LookZ": -58.0, "UpX": 0.0, "UpY": 1.0, "UpZ": 0.0},
        "ConnectorPins": [],
        "NodeViews": [
            {"Id": s_id, "Name": "Plat building data (JSON)", "IsSetAsInput": True, "IsSetAsOutput": False, "Excluded": False,
             "ShowGeometry": True, "X": 0.0, "Y": 0.0},
            {"Id": p_id, "Name": "Plat: build the model", "IsSetAsInput": False, "IsSetAsOutput": False, "Excluded": False,
             "ShowGeometry": True, "X": 520.0, "Y": 0.0},
            {"Id": w_id, "Name": "Report", "IsSetAsInput": False, "IsSetAsOutput": True, "Excluded": False,
             "ShowGeometry": True, "X": 820.0, "Y": 0.0},
        ],
        "Annotations": [], "X": 40.0, "Y": 120.0, "Zoom": 0.9,
    },
}
out = HERE / "Plat - Build Revit model.dyn"
out.write_text(json.dumps(dyn, indent=2))
print(out.name, out.stat().st_size, "bytes")
