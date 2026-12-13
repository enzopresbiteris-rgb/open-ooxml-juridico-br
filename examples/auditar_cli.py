#!/usr/bin/env python3
"""Exemplo em Python (stdlib) que gera e audita um DOCX sintetico pela CLI Node.js."""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory


def main() -> int:
    repo_root = Path(__file__).resolve().parent.parent
    cli_path = repo_root / "bin" / "cli.mjs"
    node_bin = shutil.which("node")
    if not node_bin:
        print("Node.js 22 ou superior nao encontrado no PATH.", file=sys.stderr)
        return 1

    with TemporaryDirectory(prefix="ooxml-py-example-") as tmp_dir:
        sample_docx = Path(tmp_dir) / "amostra-python.docx"

        gen = subprocess.run(
            [node_bin, str(cli_path), "sample", str(sample_docx)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )
        if gen.returncode != 0:
            print(gen.stderr or gen.stdout, file=sys.stderr)
            return gen.returncode

        chk = subprocess.run(
            [node_bin, str(cli_path), "check", str(sample_docx), "--json"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )
        if chk.returncode != 0:
            print(chk.stderr or chk.stdout, file=sys.stderr)
            return chk.returncode

        report = json.loads(chk.stdout)
        summary = {
            "file": report["file"],
            "approved": report["approved"],
            "profile": report["profile"],
            "conformance": report["conformance"],
            "errors": report["errors"],
            "warnings": report["warnings"],
            "rulesChecked": len(report["rules"]),
        }
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        return 0 if report["approved"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
