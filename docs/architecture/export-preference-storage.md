# Export preference storage

The Svelte frontend stores export defaults in `localStorage`, isolated by User ID.
The storage adapter is `frontend/src/lib/export-preferences.ts`; Account settings write
preferences, while Library and Item export actions read them. A format selected for one
export does not replace the saved Account defaults.

Preferences are optional browser state, not server settings. They do not synchronize across
devices and cannot establish authorization or determine which export options the API accepts.

## Current v1 contract

The account key is:

```text
quirebase:export-preferences:v1:account:<userId>
```

Its JSON value contains only the current supported options:

```json
{
  "schemaVersion": 1,
  "citation": {
    "format": "csl",
    "includeAbstract": true,
    "preserveCase": false,
    "encoding": "unicode",
    "doiPolicy": "include",
    "urlPolicy": "include",
    "excludedFields": "",
    "sortBy": "input",
    "sortDirection": "asc",
    "citationKeyFormula": "auth.capitalize + year + shorttitle(1).capitalize",
    "citationKeyForceAscii": true,
    "prettyPrint": true,
    "lineEnding": "lf",
    "bibtexExcludedFields": "",
    "indent": "two-spaces",
    "fieldOrder": "source"
  },
  "document": {
    "includeAnnotations": false,
    "includeSupplements": false
  }
}
```

Supported formats are `csl`, `bibtex`, `biblatex`, `bibtxt`, `ris`, `endnote`, `refer`, `refworks`,
`hayagriva`, `yaml`, `cff`, `csl-json` and `commonmeta`. `sortBy` is `input`, `citation_key`,
`title`, `published`, `publication` or `author`; `sortDirection` is `asc` or `desc`. The current
alpha design changes v1 directly, without previous-version readers, field aliases, migration
paths or fallback keys. Invalid stored values use current defaults.

The saved citation preferences combine two responsibilities, projected separately at export:

- **Server source policy:** abstract/DOI/URL inclusion, official CSL `excludedFields`, record
  sorting and Citation Key generation. `excludedFields` is comma- or whitespace-separated CSL
  field text, not native writer fields. The server validates the resulting projection and
  protects identity/type fields. Rendered CSL follows its style's sorting. For Commonmeta the
  browser sends complete-content defaults; the server rejects content-trimming requests.
- **Local writer options:** `encoding`, `preserveCase`, `prettyPrint`, `lineEnding`,
  `bibtexExcludedFields`, `indent` and `fieldOrder`. The browser sends only options supported by
  the selected format to the shared local writer. `bibtexExcludedFields` is separate comma- or
  whitespace-separated native BibTeX-family field text. Encoding and serialization controls are
  not sent to the export API.

The [bibliography export contract](bibliography-export.md) defines format capabilities, allowed
option values, sorting semantics, exclusion rules, API envelopes, conversion limits and
diagnostics. This document records storage ownership and failure handling rather than duplicating
those conversion rules.

Citation Styles belong to a Workspace. Their preference is stored separately as a raw string:

```text
quirebase:export-preferences:v1:account:<userId>:workspace:<workspaceId>:citation-style
```

The account JSON does not contain `style`. Reading without a Workspace uses `apa`; reading
with a Workspace uses that Workspace's stored style or `apa`. Other export defaults are
shared across the User's Workspaces. Account settings checks the selected style against
the corresponding Workspace catalog and resets unavailable styles to `apa`.

## Validation and failure handling

Reads start with a fresh copy of the defaults. The account payload must be an object with
`schemaVersion: 1` and citation/document objects. Only recognized, correctly typed fields
are loaded: booleans remain booleans, enumerated values must be supported, Citation Key
formulas are limited to 1,000 characters, both excluded-field text values to 8,192 characters and
style keys to 240 characters. Server source options and local writer options are independently
validated at their respective boundaries under the linked export contract. Unknown fields are
ignored and missing or invalid values use defaults. Reading does not rewrite storage.

Account settings hydrates before saving changes. Only a successfully validated Citation Key
formula and ASCII option replace their saved values. Export requests still validate those
options independently. Stored Item Citation Keys remain authoritative; generated export
keys apply to Items without one, and output keys are disambiguated within each bibliography.

JSON parsing and storage access are contained by the adapter. Unreadable or malformed values
use defaults; a write failure returns `false` without interrupting export controls. Browser
storage can be cleared or unavailable, so export correctness never depends on persistence.

Reset writes current defaults, including `apa` for the selected Workspace. It does not clear
other Workspaces' Citation Style choices. Only low-sensitivity export options belong here;
Item content, queries, credentials and session tokens must not be stored in these preferences.
