---
status: accepted
---

# Use normalized bibliography interchange at the Library boundary

The Web UI and reusable command-line adapters use Citation.js's local-format plugins for
bibliography parsing and serialization. Library accepts normalized CSL-JSON or native Commonmeta
for Import, and returns CSL-JSON/Commonmeta export records or rendered CSL in a JSON envelope.
This keeps format-specific conversion in one shared implementation while Library retains
authorization, Citation Key policy and the Work model.

Import carries Citation Keys, source positions, converter provenance and diagnostics outside Work;
Library validates Candidate Records and stages an Import Batch for explicit confirmation. Export
resolves keys, sorting and content filters before local serialization. Browser conversion runs in
Workers; the CLIs reuse that implementation. Format-specific writer controls stay local. Conversion
can be lossy, so Import previews and export results expose diagnostics, and Commonmeta remains the
Work-preserving interchange format.

CSL-JSON is the interchange seam because Citation.js and other tools support it, while Commonmeta
remains the stored Work standard. Inquiro retains official Work/CSL validation, Provider conversion
and CSL rendering. Keeping Python raw readers and text writers alongside Citation.js would require
duplicate parsing, recovery and serialization behavior. Alpha compatibility does not justify those
parallel paths or compatibility endpoints; the existing browser preference version remains v1.

See the [input contract](../architecture/bibliography-import.md),
[export contract](../architecture/bibliography-export.md) and
[original investigation](../research/2026-10-20-bibliography-import-normalization.md).
