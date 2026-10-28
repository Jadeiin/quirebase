import os
from pathlib import Path

from hatchling.builders.hooks.plugin.interface import BuildHookInterface


class CustomBuildHook(BuildHookInterface):
    """Bundle the UI by default; backend images explicitly build without it."""

    def initialize(self, version: str, build_data: dict) -> None:
        if self.target_name != "wheel" or version == "editable":
            return
        bundle_frontend = os.environ.get("QUIREBASE_BUILD_FRONTEND", "true").lower()
        if bundle_frontend not in {"true", "false"}:
            raise ValueError("QUIREBASE_BUILD_FRONTEND must be true or false")
        if bundle_frontend == "false":
            return

        frontend = Path(self.root) / "frontend" / "build"
        if not (frontend / "index.html").is_file():
            raise RuntimeError(
                "frontend build not found; run `bun run --cwd frontend build` before "
                "building a wheel"
            )
        build_data["force_include"][str(frontend)] = "quirebase_frontend"
