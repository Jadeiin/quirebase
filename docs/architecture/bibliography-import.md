# Bibliography import

The Web UI adapter converts local bibliography files with Citation.js before sending them to
Library. File parsing runs in a browser Worker; a command-line adapter shares its implementation.
Provider Lookup and PDF import retain their existing server workflows. The same adapter package
also owns local output serialization; Library supplies authorized neutral export envelopes and
Inquiro retains CSL rendering. See the separate [export contract](bibliography-export.md).

## Local formats and command-line conversion

Supported input formats are BibTeX/BibLaTeX, Bib.TXT, RIS, CSL-JSON, Commonmeta, BibJSON,
CFF, EndNote Tagged (`.enw`), Hayagriva, Refer/BibIX, RefWorks, YAML representations and
Zenodo Deposit JSON. Auto-detection examines content and uses filenames as hints; an explicit
format selector resolves ambiguous input. Hayagriva's keyed YAML records require selecting
Hayagriva explicitly. The adapter loads only the required local input plugins.

BibTeX `@string` and `@preamble` declarations are validated before they can affect later records.
An invalid declaration receives a `parse-error` diagnostic with `row: null` and does not consume
a bibliographic record number or become shared parser state. Recovery from unclosed declarations
retains valid sibling records; validated shared macros and cross-record references remain available.

Normalization and export readback share the BibTeX-family reader. It preserves URI spelling,
including percent escapes such as `%2F` and Unicode URLs, and keeps literal `<`, `>` and `&`
in native `title`/`literal` fields distinct from CSL markup. Contributor name fields are
unchanged by this protection. Native plugin conversion still owns macro expansion and
cross-reference inheritance.

For RIS, EndNote Tagged, Refer and RefWorks, ordinary title, abstract and note text is escaped
at the CSL rich-text boundary so literal tags and entity spellings remain visible text.
RefWorks' native formatting tokens still produce CSL formatting through the plugin.
Contributor names, keys and identifiers retain their literal values.

EndNote XML is different from EndNote Tagged and is not accepted. Citation.js's QuickStatements
and Wikipedia-template plugins provide output only. DOI/ISBN/PubMed and other remote identifier
plugins are not file parsers; existing Identifier Lookup retains its server-side Provider rules.
Formatted reference text and complete reference-manager library migration are outside this input
contract. A successful conversion can omit format-specific fields; review its diagnostics and
metadata before confirmation. Regression fixtures cover supported syntax and the investigation's
failure cases, rather than claiming full fidelity for every reference manager's export dialect.

From `frontend/`, convert a file or stdin into the request envelope:

```sh
bun run bibliography:normalize --format bibtex references.bib > normalized.json
bun run bibliography:normalize --format ris < references.ris > normalized.json
# The same source also runs on Node 22 with type stripping:
node --experimental-strip-types scripts/normalize-bibliography.ts references.bib > normalized.json
```

The command does not create Items or call Providers. It emits structured JSON errors on stderr
and exits with code 2 when normalization cannot produce an envelope. Per-record failures remain
in a successful envelope's `diagnostics`, allowing callers to stage and review valid siblings.
Send the resulting JSON to the authenticated bibliography endpoint, then review the returned
Import Batch before calling its existing confirmation endpoint.
This normalized import envelope is distinct from the server export envelope accepted by
`bun run bibliography:export`; the two CLIs are not interchangeable.

## Normalized input

`POST /api/v1/workspaces/{workspace_id}/imports/bibliography` accepts a JSON envelope:

```json
{
  "format": "csl-json",
  "records": [
    {
      "data": {"id": "source-record-1", "type": "book", "title": "Research"},
      "citation_key": "Research2024",
      "row": 1,
      "source_id": "source-record-1"
    }
  ],
  "diagnostics": [],
  "source": {
    "format": "bibtex",
    "converter": "Citation.js",
    "version": "0.9.0",
    "filename": "references.bib"
  }
}
```

`format` is `csl-json` or `commonmeta`. Each `data` object is one record in that format;
Citation.js graph extensions must not be included. A Citation Key is separate from a source
record ID, Work ID and Item UUID. A CSL `id` alone does not establish a Citation Key.

The original input is limited to 5 MiB in the conversion adapter. The server independently
limits the normalized envelope to 10 MiB, 1,000 records and 2,000 diagnostics, validates source
and diagnostic values, authorizes Item creation and enforces Work and Citation Key constraints.
It records malformed records as individual diagnostics while retaining valid siblings.
Parser diagnostics may accompany an empty record list so a failed conversion can still be
reviewed. Client diagnostics and provenance describe supplied input; they are not trusted
Provider metadata or authorization facts.

Provenance and record positions are Import Batch metadata. They never become custom Work
properties. No original file path is interpreted as an uploaded Attachment or File Revision.
Import confirmation uses the existing atomic creation and idempotent replay contract.

## Ownership

The Web UI adapter owns local format selection, plugin loading, file decoding, conversion,
record isolation and converter diagnostics. The command-line adapter invokes that same code.
Inquiro owns CSL-to-Commonmeta conversion and official Work validation. Library owns Import
Batch persistence, Item write policy, Citation Key validation, authorization and confirmation.
Web's HTTP adapter validates the request representation and projects it into Library values.

JSON format detection uses type discriminators generated from the locked official Commonmeta
and CSL schemas. After schema dependency updates, regenerate them with
`uv run python scripts/generate-bibliography-types.py` from the repository root; CI verifies
the committed output with `--check`.

This follows [ADR 0016](../adr/0016-normalized-bibliography-import.md). The
[Work support matrix](item-metadata-json.md) records remaining Commonmeta conversion limits.
