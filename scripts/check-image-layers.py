"""Verify deployment layer reuse against an already-built backend smoke image."""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import tempfile
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def inspect(image: str) -> dict:
    return json.loads(subprocess.check_output(["docker", "image", "inspect", image]))[0]


def build(context: Path, tag: str) -> dict:
    subprocess.run(
        ["docker", "buildx", "build", "--load", "--target", "backend", "--tag", tag, str(context)],
        check=True,
    )
    return inspect(tag)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image", help="backend image built from this checkout")
    args = parser.parse_args()
    baseline = inspect(args.image)

    # Use tracked build inputs, with their current contents, without touching the checkout.
    paths = subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT).decode().split("\0")
    with tempfile.TemporaryDirectory(prefix="quirebase-layers-") as directory:
        context = Path(directory)
        for relative in filter(None, paths):
            source = ROOT / relative
            if source.is_file():
                destination = context / relative
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, destination)

        theme = context / "frontend/static/theme.js"
        theme.write_text(theme.read_text() + "\n// UI-only layer verification\n")
        ui_change = build(context, "quirebase:ui-layer-check")
        if ui_change["Id"] != baseline["Id"]:
            raise RuntimeError("UI-only changes rebuilt the backend image")

        application = context / "src/quirebase/__init__.py"
        application.write_text(application.read_text() + "\n# Application layer verification\n")
        code_change = build(context, "quirebase:code-layer-check")
        before = baseline["RootFS"]["Layers"]
        after = code_change["RootFS"]["Layers"]
        if before[:-1] != after[:-1] or before[-1] == after[-1]:
            raise RuntimeError("Python-only changes must replace only the final application layer")

        version = tomllib.loads((context / "pyproject.toml").read_text())["project"]["version"]
        next_version = version.split("+", 1)[0] + "+layercheck"
        for relative in (
            "pyproject.toml",
            "packages/inquiro/pyproject.toml",
            "packages/excerpo/pyproject.toml",
        ):
            manifest = context / relative
            manifest.write_text(manifest.read_text().replace(version, next_version))
        lock = context / "uv.lock"
        blocks = lock.read_text().split("[[package]]")
        for index, block in enumerate(blocks[1:], start=1):
            name = re.search(r'^name = "([^"]+)"', block, re.MULTILINE)
            if name and name[1] in {"quirebase", "inquiro", "excerpo"}:
                blocks[index] = block.replace(version, next_version)
        lock.write_text("[[package]]".join(blocks))
        version_change = build(context, "quirebase:version-layer-check")
        if version_change["RootFS"]["Layers"][:-1] != before[:-1]:
            raise RuntimeError("Workspace version changes replaced third-party dependency layers")
        print(f"UI-only: backend unchanged; Python/version-only: {len(before) - 1} layers reused")


if __name__ == "__main__":
    main()
