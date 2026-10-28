# Bibliography export

Library selects authorized Items, resolves Citation Keys and produces a JSON export envelope.
The Web UI and command-line adapter serialize that envelope with the same local Citation.js
implementation. Inquiro retains Work-to-CSL conversion, Commonmeta snapshots and CSL rendering;
Python has no BibTeX/RIS writer or duplicate implementation of the local format writers.

## Output formats

All Item and Library bibliography actions use the same 13 choices:

| Format value | Output | Required envelope | Local writer controls |
| --- | --- | --- | --- |
| `csl` | Styled citation/bibliography text (`.txt`) | `csl` | None; the server renders the selected Citation Style. |
| `bibtex` | BibTeX (`.bib`) | `csl-json` | Encoding, title case protection, native field exclusions, indentation, field order, line ending. |
| `biblatex` | BibLaTeX (`.bib`) | `csl-json` | Same controls as BibTeX. |
| `bibtxt` | Bib.TXT (`.txt`) | `csl-json` | Same controls as BibTeX. |
| `ris` | RIS (`.ris`) | `csl-json` | Line ending. |
| `endnote` | EndNote Tagged (`.enw`) | `csl-json` | Line ending; this is not EndNote XML. |
| `refer` | Refer/BibIX (`.refer`) | `csl-json` | Line ending. |
| `refworks` | RefWorks (`.txt`) | `csl-json` | Line ending. |
| `hayagriva` | Hayagriva (`.yml`) | `csl-json` | Line ending. |
| `yaml` | CSL YAML (`.yml`) | `csl-json` | Line ending. |
| `cff` | Citation File Format (`.cff`) | `csl-json` | Line ending; requires one Software or Dataset with a title and author. |
| `csl-json` | CSL-JSON array (`.json`) | `csl-json` | Pretty/compact JSON and line ending. |
| `commonmeta` | Commonmeta Work array (`.json`) | `commonmeta` | Pretty/compact JSON and line ending. |

Commonmeta preserves the complete Work, including nested funding, relations and identifiers.
It does not package Item UUIDs, Citation Keys, Documents or other Workspace state. CSL-JSON
preserves the server's CSL projection; it cannot restore Work fields absent from CSL.
BibJSON has no output writer. The pinned Zenodo writer mishandles CSL arrays and missing role
or language fields, so it remains input-only in Quirebase. The
[official format table](https://citation.js.org/#supported-formats) distinguishes input and output
capabilities; installing an input plugin does not imply a usable writer. QuickStatements and Wikipedia templates,
remote identifier resolvers and complete reference-manager library migration are outside this
export interface.

## HTTP envelope and source policy

The following authenticated endpoints share one response and the same source options. Paths
below include the `/api/v1/workspaces/{workspace_id}` prefix:

| Endpoint | Item selection |
| --- | --- |
| `GET /items/{item_id}/bibliography` | One readable Item. |
| `POST /items/bibliography` | Authorized `item_ids` from the JSON request body. |
| `GET /bibliography` | Visible Items in the Workspace, after the Workspace export authorization check. |

They return `application/json` with `Cache-Control: private, no-store`. They do not return the
final BibTeX/RIS file. For example, a CSL source response is:

```json
{
  "format": "csl-json",
  "records": [
    {
      "id": "Research2024",
      "citation-key": "Research2024",
      "type": "article-journal",
      "title": "Research"
    }
  ],
  "content": null
}
```

`format` is `csl-json`, `commonmeta` or `csl`. JSON formats carry objects in `records` and
`content: null`. Styled CSL carries `records: []` and the rendered string in `content`.
The separate `GET /items/{item_id}/citation/content` endpoint continues to serve text or HTML
for citation previews; it is not the export envelope endpoint.

The query or POST body selects the source projection:

| Parameter | Contract |
| --- | --- |
| `file_format` | Required: `csl-json`, `commonmeta` or `csl`. Every local writer except Commonmeta and styled CSL requests `csl-json`. |
| `style` | Built-in Citation Style key or an authorized custom style UUID; default `apa`, used for `csl`. |
| `include_abstract` | Default `true`; omits CSL `abstract` when false. |
| `doi_policy` | `include` (default) or `omit`. |
| `url_policy` | `include` (default), `omit` or `omit_when_doi`. The conditional policy checks the Work's DOI even when DOI output is omitted. |
| `excluded_fields` | Official CSL field names, compared case-insensitively, at most 100. Unknown fields and `id`, `type`, `citation-key` are rejected. Applies to CSL-JSON and styled CSL. |
| `sort_by` | `input` (default), `citation_key`, `title`, `published`, `publication` or `author`. |
| `sort_direction` | `asc` (default) or `desc`. Ignored for input order; missing values sort last and ties preserve input order in either direction. |
| `citation_key_formula` | At most 1,000 characters. Blank HTTP input selects `auth.capitalize + year + shorttitle(1).capitalize`. Used only when an Item has no Citation Key. |
| `citation_key_force_ascii` | Default `false` at the API; transliterates generated keys when enabled. Existing keys remain authoritative. |

The selected-Items POST additionally supplies `item_ids`. Query lists use repeated parameters,
for example `excluded_fields=abstract&excluded_fields=publisher`. Unknown request properties
are rejected. Encoding, case protection and native BibTeX field exclusions belong to the local
writer and are not accepted by these endpoints.

Citation Keys are resolved and disambiguated before sorting, using NFKC/casefold collision
comparison. CSL `id` and `citation-key` both contain the resolved output key. Items sharing a
Work ID remain separate records, and export does not write generated or disambiguated keys back
to Items. Commonmeta retains the Work's own IDs and fields. Its content-trimming options are
rejected: `include_abstract` must remain true, DOI/URL policies must be `include`, and exclusions
must be empty. Sorting is allowed without changing any Work snapshot.

Bibliographic sort fields match the Library table. `published` compares the available calendar
date in `date_published` (at most its first ten characters): `YYYY` and `YYYY-MM` retain their
precision, and timestamps on the same calendar date tie. `publication` uses `container.title`.
`author` uses the first named Author, falling back to the first named Editor. Active Persons
use `family_name`, then `name`, then `given_name`; active Organizations use their literal name.
Unnamed credits are skipped. Title, publication and author compare their original strings with
case-sensitive binary ordering, without stripping rich text or normalizing names. Citation Key
sorting retains casefold comparison. Missing values remain last for both directions, with stable
input order for equal values.

The neutral envelope permits spaces in Citation Keys; JSON and CSL YAML retain those keys.
Individual writers enforce their own representability rules without escaping or regenerating
the key. A valid Item key therefore need not be valid in every output format.

Inquiro validates the Work-to-CSL projection against its bundled official CSL schema. A Work
without a valid supported CSL projection fails export rather than silently changing its type;
Commonmeta remains available. A precise temporary correction preserves Software type and version
when the pinned writer would otherwise emit a book. Author/Editor roles, active Person/Organization
entities, suffixes and raw DOI text use the
remaining [audited conversion repairs](../upstream/commonmeta-py-0.311/README.md).

The browser sends content filters to Library and sends only serialization options to its Worker.
For styled CSL it leaves ordering to the Citation Style (`input`/`asc` in the request). For
Commonmeta it sends complete-content defaults. Browser preferences remain schema version **1**
under the existing account-scoped storage key; Citation Style selection remains Workspace-scoped.

## Local writer options and CLI

The shared adapter loads only the chosen local writer. Its options are checked against the
format's capabilities; unsupported options produce `invalid-options` rather than being ignored.

| Writer option | Values and behavior |
| --- | --- |
| `encoding` | BibTeX family: `unicode` (default) or `latex`. LaTeX mode retains Unicode without a portable mapping and emits a warning. |
| `preserveCase` | BibTeX family: protects the complete title when true; default false. |
| `bibtexExcludedFields` | BibTeX family: at most 200 native writer field names, compared case-insensitively. Identity/type/label fields are protected. This is separate from server CSL field exclusions. |
| `indent` | BibTeX family: `tab` (adapter default), `two-spaces` or `four-spaces`. The browser's saved default is `two-spaces`. |
| `fieldOrder` | BibTeX family: `source` (default) or `alphabetical`; controls fields within each record, not record order. |
| `prettyPrint` | JSON: true by default, false for compact JSON. |
| `lineEnding` | `lf` (default) or `crlf` for formats with line-ending support. |

From `frontend/`, serialize a response saved from one of the three export APIs:

```sh
bun run bibliography:export --format biblatex export-envelope.json > references.bib
bun run bibliography:export --format ris < export-envelope.json > references.ris
bun run bibliography:export --format bibtex --encoding latex --preserve-case \
  --exclude-bibtex-field abstract --indent two-spaces --field-order alphabetical \
  --line-ending crlf export-envelope.json > references.bib
node --experimental-strip-types scripts/export-bibliography.ts --format biblatex export-envelope.json
```

The CLI defaults to `biblatex`; a missing filename or `-` reads stdin. `--compact` selects compact
JSON. It writes the final file text to stdout and diagnostic JSON lines to stderr. Fatal errors
use `{ "error": { "code": "...", "message": "..." } }` on stderr and exit code 2. It does not
fetch Items, call Providers or alter metadata. Its input is the **export envelope** above, not
the [normalized import envelope](bibliography-import.md).

Inquiro independently provides `lookup/search --format json|csl-json|commonmeta`, with content
and sorting controls for neutral bibliography output. Its Candidate Record JSON and bibliography
arrays are separate package interfaces, rather than HTTP export envelopes. They can be used
without Quirebase or its command-line adapters. See the
[package CLI documentation](../../packages/inquiro/README.md).

## Limits, diagnostics and plugin restrictions

The browser Worker and shared JS converter accept at most **10,000 records** and a **32 MiB**
UTF-8 export envelope; final output is also capped at 32 MiB. The CLI separately bounds bytes
while reading input. Browser conversion has a 60-second timeout and terminates its Worker after
success, failure, cancellation or timeout. These conversion limits do not bound the server's
initial query or response generation. Use selected-Item exports in smaller batches for a large
Library.

Conversion operates on owned copies and returns `{text, filename, mediaType, diagnostics}`.
The UI displays diagnostics after download or citation-copy preparation. Diagnostics use
one-based output record positions, severity, code and message. Up to 2,000 are returned, with a
final `diagnostics-truncated` warning when more would be emitted. They are export results, not
new Work properties or persisted Import Batch diagnostics.

The adapter uses native plugin mappings and checks converted output by reading it back where a
matching input plugin exists. It reports missing fields, type changes, altered name/date
structure and changed rich text. These checks detect measured losses; they are not a guarantee
that every value is preserved by every downstream reference manager. CSL YAML and JSON retain
their supplied CSL values; Commonmeta is the choice for complete Work interchange.

Known restrictions are explicit:

- BibTeX has a smaller type vocabulary than BibLaTeX; richer types such as Dataset may change
  and receive `type-converted`. URI/verbatim fields retain literal DOI/URL characters, including
  `_`, `&` and `%`, independently of display-text encoding. Shared native readback also preserves
  percent escapes such as `%2F` and Unicode URLs without rewriting them. Values containing structural braces,
  backslashes, whitespace or control characters fail explicitly when they cannot be represented
  safely and without changing the identifier. An unrepresentable Citation Key also fails.
  Display-text conversion decodes HTML entities while keeping escaped literal angle brackets
  distinct from markup.
- Tagged formats project rich text and line breaks to plaintext. Corporate names containing
  commas and particles may lose their structured distinction in other readers. RIS/EndNote
  editor omissions in native mappings are repaired in the shared adapter. DOI/URL values bypass
  HTML/plaintext projection; control characters or leading/trailing whitespace that would change
  their literal line value cause an explicit error. Shared import and readback conversion keeps
  literal tags and entity spellings in title, abstract and note text distinct from CSL markup.
- Refer supports fewer fields, including limited DOI interchange. Hayagriva's native mapping
  can change types and name structure; its unsafe `__proto__` key is rejected.
- CFF is a single Software/Dataset document, requires a title and at least one author, and
  omits partial release dates with a warning instead of inventing missing month/day values.
  It cannot carry Citation Keys and reports their omission. Server-side CSL schema validation
  still applies before CFF conversion.
- Output that cannot be safely read back fails with `invalid-writer-output`; callers can retry
  with CSL-JSON or Commonmeta. Invalid envelopes, writer failures and size limits also fail
  explicitly rather than downloading a partial file.

The [input contract](bibliography-import.md), [support matrix](item-metadata-json.md) and
[ADR 0016](../adr/0016-normalized-bibliography-import.md) describe the matching ownership boundary.
