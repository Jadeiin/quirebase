# commonmeta-py 0.311 upgrade audit

Checked on 2026-10-20 against the published PyPI wheels for 0.309 and 0.311.
[PyPI metadata](https://pypi.org/pypi/commonmeta-py/json) identifies 0.311, published
2026-10-18, as the latest stable release. Inquiro now pins that release; no proposed upstream
patch is applied to the installed package.

The relevant `readers/{bibtex,csl,crossref,datacite,openalex,ris}_reader.py`,
`writers/{bibtex,csl,ris}_writer.py`, `constants.py`, `date_utils.py` and `schema_utils.py`
are byte-for-byte identical between the two wheels. Changes in `author_utils.py` improve
organization-word matching and preserve separate contributors sharing a name; changes in
`utils.py` concern ISSN validation. The name conversion helpers `from_csl`, `to_csl` and
`to_ris` are unchanged. No remaining marked conversion workaround was fixed by this release.

One old restriction was unnecessarily broad: **CSL `software` import already preserves
`Software` and its version**. That input restriction is removed and covered by application
tests. Versioned Software export to CSL still becomes `book`; the current temporary CSL projection
uses the official Software-to-`software` mapping while preserving `version`, then validates the
result against the official CSL schema. The upstream reproducer remains a strict expected failure.
Neither change is claimed as an upstream fix.

## Decisions for every marked workaround

| Marked behavior | 0.311 evidence | Action |
| --- | --- | --- |
| Raw BibTeX local keys become bibliographic IDs or entity types | BibTeX reader unchanged | Delete local raw reader with the server import path; normalized CSL keeps Citation Keys separate. |
| Raw BibTeX rich text, protected organization names and three-part names lose facts | BibTeX reader unchanged | Delete raw-reader repairs; Citation.js parses the source, and the remaining CSL boundary preserves explicit names. |
| Raw BibTeX malformed declarations/macros need individual recovery | Upstream parser unchanged | Delete server splitting/parser code; client normalization owns source-record diagnostics. |
| Raw RIS hyphens, continuations, keywords, editors and TI/T1 aliases | Existing independent reproducers still fail | Delete raw-reader repairs and rejections with that import path; Citation.js owns RIS input/output. |
| CSL local/numeric IDs override DOI or become ROR IDs | Existing independent reproducers still fail | Keep temporary ID normalization and DOI priority. |
| CSL ranges invent day precision | Existing independent reproducers still fail | Keep common-year/month precision reduction. |
| CSL magazine/newspaper types become Preprint | Independent checks still fail | Keep explicit input errors. |
| CSL software input | Direct `Metadata(..., via="csl").write(to="commonmeta")` preserves type/version | Remove the overbroad input restriction. |
| CSL literal names, name particles/suffixes and editor roles | Independent checks still fail | Keep role repair and extend it to explicit entity types and name facts using upstream contributor utilities. |
| Readers mutate names or raise shape errors | Independent mutation check; numeric-ID reproducer | Continue using an owned temporary input and per-record boundary errors. |
| Reader DOI normalization folds non-ASCII and emits raw URI paths | Crossref check; unchanged shared DOI utility/readers | Keep URI escaping at CSL/Provider boundaries. |
| OpenAlex uses the profile name rather than raw credited byline | Independent check still fails | Keep source-name selection before upstream mapping. |
| OpenAlex drops long secondary DOI prefixes | Independent check still fails | Keep the validated source DOI after mapping. |
| Crossref missing optional link MIME/empty license crashes | Both independent checks still fail | Keep the two input repairs. |
| Writers ignore DOI identifiers when Work.id is not DOI | Independent check still fails | Keep temporary DOI identity projection for CSL; delete text-writer paths. |
| BibTeX requires a container discriminator for journal title | Independent check still fails | Delete the temporary Journal discriminator with Python BibTeX export. |
| Writers prefer Person even when Organization is active | Independent check still fails | Keep active-entity projection for CSL on a copy. |
| Writers ignore name-only people/given-only text-writer names | Both independent checks still fail | Keep name-only parsing for CSL; delete exclusive text-writer projections. |
| Name suffixes are not projected | Independent check still fails | Keep suffix in the standard full name and recover it for output. |
| DOI output retains URI escaping or omits longer prefixes | Three writer checks; unchanged DOI utility | Keep raw CSL DOI output separate from resolver URI; delete Python text-writer repairs. |
| CSL includes unsupported copyright | Independent check still fails | Keep omission from CSL only; preserve Work license. |
| CSL and text writers attribute every role as Author | CSL/BibTeX/RIS independent checks still fail; all use the complete contributor list | Keep explicit CSL Author/Editor projection; delete text-writer role filtering/rejection. |
| Versioned Software becomes CSL book | Existing independent reproducer still fails | Correct the temporary CSL type using the official Software mapping, retain version and validate the final CSL record; keep the independent expected failure. |
| BibTeX HTML/TeX delimiters and unprotected literal organizations | Both independent checks still fail | Delete the Python writer and its exclusive rich-text/literal-name repairs; Citation.js owns serialization. |
| RIS emits raw multiline markup | Independent check still fails | Delete the Python writer and its exclusive plaintext projection; Citation.js owns serialization. |
| Upstream BibTeX batch writer reorders records | Independent check still fails | Delete that writer path; resolve Citation Keys before neutral-output sorting and pass ordered CSL to Citation.js. |

Source facts enter the official Commonmeta schema only. Commonmeta has no dedicated particle
or suffix properties: non-dropping particles are retained in `family_name`, dropping particles
in `given_name`, and suffixes in the complete `name`. Work snapshots and Commonmeta export remain
unchanged by temporary writer projections. Unsupported CSL types are diagnosed per record,
allowing valid sibling records to proceed.

## Reproduction

The historical [0.309 reproducer bundle](../commonmeta-py-0.309/README.md) still yields
**17 failed, 3 passed** against unmodified 0.311:

```sh
uv run pytest -q docs/upstream/commonmeta-py-0.309/test_conversions.py
```

The additional independent checks import only commonmeta, pytest and the standard library.
They express desired behavior with strict expected failures: **29 xfailed** against 0.311.
An unexpected pass fails the audit so the corresponding workaround can be reconsidered.

```sh
uv run pytest -q docs/upstream/commonmeta-py-0.311/test_remaining_conversions.py
uv run pytest -q packages/inquiro/tests/test_commonmeta_work.py
```

The application's regression suite verifies the repaired behavior, including unchanged inputs,
Unicode DOI identity, active contributor entities, explicit organizations, particles, suffixes,
separate roles, partial dates, output field safety and record/key association. Raw BibTeX/RIS
input/output tests belong to the shared Citation.js adapter; Python verifies the neutral
CSL-JSON/Commonmeta boundary and CSL rendering.
