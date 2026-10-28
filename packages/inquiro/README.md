# inquiro

Academic metadata discovery, multi-provider search, bibliography interchange, and CSL citation engine.

Provider lookup, Search and PDF acquisition use one asynchronous runtime:

```python
import asyncio

from inquiro import DocumentRequest, ProviderRuntime, SearchClause, SearchQuery


async def main():
    async with ProviderRuntime() as providers:
        candidate = await providers.lookup("10.1038/s41586-019-1666-5")
        page = await providers.search(
            SearchQuery(
                provider="crossref",
                clauses=(SearchClause("title", "and", "machine learning"),),
            )
        )
        async with await providers.acquire_document(
            DocumentRequest("https://example.org/article.pdf")
        ) as document:
            async for chunk in document:
                consume(chunk)


asyncio.run(main())
```

The runtime owns the fixed Provider catalog, identifier parsing, credentials and bounded HTTP
transport. Candidate Records separate the metadata source (`provider`), query context
(`lookup_identifier`), and the standard Commonmeta `work`. For lookup,
`lookup_identifier` preserves the parsed input; for Search, it supplies the identifier to use in
a subsequent lookup. A DOI lookup against OpenAlex keeps the DOI as its lookup input and returns
the OpenAlex Work URL and DOI in `work.id` and `work.identifiers`. Crossref and DataCite retain
their source names in `provider`. Works can contain multiple identifiers in each namespace;
lookup inputs are never added as confirmed identities. Identifier comparison uses ASCII-only
DOI case folding; non-ASCII differences remain significant.

Explicit requests accept metadata source names or their primary Identifier Namespaces:
`openlibrary`/`isbn`, `nasa_ads`/`bibcode`, `pubmed`/`pmid`, and `ieee`. PMC's Identifier Namespace
is `pmcid`; it supports Search and document acquisition, but has no metadata lookup adapter.

The `commonmeta` source supports explicit DOI lookup through
`https://commonmeta.org/{doi}?format=commonmeta`, returning the complete standard Work.
It requires no credentials and supports Lookup only. Generic DOI routing keeps its existing
default. The hosted service cannot safely resolve DOI values containing `?`, `#` or `%`;
these inputs receive an explicit error when `commonmeta` is selected.

`work.contributors` contains standard Person/Organization credits, roles, identifiers and
affiliations. The credit's `type` selects the active entity. PubMed lookup uses EFetch XML for
complete author names, collective authors and affiliations; its Search adapter uses ESummary.
Authorless provider records omit the optional contributors collection. Name parsing and suffix
projections for CSL output operate on temporary copies and never replace stored name fields.

Keywords live in `work.subjects`; delimiters inside a source term remain part of that term.
`work.url` contains the landing page and `work.files` contains downloadable links and MIME types.
Optional nonempty collections are omitted when no usable values remain. Source-only facts with
no standard field receive conversion diagnostics. CLI JSON and bibliography exports consume
the same Work contract.

`acquire_document` accepts an HTTP(S) PDF URL or a scholarly identifier supported by a
document Provider. Native document Adapters support arXiv IDs, OpenAlex Work IDs and DOI lookup,
Crossref DOI full-text links, PMCIDs through the current PMC AWS article datasets, and the
documented PDF URL from open-access IEEE article metadata. It performs bounded streaming GETs,
follows PDF redirects, verifies the PDF header and returns a managed temporary stream with size and
SHA-256 metadata. Tests can inject
`MockExchange` through
`ProviderRuntime.with_exchange`; concrete Provider Implementations and registrations are private.

Bibliography and citation operations live behind `inquiro.bibliography`: Commonmeta Work
parse/export, Citation Key formulas, styles and CSL rendering. `inquiro.Work` is generated from
the pinned official Commonmeta schema; `inquiro.work` supplies standard validation and identifier
comparison helpers. Application-specific persistence, required fields, metadata merging,
authorization and duplicate policy belong to the host application.

## CLI

The package installs an `inquiro` command for local use, smoke tests, and agent workflows. It
writes successful results as JSON to stdout:

```console
$ inquiro lookup 10.1038/s41586-019-1666-5
$ inquiro search crossref "machine learning" --field title --per-page 5
$ inquiro search openalex quantum --clause author not Einstein
```

`lookup` and `search` default to envelopes containing `work`, `provider`, `lookup_identifier`
and conversion diagnostics. They can also export CSL-JSON or Commonmeta:

```console
$ inquiro lookup 10.1016/j.engappai.2025.112079
$ inquiro lookup 10.1038/s41586-019-1666-5 --format commonmeta
$ inquiro lookup 10.1038/s41586-019-1666-5 --provider commonmeta --format commonmeta
$ inquiro search crossref "machine learning" --format csl-json > references.json
```

External conversion is delegated to commonmeta-py over locally fetched payloads, without
implicit network resolution. CSL input and final output use the upstream bundled schema; Work types without a
valid upstream CSL conversion produce a structured format error. Malformed import records receive
individual diagnostics while valid siblings remain available. Unsupported custom fields and
source attributes receive diagnostics on import.
The pinned writer's Software-to-book conversion is corrected on the temporary CSL projection,
preserving the Software type and version before official-schema validation.
Temporary conversion guards live in one private Inquiro adapter; independent
[upstream upgrade audit and reproducers](../../docs/upstream/commonmeta-py-0.311/README.md)
document their removal criteria. CSL local keys and conservative date-range precision are
normalized on temporary input copies. Bibliography input and output support CSL-JSON and
Commonmeta. Callers can exchange CSL-JSON with compatible bibliography tools; Commonmeta
preserves the complete standard Work.
Bibliography keys are generated and disambiguated within output, without identifier claims.

Bibliography exports accept `--sort-by input|citation_key|title|published|publication|author`,
`--sort-direction asc|desc`,
`--doi-policy include|omit` and `--url-policy include|omit|omit_when_doi`.
The conditional URL policy checks the Work's DOI even if DOI output is omitted.
Repeat `--exclude-field FIELD` to omit official CSL fields, compared without case sensitivity;
`id`, `type` and `citation-key` are protected. Keys are resolved before sorting. `published`
compares the complete available calendar date, retaining year/month precision and treating
timestamps on the same date equally. `publication` uses the Container title. `author` selects
the first named Author, then Editor, using a Person's family name, complete name or given name,
or an Organization's literal name. Title, publication and author compare original strings in
case-sensitive binary order; Citation Keys use casefold comparison. Missing values sort last in
both directions, and ties retain input order. Input-order exports ignore sort direction. All
preferences operate on temporary output. Commonmeta preserves the complete Work snapshot and rejects
content-trimming options; sorting and Citation Key options remain available.

`python -m inquiro` provides the same interface. Known errors are JSON on stderr and use exit code
2 for invalid requests, 3 for a missing Candidate Record, and 4 for an unavailable Provider.

Provider credentials and identity settings are read from `INQUIRO_CONTACT_EMAIL`,
`INQUIRO_OPENALEX_API_KEY`, `INQUIRO_NCBI_API_KEY`, `INQUIRO_NASA_ADS_TOKEN`, and
`INQUIRO_IEEE_API_KEY`. OpenAlex PDF acquisition requires its API key because the content endpoint
is metered; ordinary OpenAlex metadata lookup remains available without one.

Commonmeta owns bibliographic classifications and format mappings. Inquiro's Python Work
contract is generated from the pinned official schema, without a parallel bibliography schema
or type registry.
