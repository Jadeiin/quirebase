"""Independent desired-behavior checks for the 0.311 upgrade audit.

Only upstream APIs are imported. Strict xfails record reproduced defects;
an unexpected pass requires reviewing and removing its application workaround.
"""

from __future__ import annotations

import json
from copy import deepcopy

import pytest
from commonmeta import Metadata, MetadataList
from commonmeta.author_utils import authors_as_string
from commonmeta.readers.crossref_reader import read_crossref
from commonmeta.readers.csl_reader import read_csl
from commonmeta.readers.openalex_reader import read_openalex
from commonmeta.utils import to_csl
from commonmeta.writers.bibtex_writer import write_bibtex_item
from commonmeta.writers.csl_writer import write_csl

pytestmark = pytest.mark.xfail(strict=True, reason="Unresolved in commonmeta-py 0.311")


def work(**fields):
    return {
        "id": "urn:uuid:9ed5581a-ae94-4209-9a4e-4fb9bb80265d",
        "type": "JournalArticle",
        **fields,
    }


def metadata(**fields):
    return Metadata(work(**fields), via="commonmeta", no_network=True)


@pytest.mark.parametrize("literal", ["Alpha Beta", "Jane Smith"])
def test_csl_literal_is_an_explicit_organization(literal):
    result = read_csl({
        "id": "https://example.org/work",
        "type": "book",
        "author": [{"literal": literal}],
    })
    assert result["contributors"][0]["type"] == "Organization"


def test_csl_particles_and_suffix_are_preserved():
    result = read_csl({
        "id": "https://example.org/work",
        "type": "book",
        "author": [
            {
                "family": "Last",
                "given": "First",
                "non-dropping-particle": "von",
                "suffix": "Jr.",
            }
        ],
    })
    person = result["contributors"][0]["person"]
    assert person["family_name"] == "von Last"
    assert person["name"] == "First von Last Jr."


def test_csl_editor_keeps_its_role():
    result = read_csl({
        "id": "https://example.org/work",
        "type": "book",
        "editor": [{"family": "Editor"}],
    })
    assert result["contributors"][0]["roles"] == ["Editor"]


@pytest.mark.parametrize("kind", ["article-magazine", "article-newspaper"])
def test_csl_types_do_not_silently_become_preprints(kind):
    assert read_csl({"id": "https://example.org/work", "type": kind})["type"] != "Preprint"


def test_csl_reader_does_not_mutate_supplied_names():
    payload = {"id": "https://example.org/work", "type": "book", "author": [{"family": "Smith"}]}
    original = deepcopy(payload)
    read_csl(payload)
    assert payload == original


def test_crossref_missing_link_mime_type_is_optional():
    assert read_crossref({"DOI": "10.1234/test", "link": [{"URL": "https://example.org/a.pdf"}]})[
        "files"
    ]


def test_crossref_empty_license_is_optional():
    assert read_crossref({"DOI": "10.1234/test", "license": []})["license"] is None


def test_crossref_doi_retains_unicode_and_escapes_the_uri():
    assert read_crossref({"DOI": "10.1234/Über"})["id"] == "https://doi.org/10.1234/%C3%9Cber"


def test_openalex_uses_the_credited_byline():
    result = read_openalex({
        "id": "https://openalex.org/W123",
        "authorships": [
            {
                "raw_author_name": "Jane Byline",
                "author": {"display_name": "Alex Profile"},
            }
        ],
    })
    assert result["contributors"][0]["person"]["family_name"] == "Byline"


def test_openalex_keeps_long_secondary_doi_prefixes():
    result = read_openalex({
        "id": "https://openalex.org/W123",
        "ids": {"doi": "https://doi.org/10.123456/test"},
    })
    assert {"identifier_type": "DOI", "identifier": "https://doi.org/10.123456/test"} in (
        result["identifiers"] or []
    )


def test_writers_find_the_work_doi_in_identifiers():
    result = write_csl(
        metadata(identifiers=[{"identifier_type": "DOI", "identifier": "10.1234/test"}])
    )
    assert result["DOI"] == "10.1234/test"


def test_bibtex_container_title_does_not_require_a_discriminator():
    assert write_bibtex_item(metadata(container={"title": "Journal"}))["journal"] == "Journal"


def test_writers_select_the_active_contributor_entity():
    credits = [
        {
            "type": "Organization",
            "organization": {"name": "Council"},
            "person": {"family_name": "Inactive"},
            "roles": ["Author"],
        }
    ]
    assert authors_as_string(credits) == "Council"


def test_writers_keep_name_only_people():
    assert (
        authors_as_string([
            {"type": "Person", "person": {"name": "Ada Lovelace"}, "roles": ["Author"]}
        ])
        == "Ada Lovelace"
    )


def test_text_writers_keep_given_only_people():
    assert (
        authors_as_string([
            {"type": "Person", "person": {"given_name": "Ada"}, "roles": ["Author"]}
        ])
        == "Ada"
    )


def test_csl_names_keep_suffixes():
    assert (
        to_csl([
            {
                "type": "Person",
                "person": {"name": "John Smith Jr.", "given_name": "John", "family_name": "Smith"},
                "roles": ["Author"],
            }
        ])[0]["suffix"]
        == "Jr."
    )


@pytest.mark.parametrize("file_format", ["csl", "bibtex", "ris"])
def test_writers_emit_raw_doi_fields(file_format):
    value = metadata(id="https://doi.org/10.1234/%C3%9Cber").write(to=file_format)
    text = value.decode() if isinstance(value, bytes) else value
    assert "10.1234/Über" in text


def test_csl_license_does_not_add_an_unsupported_property():
    assert "copyright" not in write_csl(metadata(license={"id": "CC-BY-4.0"}))


def test_csl_writer_separates_editor_roles():
    result = write_csl(
        metadata(
            contributors=[
                {"type": "Person", "person": {"family_name": "Editor"}, "roles": ["Editor"]}
            ]
        )
    )
    assert "author" not in result and result["editor"] == [{"family": "Editor"}]


@pytest.mark.parametrize("file_format,expected", [("bibtex", "editor ="), ("ris", "ED  -")])
def test_text_writers_separate_editor_roles(file_format, expected):
    value = metadata(
        contributors=[{"type": "Person", "person": {"family_name": "Editor"}, "roles": ["Editor"]}]
    ).write(to=file_format)
    assert expected in value.decode()


def test_bibtex_preserves_literal_organization_groups():
    value = metadata(
        contributors=[
            {"type": "Organization", "organization": {"name": "Acme and Co"}, "roles": ["Author"]}
        ]
    ).write(to="bibtex")
    assert "author = {{Acme and Co}}" in value.decode()


def test_bibtex_projects_rich_text_before_serialization():
    assert (
        write_bibtex_item(metadata(title="A <i>great</i> result"))["title"]
        == r"A \textit{great} result"
    )


def test_ris_projects_rich_multiline_text_to_a_single_plaintext_field():
    assert (
        "T1  - Great result"
        in metadata(title="<i>Great</i>\nresult").write(to="ris").decode().splitlines()
    )


def test_upstream_bibtex_batch_writer_preserves_input_order():
    values = [work(id=f"https://example.org/{key}", title=key) for key in ["z", "a"]]
    output = (
        MetadataList(json.dumps(values), via="commonmeta", no_network=True)
        .write(to="bibtex")
        .decode()
    )
    assert output.index("title = {z}") < output.index("title = {a}")
