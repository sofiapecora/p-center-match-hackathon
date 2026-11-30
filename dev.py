"""Development shortcut: uv run dev.py

Starts the Streamlit app and reruns it automatically when you save a file.
Extra arguments are passed on to `streamlit run`, for example: uv run dev.py --server.port 9000
"""

import sys
from pathlib import Path

from streamlit.web import cli

app = Path(__file__).with_name("streamlit_app.py")
sys.argv = ["streamlit", "run", str(app), "--server.runOnSave=true", *sys.argv[1:]]
sys.exit(cli.main())
