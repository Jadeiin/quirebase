"""Generate bibliography detection discriminators from the locked official schemas."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from commonmeta.schema_utils import schema_file_path
from commonmeta_schema import schema_path

OUTPUT = Path(__file__).resolve().parents[1] / "frontend/src/lib/bibliography/schema-types.json"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify committed discriminators")
    args = parser.parse_args()
    commonmeta = json.loads(schema_path("1.0").read_text(encoding="utf-8"))
    csl = json.loads(Path(schema_file_path("csl")).read_text(encoding="utf-8"))
    generated = (
        json.dumps(
            {
                "commonmeta": commonmeta["$defs"]["type"]["enum"],
                "csl": csl["items"]["properties"]["type"]["enum"],
            },
            ensure_ascii=False,
            indent="\t",
        )
        + "\n"
    )
    if args.check:
        if OUTPUT.read_text(encoding="utf-8") != generated:
            raise SystemExit("Run uv run python scripts/generate-bibliography-types.py")
    else:
        OUTPUT.write_text(generated, encoding="utf-8")


if __name__ == "__main__":
    main()
