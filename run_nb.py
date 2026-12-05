"""Execute a notebook with nbclient and fail on any error cell or an unexpected exit."""
import sys, pathlib, nbformat
from nbclient import NotebookClient

path = pathlib.Path(sys.argv[1])
nb = nbformat.read(path, as_version=4)
client = NotebookClient(nb, timeout=int(sys.argv[2]) if len(sys.argv) > 2 else 3600,
                        kernel_name="python3", resources={"metadata": {"path": "."}})
client.execute()
nbformat.write(nb, path)

errors = [o for c in nb.cells if c.cell_type == "code" for o in c.get("outputs", [])
          if o.get("output_type") == "error"]
print(f"executed {len(nb.cells)} cells, error cells: {len(errors)}")
sys.exit(1 if errors else 0)
