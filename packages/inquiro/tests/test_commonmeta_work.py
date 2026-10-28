from __future__ import annotations

import json
from copy import deepcopy
from urllib.parse import quote
from uuid import uuid4

import pytest
from commonmeta.schema_utils import json_schema_errors
from inquiro import Work
from inquiro.bibliography import (
    builtin_style_xml,
    export_bibliography_records,
    parse_bibliography_records,
    render_bibliography,
    render_citation,
    work_to_csl_json,
)
from inquiro.work import work_identifiers
from pydantic import ValidationError


def local_work(**fields):
    return {"id": f"urn:uuid:{uuid4()}", "type": "Preprint", "title": "Research", **fields}


@pytest.mark.parametrize("file_format", ["csl-json", "commonmeta"])
def test_export_validates_each_work_once_and_preserves_input(file_format, monkeypatch):
    import inquiro.work as work_module

    validator = work_module._validator()
    validations = 0

    class CountingValidator:
        def iter_errors(self, value):
            nonlocal validations
            validations += 1
            return validator.iter_errors(value)

    monkeypatch.setattr(work_module, "_validator", CountingValidator)
    values = [local_work(title="First"), local_work(title="Second")]
    original = deepcopy(values)
    export_bibliography_records(values, file_format)
    assert validations == len(values)
    assert values == original
    with pytest.raises(ValueError):
        export_bibliography_records([local_work(title=123)], file_format)


@pytest.mark.parametrize(
    "changed",
    [
        {"type": "invalid"},
        {"id": "not a URI"},
        {"title": 123},
        {"custom_fields": {}},
        {"contributors": [{"type": "Person"}]},
        {"subjects": ["keyword"]},
        {"date_published": "yesterday"},
        {"identifiers": [{"identifier_type": "DOI"}]},
    ],
)
def test_generated_work_rejects_invalid_contract(changed):
    with pytest.raises(ValidationError):
        Work.model_validate(local_work(**changed))


def test_generated_work_preserves_all_standard_fields():
    value = local_work(
        contributors=[
            {"type": "Organization", "organization": {"name": "Council"}, "roles": ["Author"]}
        ],
        container={"identifiers": [{"identifier_type": "ISBN", "identifier": "9780131103627"}]},
        relations=[{"id": "https://doi.org/10.1234/related", "type": "IsSupplementTo"}],
        subjects=[{"subject": "Graph; theory"}],
        language="en",
    )
    assert Work.model_validate(value).model_dump(mode="json", exclude_none=True) == value


def test_supported_identifier_comparison_preserves_multiple_values_and_ascii_doi_rule():
    value = local_work(
        id="https://doi.org/10.1234/ÄBC",
        identifiers=[
            {"identifier_type": "DOI", "identifier": "doi:10.1234/Äbc"},
            {"identifier_type": "DOI", "identifier": "10.1234/äbc"},
            {"identifier_type": "ISBN", "identifier": "ISBN: 978-0-13-110362-7"},
            {"identifier_type": "arXiv", "identifier": "https://arxiv.org/abs/2401.00001"},
        ],
    )
    assert work_identifiers(value) == {
        ("doi", "10.1234/Äbc"),
        ("doi", "10.1234/äbc"),
        ("isbn", "9780131103627"),
        ("arxiv", "2401.00001"),
    }


@pytest.mark.parametrize(
    "kind,identifier,expected",
    [
        ("PMID", "https://pubmed.ncbi.nlm.nih.gov/42", ("pmid", "42")),
        ("PMID", "https://www.ncbi.nlm.nih.gov/pubmed/42/", ("pmid", "42")),
        ("PMCID", "https://pmc.ncbi.nlm.nih.gov/articles/PMC42/", ("pmcid", "PMC42")),
        ("PMCID", "http://www.ncbi.nlm.nih.gov/pmc/articles/PMC42/", ("pmcid", "PMC42")),
    ],
)
def test_pubmed_resolver_identifiers_compare_without_rewriting_the_work(kind, identifier, expected):
    value = local_work(identifiers=[{"identifier_type": kind, "identifier": identifier}])
    original = deepcopy(value)
    assert work_identifiers(value) == {expected}
    assert value == original


@pytest.mark.parametrize(
    "kind,identifier",
    [
        ("PMID", "https://pmc.ncbi.nlm.nih.gov/articles/PMC42/"),
        ("PMCID", "https://www.ncbi.nlm.nih.gov/pubmed/42/"),
        ("PMID", "https://pubmed.ncbi.nlm.nih.gov/42/other"),
        ("PMCID", "https://www.ncbi.nlm.nih.gov/books/42/"),
        ("PMID", "https://pubmed.ncbi.nlm.nih.gov.evil.test/42/"),
    ],
)
def test_pubmed_identifier_urls_do_not_match_other_resources(kind, identifier):
    assert (
        work_identifiers(
            local_work(identifiers=[{"identifier_type": kind, "identifier": identifier}])
        )
        == set()
    )


@pytest.mark.parametrize("kind", ["PMID", "PMCID"])
@pytest.mark.parametrize(
    "identifier", ["https://[bad", "https://[not-ipv6]/42", "https://host\uff0f42"]
)
def test_malformed_pubmed_urls_are_ignored_without_losing_usable_identifiers(kind, identifier):
    value = local_work(
        identifiers=[
            {"identifier_type": kind, "identifier": identifier},
            {"identifier_type": "DOI", "identifier": "10.1234/usable"},
        ]
    )
    original = deepcopy(value)
    validated = Work.model_validate(value).model_dump(mode="json", exclude_none=True)
    assert work_identifiers(validated) == {("doi", "10.1234/usable")}
    assert value == original


@pytest.mark.parametrize("doi", ["10.1234/Über", "10.1234/A%3c", "10.123456/Über"])
def test_openalex_secondary_doi_uri_preserves_identity_without_mutating_source(doi):
    from inquiro.identifiers import canonical_doi
    from inquiro.work import read_work, validate_work

    payload = {
        "id": "https://openalex.org/W123",
        "display_name": "Example",
        "ids": {"doi": f"https://doi.org/{quote(doi, safe='/')}"},
    }
    before = deepcopy(payload)
    value = validate_work(read_work(payload, "openalex"))
    assert ("doi", canonical_doi(doi)) in work_identifiers(value)
    assert payload == before


@pytest.mark.parametrize(
    "identifier,expected",
    [
        ("https://doi.org/10.1234/%C3%9Cber", "10.1234/Über"),
        ("https://doi.org/10.1234/%c3%bcber", "10.1234/über"),
        ("https://doi.org/10.1234/100%253c", "10.1234/100%3c"),
        ("10.1234/100%3c", "10.1234/100%3c"),
        ("doi:10.1234/100%3c", "10.1234/100%3c"),
        ("https://doi.org/10.1234/%ff", "10.1234/%ff"),
        ("https://doi.org/10.1234/%fe", "10.1234/%fe"),
    ],
)
def test_doi_comparison_decodes_resolver_uris_once_and_preserves_raw_identifier_text(
    identifier, expected
):
    assert work_identifiers(
        local_work(identifiers=[{"identifier_type": "DOI", "identifier": identifier}])
    ) == {("doi", expected)}


@pytest.mark.parametrize(
    "doi", ["10.1234/Über", "10.1234/über", "10.1234/100%3c", "10.123456/Über"]
)
@pytest.mark.parametrize("primary", [False, True])
def test_export_preserves_raw_doi_and_reimport_comparison_identity(doi, primary):
    value = local_work(
        type="JournalArticle",
        **({"id": f"https://doi.org/{quote(doi, safe='/')}"} if primary else {}),
        identifiers=[{"identifier_type": "DOI", "identifier": doi}],
    )
    original = deepcopy(value)
    output = export_bibliography_records([value], "csl-json", citation_keys=["unicode"])
    exported_doi = json.loads(output)[0]["DOI"]
    assert exported_doi == doi
    records, diagnostics = parse_bibliography_records(output, "csl-json")
    assert len(records) == 1, diagnostics
    assert work_identifiers(records[0].work) == work_identifiers(value)
    assert value == original


def test_batch_doi_exports_preserve_each_records_unicode_identity():
    values = [
        local_work(
            type="JournalArticle",
            title=title,
            identifiers=[{"identifier_type": "DOI", "identifier": doi}],
        )
        for title, doi in (("First", "10.1234/Über"), ("Second", "10.1234/über"))
    ]
    output = export_bibliography_records(values, "csl-json", citation_keys=["first", "second"])
    actual = {row["title"]: row["DOI"] for row in json.loads(output)}
    assert actual == {"First": "10.1234/Über", "Second": "10.1234/über"}


@pytest.mark.parametrize(
    "file_format, content",
    [
        pytest.param(
            "commonmeta",
            json.dumps([local_work(title="First"), local_work(title="Second")]),
            id="commonmeta",
        ),
        (
            "csl-json",
            json.dumps([
                {
                    "id": "https://doi.org/10.1234/first",
                    "type": "article-journal",
                    "title": "First",
                },
                {"id": "https://doi.org/10.1234/second", "type": "book", "title": "Second"},
            ]),
        ),
    ],
)
def test_batch_interchange_is_offline_and_preserves_record_count(file_format, content, monkeypatch):
    def no_network(*args, **kwargs):
        raise AssertionError("local conversion attempted network I/O")

    monkeypatch.setattr("requests.sessions.Session.request", no_network)
    records, diagnostics = parse_bibliography_records(content, file_format)
    assert len(records) == 2
    assert not any(row["severity"] == "error" for row in diagnostics)
    assert [row.work["title"] for row in records] == ["First", "Second"]
    output = export_bibliography_records(
        [row.work for row in records], file_format, citation_keys=["first", "second"]
    )
    reparsed, _ = parse_bibliography_records(output, file_format)
    assert len(reparsed) == 2


def test_commonmeta_export_keeps_duplicate_bibliographic_ids():
    value = local_work(id="https://doi.org/10.1234/shared")
    exported = export_bibliography_records([value, value], "commonmeta")
    records, errors = parse_bibliography_records(exported, "commonmeta")
    assert len(records) == 2 and errors == []
    assert records[0].work == records[1].work == value


@pytest.mark.parametrize("source", ["article-magazine", "article-newspaper"])
def test_unreliable_csl_types_are_explicit_errors(source):
    records, errors = parse_bibliography_records(
        json.dumps({"id": "https://doi.org/10.1234/test", "type": source, "title": "Test"}),
        "csl-json",
    )
    assert records == [] and errors[0]["severity"] == "error"


@pytest.mark.parametrize("version", [None, "1.0"])
def test_csl_software_import_preserves_its_type_and_version(version):
    payload = {"id": "local", "type": "software", "title": "Research software"}
    if version:
        payload["version"] = version
    records, diagnostics = parse_bibliography_records(json.dumps(payload), "csl-json")
    assert len(records) == 1, diagnostics
    assert not any(row["severity"] == "error" for row in diagnostics)
    assert records[0].work["type"] == "Software"
    assert records[0].work.get("version") == version


def test_preprint_csl_and_custom_style_html_text_rendering():
    value = local_work(
        contributors=[
            {
                "type": "Person",
                "person": {"family_name": "Smith", "given_name": "Jane"},
                "roles": ["Author"],
            }
        ],
        date_published="2024",
    )
    assert work_to_csl_json(value)["type"] == "article"
    xml = builtin_style_xml("apa")
    assert xml
    plain = render_citation(value, xml)
    html = render_citation(value, xml, output_format="html")
    assert "Smith" in plain and "2024" in plain
    assert "Research" in html and "<i>" in html


def test_lookup_aliases_and_malformed_values_do_not_become_identity_matches():
    from inquiro.work import work_identifiers

    assert (
        work_identifiers({
            "id": "urn:uuid:00000000-0000-4000-8000-000000000001",
            "type": "Other",
            "identifiers": [
                {"identifier_type": "DOI", "identifier": "not-a-doi"},
                {"identifier_type": "OpenAlex", "identifier": "10.1234/lookup-alias"},
            ],
        })
        == set()
    )


@pytest.mark.parametrize(
    ("person", "expected"),
    [
        ({"given_name": "Ada", "family_name": "Lovelace"}, "Ada Lovelace"),
        ({"name": "", "given_name": "Xiang", "family_name": "Yu"}, "Xiang Yu"),
        ({"name": None, "given_name": "Juan", "family_name": "de la Cruz"}, "Juan de la Cruz"),
        ({"name": "Wang Wei", "given_name": "Wei", "family_name": "Wang"}, "Wang Wei"),
        ({"given_name": "Ada"}, "Ada"),
        ({"family_name": "Lovelace"}, "Lovelace"),
        ({}, ""),
    ],
)
def test_contributor_display_name_uses_reading_order_without_a_full_name(person, expected):
    from inquiro.work import contributor_name

    assert contributor_name({"type": "Person", "person": person}) == expected


def test_contributor_type_selects_active_names_keys_and_writer_credits_without_losing_work():
    from inquiro.bibliography.keys import evaluate_citation_key_formula
    from inquiro.work import contributor_name, writer_work

    credit = {
        "type": "Organization",
        "person": {"name": "Ada Researcher", "family_name": "Researcher", "given_name": "Ada"},
        "organization": {"name": "Research Council"},
        "roles": ["Author"],
    }
    value = local_work(contributors=[credit])
    assert contributor_name(credit) == "Research Council"
    assert evaluate_citation_key_formula("auth", value) == "ResearchCouncil"
    assert work_to_csl_json(value)["author"] == [{"literal": "Research Council"}]
    assert "person" not in writer_work(value)["contributors"][0]
    assert Work.model_validate(value).model_dump(mode="json", exclude_none=True) == value
    assert json.loads(export_bibliography_records([value], "commonmeta")) == [value]
    credit["type"] = "Person"
    assert contributor_name(credit) == "Ada Researcher"
    assert work_to_csl_json(value)["author"] == [{"family": "Researcher", "given": "Ada"}]
    assert "organization" not in writer_work(value)["contributors"][0]
    assert value["contributors"][0]["organization"] == {"name": "Research Council"}


@pytest.mark.parametrize("name", ["Ada Lovelace", "Prince", "John Smith Jr."])
def test_name_only_people_survive_writer_projections(name):
    value = local_work(
        contributors=[{"type": "Person", "person": {"name": name}, "roles": ["Author"]}]
    )
    original = deepcopy(value)
    output = export_bibliography_records([value], "csl-json")
    author = json.loads(output)[0]["author"][0]
    assert author.get("family")
    assert name.split()[0] in " ".join(author.values())
    if name == "John Smith Jr.":
        assert author["suffix"] == "Jr."
    assert value == original
    assert json.loads(export_bibliography_records([value], "commonmeta")) == [original]


def test_given_name_only_people_survive_writer_projections():
    value = local_work(
        contributors=[{"type": "Person", "person": {"given_name": "Ada"}, "roles": ["Author"]}]
    )
    original = deepcopy(value)
    output = export_bibliography_records([value], "csl-json")
    assert json.loads(output)[0]["author"] == [{"given": "Ada"}]
    assert value == original


@pytest.mark.parametrize("invalid", [{"author": ["Jane Smith"]}, {"issued": "2024"}])
def test_malformed_csl_records_do_not_discard_valid_siblings(invalid):
    valid = {"id": "https://doi.org/10.1234/valid", "type": "article-journal", "title": "Valid"}
    records, diagnostics = parse_bibliography_records(
        json.dumps([valid | invalid, valid]), "csl-json"
    )
    assert [record.work["title"] for record in records] == ["Valid"]
    assert [(row["row"], row["code"]) for row in diagnostics if row["severity"] == "error"] == [
        (1, "invalid_record")
    ]


def test_unsupported_csl_writer_types_are_explicit_errors():
    with pytest.raises(ValueError, match="CSL"):
        work_to_csl_json(local_work(type="ProceedingsArticle"))


def test_every_standard_work_type_exports_valid_csl_or_is_explicitly_unsupported():
    from commonmeta.schema_utils import json_schema_errors
    from inquiro.work import work_schema

    for work_type in work_schema()["$defs"]["type"]["enum"]:
        try:
            entry = work_to_csl_json(local_work(type=work_type))
        except ValueError as error:
            assert "CSL" in str(error)
        else:
            assert json_schema_errors(entry, "csl") is None, work_type


@pytest.mark.parametrize("field", ["author", "editor"])
@pytest.mark.parametrize(
    "name,expected",
    [
        (
            {"given": "John", "family": "Neumann", "non-dropping-particle": "von", "suffix": "Jr."},
            {"family": "von Neumann", "given": "John", "suffix": "Jr."},
        ),
        (
            {"given": "First", "family": "Last", "non-dropping-particle": "von", "suffix": "Jr"},
            {"family": "von Last", "given": "First", "suffix": "Jr"},
        ),
        (
            {"given": "First", "family": "Last", "suffix": "Jr., Ph.D."},
            {"family": "Last", "given": "First", "suffix": "Jr., Ph.D."},
        ),
        (
            {"given": "Juan", "family": "Cruz", "non-dropping-particle": "de la", "suffix": "III"},
            {"family": "de la Cruz", "given": "Juan", "suffix": "III"},
        ),
        (
            {"given": "Jean", "family": "La Fontaine", "dropping-particle": "de", "suffix": "Jr."},
            {"family": "La Fontaine", "given": "Jean de", "suffix": "Jr."},
        ),
    ],
)
def test_csl_name_particles_and_suffixes_preserve_credits(field, name, expected):
    content = {"id": "source", "type": "article-journal", "title": "Example", field: [name]}
    original = deepcopy(content)
    records, diagnostics = parse_bibliography_records(json.dumps(content), "csl-json")
    assert len(records) == 1 and not any(row["severity"] == "error" for row in diagnostics)
    original_work = deepcopy(records[0].work)
    assert work_to_csl_json(records[0].work)[field] == [expected]
    assert records[0].work == original_work
    assert content == original


@pytest.mark.parametrize("full_name", ["John Smithson Jr.", "John Smith Johnson", "Smith, John Jr."])
def test_edited_full_names_do_not_invent_suffixes(full_name):
    value = local_work(
        contributors=[
            {
                "type": "Person",
                "person": {"given_name": "John", "family_name": "Smith", "name": full_name},
                "roles": ["Author"],
            }
        ]
    )
    original = deepcopy(value)
    assert work_to_csl_json(value)["author"] == [{"family": "Smith", "given": "John"}]
    assert value == original


@pytest.mark.parametrize("field", ["author", "editor"])
@pytest.mark.parametrize("literal", ["Acme, Research and Development", "Alpha Beta", "Jane Smith"])
def test_csl_literal_names_remain_organizations_with_their_source_roles(field, literal):
    from inquiro.work import read_work, validate_work

    payload = {
        "id": "local",
        "type": "article-journal",
        "title": "Example",
        field: [{"literal": literal}],
    }
    original = deepcopy(payload)
    work = validate_work(read_work(payload, "csl"))
    assert work["contributors"] == [
        {
            "type": "Organization",
            "organization": {"name": literal},
            "roles": ["Author" if field == "author" else "Editor"],
        }
    ]
    assert work_to_csl_json(work)[field] == [{"literal": literal}]
    assert payload == original


@pytest.mark.parametrize(
    "resource_id,expected",
    [
        ("https://www.ncbi.nlm.nih.gov/pubmed/42", {("pmid", "42")}),
        ("https://www.ncbi.nlm.nih.gov/pmc/articles/PMC42/", {("pmcid", "PMC42")}),
        ("https://www.ncbi.nlm.nih.gov/books/42/", set()),
        ("https://pmc.ncbi.nlm.nih.gov/articles/PMC42/", {("pmcid", "PMC42")}),
        ("https://pmc.ncbi.nlm.nih.gov/not-an-article/42", set()),
    ],
)
def test_ncbi_work_url_matching_respects_the_resource_path(resource_id, expected):
    assert work_identifiers(local_work(id=resource_id)) == expected


def test_crossref_license_does_not_break_csl_or_mutate_the_work():
    from commonmeta.schema_utils import json_schema_errors
    from inquiro.work import read_work

    value = read_work(
        {
            "DOI": "10.1234/licensed",
            "type": "journal-article",
            "title": ["Licensed article"],
            "license": [{"URL": "https://creativecommons.org/licenses/by/4.0/"}],
        },
        "crossref",
    )
    original = deepcopy(value)
    entry = work_to_csl_json(value)
    assert json_schema_errors(entry, "csl") is None
    assert "copyright" not in entry
    assert "Licensed article" in render_citation(value, builtin_style_xml("apa"))
    assert (
        json.loads(export_bibliography_records([value], "csl-json"))[0]["title"]
        == "Licensed article"
    )
    assert value == original
    assert json.loads(export_bibliography_records([value], "commonmeta")) == [original]


def test_csl_export_disambiguates_shared_work_ids_for_citeproc_consumers():
    values = [
        local_work(id="https://doi.org/10.1234/shared", title=title) for title in ["Zebra", "Apple"]
    ]
    original = deepcopy(values)
    entries = json.loads(
        export_bibliography_records(values, "csl-json", citation_keys=["manual", "manual"])
    )
    assert [entry["id"] for entry in entries] == ["manual", "manuala"]
    before_rendering = deepcopy(entries)
    rendered = render_bibliography(entries, builtin_style_xml("apa"))
    assert len(rendered) == 2
    assert any("Zebra" in entry for entry in rendered)
    assert any("Apple" in entry for entry in rendered)
    assert entries == before_rendering
    assert [entry["citation-key"] for entry in entries] == ["manual", "manuala"]
    assert all(entry["DOI"] == "10.1234/shared" for entry in entries)
    assert values == original


@pytest.mark.parametrize("source_id", [0, 1, -1, 1.5])
def test_numeric_csl_ids_import_without_mutating_the_input(source_id):
    from inquiro.work import read_work

    value = {"id": source_id, "type": "article-journal", "title": "Numeric ID"}
    original = deepcopy(value)
    assert isinstance(read_work(value, "csl")["id"], str)
    records, diagnostics = parse_bibliography_records(
        json.dumps([value, value | {"id": "https://doi.org/10.1234/sibling", "title": "Sibling"}]),
        "csl-json",
    )
    assert [record.work["title"] for record in records] == ["Numeric ID", "Sibling"]
    assert records[0].work["id"].startswith("urn:uuid:")
    assert not any(row["severity"] == "error" for row in diagnostics)
    assert value == original


@pytest.mark.parametrize("local_id", ["Doe2024", "smith2024", 1, 0])
@pytest.mark.parametrize("doi", [None, "10.1000/example"])
def test_csl_local_ids_do_not_replace_or_invent_bibliographic_identifiers(local_id, doi):
    from inquiro.work import read_work

    payload = {
        "id": local_id,
        "type": "article-journal",
        "title": "Local CSL key",
        **({"DOI": doi} if doi else {}),
    }
    before = deepcopy(payload)
    work = read_work(payload, "csl")
    assert work_identifiers(work) == ({("doi", doi)} if doi else set())
    if doi:
        assert work["id"] == f"https://doi.org/{doi}"
    else:
        assert work["id"].startswith("urn:uuid:")
    assert payload == before


def test_csl_export_and_reimport_retains_explicit_doi_for_citation_keys():
    value = local_work(id="https://doi.org/10.1000/example")
    for key in ("Doe2024", "smith2024"):
        output = export_bibliography_records([value], "csl-json", citation_keys=[key])
        records, diagnostics = parse_bibliography_records(output, "csl-json")
        assert not any(row["severity"] == "error" for row in diagnostics)
        assert work_identifiers(records[0].work) == {("doi", "10.1000/example")}


@pytest.mark.parametrize(
    "endpoints,expected",
    [
        ([[2020, 1, 1], [2022, 5, 20]], None),
        ([[2020, 1, 1], [2020, 1, 20]], "2020-01"),
        ([[2020, 1, 1], [2020, 5, 20]], "2020"),
        ([[2020], [2020, 1, 20]], "2020"),
        ([[2020, 1], [2020, 1, 20]], "2020-01"),
    ],
)
def test_csl_ranges_retain_only_common_year_or_month(endpoints, expected):
    from inquiro.work import read_work

    payload = {
        "id": "https://doi.org/10.1000/range",
        "type": "article-journal",
        "title": "Date range",
        "issued": {"date-parts": endpoints},
    }
    before = deepcopy(payload)
    value = read_work(payload, "csl")
    assert value.get("date_published") == expected
    assert work_to_csl_json(value).get("issued") == (
        {"date-parts": [[int(part) for part in expected.split("-")]]} if expected else None
    )
    assert payload == before


@pytest.mark.parametrize("version", [None, "1.0", "2.0rc1"])
def test_software_csl_export_preserves_type_version_and_source(version):
    value = local_work(type="Software")
    if version is not None:
        value["version"] = version
    original = deepcopy(value)
    projected = work_to_csl_json(value)
    assert projected["type"] == "software"
    assert projected.get("version") == version
    assert not json_schema_errors(projected, "csl")
    exported = json.loads(
        export_bibliography_records([value], "csl-json", citation_keys=["Software2026"])
    )[0]
    assert exported["type"] == "software"
    assert exported.get("version") == version
    assert exported["id"] == exported["citation-key"] == "Software2026"
    assert not json_schema_errors(exported, "csl")
    assert json.loads(export_bibliography_records([value], "commonmeta")) == [value]
    assert value == original


def test_versioned_software_citation_renders_the_version():
    value = local_work(type="Software", title="Research Software", version="1.0")
    original = deepcopy(value)
    xml = """<style xmlns="http://purl.org/net/xbiblio/csl" version="1.0" class="in-text">
    <info><title>Software version</title><id>https://example.test/software-version</id>
    <updated>2026-10-20T00:00:00+00:00</updated></info>
    <citation><layout delimiter=" "><text variable="title"/><text variable="version"/></layout></citation></style>"""
    assert render_citation(value, xml) == "Research Software1.0"
    assert value == original


@pytest.mark.parametrize("output_format", ["text", "html"])
def test_citations_sanitize_temporary_rich_text_and_keep_stored_work(output_format):
    value = local_work(
        title='Research<script>alert(1)</script><i onclick="alert(2)">Safe title</i><img src=x onerror=alert(3)>',
    )
    original = deepcopy(value)
    result = render_citation(value, builtin_style_xml("apa"), output_format=output_format)
    assert "Research" in result and "Safe title" in result
    assert "script" not in result and "onclick" not in result and "onerror" not in result
    assert "alert(" not in result and "<img" not in result
    if output_format == "html":
        assert "<i>" in result
    else:
        assert "<i>" not in result
    assert value == original
    assert json.loads(export_bibliography_records([value], "commonmeta")) == [original]
