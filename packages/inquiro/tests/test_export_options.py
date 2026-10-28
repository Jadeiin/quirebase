from __future__ import annotations

import json
import unicodedata
from copy import deepcopy

import pytest
from inquiro.bibliography import (
    BibliographyExportOptions,
    InvalidExportOptions,
    export_bibliography_records,
)


def work(*, has_doi=True, **fields):
    return {
        "id": "https://doi.org/10.1000/options"
        if has_doi
        else "urn:uuid:00000000-0000-4000-8000-000000000001",
        "type": "JournalArticle",
        "title": "Research",
        "description": "Abstract",
        "url": "https://example.org/article",
        **fields,
    }


@pytest.mark.parametrize(
    "keys,expected",
    [
        (
            ["Café", "Cafe\u0301a", "cafe\u0301", "CAFÉ"],
            ["Café", "Cafe\u0301a", "cafe\u0301b", "CAFÉc"],
        ),
        (
            ["Key", "\uff2b\uff45\uff59a", "\uff4b\uff45\uff59", "KEY"],
            ["Key", "\uff2b\uff45\uff59a", "\uff4b\uff45\uff59b", "KEYc"],
        ),
    ],
)
def test_normalization_equivalent_keys_receive_distinct_export_suffixes(keys, expected):
    values = [work(title=f"Record {index}") for index in range(len(keys))]
    original = deepcopy(values)
    original_keys = keys[:]
    entries = json.loads(export_bibliography_records(values, "csl-json", citation_keys=keys))
    assert [entry["id"] for entry in entries] == expected
    assert [entry["citation-key"] for entry in entries] == expected
    assert len({unicodedata.normalize("NFKC", entry["id"]).casefold() for entry in entries}) == len(
        keys
    )
    assert values == original and keys == original_keys


@pytest.mark.parametrize("has_doi", [False, True])
@pytest.mark.parametrize("doi_policy", ["include", "omit"])
@pytest.mark.parametrize("url_policy", ["include", "omit", "omit_when_doi"])
def test_identifier_display_policies_preserve_work_identity(has_doi, doi_policy, url_policy):
    value = work(has_doi=has_doi)
    before = deepcopy(value)
    entry = json.loads(
        export_bibliography_records(
            [value],
            "csl-json",
            citation_keys=["Stable"],
            options=BibliographyExportOptions(doi_policy=doi_policy, url_policy=url_policy),
        )
    )[0]
    assert entry["id"] == entry["citation-key"] == "Stable"
    assert bool(entry.get("DOI")) == (has_doi and doi_policy == "include")
    assert bool(entry.get("URL")) == (
        url_policy == "include" or (url_policy == "omit_when_doi" and not has_doi)
    )
    assert value == before


@pytest.mark.parametrize(
    "direction,expected", [("asc", ["Apple", "Zebra"]), ("desc", ["Zebra", "Apple"])]
)
@pytest.mark.parametrize("file_format", ["csl-json", "commonmeta"])
def test_author_sorting_keeps_resolved_keys_attached(direction, expected, file_format):
    values = [
        work(
            title="Zebra",
            contributors=[
                {
                    "type": "Person",
                    "person": {"family_name": "Zebra", "given_name": "Ada"},
                    "roles": ["Author"],
                }
            ],
        ),
        work(
            title="Apple",
            contributors=[
                {
                    "type": "Organization",
                    "organization": {"name": "Apple Council"},
                    "roles": ["Author"],
                }
            ],
        ),
    ]
    entries = json.loads(
        export_bibliography_records(
            values,
            file_format,
            citation_keys=["zebra", "apple"],
            options=BibliographyExportOptions(sort_by="author", sort_direction=direction),
        )
    )
    assert [entry["title"] for entry in entries] == expected
    if file_format == "csl-json":
        assert [entry["id"] for entry in entries] == [title.lower() for title in expected]
        assert [entry["citation-key"] for entry in entries] == [entry["id"] for entry in entries]


@pytest.mark.parametrize(
    "direction,expected",
    [("asc", ["Apple", "Zebra", "Zebra"]), ("desc", ["Zebra", "Zebra", "Apple"])],
)
def test_keys_are_allocated_before_sorting_and_ties_keep_input_order(direction, expected):
    values = [work(title=title) for title in ["Zebra", "Apple", "Zebra"]]
    entries = json.loads(
        export_bibliography_records(
            values,
            "csl-json",
            citation_keys=["key", "KEY", "Key"],
            options=BibliographyExportOptions(sort_by="title", sort_direction=direction),
        )
    )
    assert [entry["title"] for entry in entries] == expected
    expected_keys = ["KEYa", "key", "Keyb"] if direction == "asc" else ["key", "Keyb", "KEYa"]
    assert [entry["citation-key"] for entry in entries] == expected_keys


@pytest.mark.parametrize("file_format", ["csl-json", "commonmeta"])
@pytest.mark.parametrize(
    "direction,expected",
    [
        (
            "asc",
            ["Earlier", "Year", "Month", "Late time", "Date", "Early time", "Future"],
        ),
        (
            "desc",
            ["Future", "Late time", "Date", "Early time", "Month", "Year", "Earlier"],
        ),
    ],
)
def test_published_sort_uses_calendar_precision_with_missing_last(file_format, direction, expected):
    dates = [
        ("Missing first", None),
        ("Late time", "2024-10-20T23:45:00-12:00"),
        ("Month", "2024-10"),
        ("Year", "2024"),
        ("Date", "2024-10-20"),
        ("Early time", "2024-10-20T00:15:00+14:00"),
        ("Earlier", "2023-12-31"),
        ("Future", "2025"),
        ("Missing last", None),
    ]
    values = [
        work(title=title, **({"date_published": date} if date else {})) for title, date in dates
    ]
    original = deepcopy(values)
    entries = json.loads(
        export_bibliography_records(
            values,
            file_format,
            options=BibliographyExportOptions(sort_by="published", sort_direction=direction),
        )
    )
    assert [entry["title"] for entry in entries] == [*expected, "Missing first", "Missing last"]
    if file_format == "commonmeta":
        by_title = {value["title"]: value for value in original}
        assert all(entry == by_title[entry["title"]] for entry in entries)
    assert values == original


@pytest.mark.parametrize("sort_by", ["title", "publication", "author"])
@pytest.mark.parametrize(
    "direction,expected", [("asc", [1, 2, 4, 0, 3]), ("desc", [3, 0, 2, 4, 1])]
)
def test_text_sorts_compare_original_binary_values_with_stable_ties(sort_by, direction, expected):
    values = []
    for index, text in enumerate(["alpha", "<i>Zulu</i>", "Alpha", "Éclair", "Alpha"]):
        fields = {"id": f"urn:sort:{index}"}
        if sort_by == "title":
            fields["title"] = text
        elif sort_by == "publication":
            fields["container"] = {"title": text}
        else:
            fields["contributors"] = [
                {"type": "Person", "person": {"family_name": text}, "roles": ["Author"]}
            ]
        values.append(work(**fields))
    original = deepcopy(values)
    entries = json.loads(
        export_bibliography_records(
            values,
            "commonmeta",
            options=BibliographyExportOptions(sort_by=sort_by, sort_direction=direction),
        )
    )
    assert [entry["id"] for entry in entries] == [f"urn:sort:{index}" for index in expected]
    assert values == original


@pytest.mark.parametrize("direction", ["asc", "desc"])
def test_publication_sort_keeps_absent_and_empty_titles_last(direction):
    values = [
        work(title="Missing"),
        work(title="Zulu", container={"title": "Zulu"}),
        work(title="Empty", container={"title": ""}),
        work(title="Alpha", container={"title": "Alpha"}),
        work(title="Untitled container", container={"type": "Journal"}),
    ]
    entries = json.loads(
        export_bibliography_records(
            values,
            "commonmeta",
            options=BibliographyExportOptions(sort_by="publication", sort_direction=direction),
        )
    )
    known = ["Alpha", "Zulu"] if direction == "asc" else ["Zulu", "Alpha"]
    assert [entry["title"] for entry in entries] == [
        *known,
        "Missing",
        "Empty",
        "Untitled container",
    ]


@pytest.mark.parametrize("direction", ["asc", "desc"])
def test_author_sort_uses_first_named_author_then_editor_and_active_entity(direction):
    def person(role="Author", **names):
        return {"type": "Person", "person": names, "roles": [role]}

    def organization(name, role="Author"):
        return {"type": "Organization", "organization": {"name": name}, "roles": [role]}

    rows = {
        "Family": [
            person("Editor", family_name="0 Earlier editor"),
            person(family_name="Alpha", name="Zulu full name", given_name="Zulu given")
            | {"organization": {"name": "0 Inactive organization"}},
        ],
        "Full": [person(family_name="", name="Beta full name", given_name="Zulu given")],
        "Given": [person(given_name="Charlie")],
        "Organization": [
            organization("Delta Council") | {"person": {"family_name": "0 Inactive person"}}
        ],
        "Later author": [
            person("Editor", family_name="0 Earlier editor"),
            person(name=" "),
            person(family_name="Echo"),
            person(family_name="0 Later author"),
        ],
        "First editor": [
            person(name=""),
            person("Editor", family_name="Foxtrot"),
            organization("0 Later editor", "Editor"),
        ],
        "Blank family": [
            person(family_name=" ", name="0 Independently edited name"),
            person("Editor", family_name="Golf"),
        ],
        "First named": [
            person(name=""),
            person(family_name="Hotel"),
            person(family_name="0 Later"),
        ],
    }
    values = [
        work(title="Missing first"),
        *[work(title=title, contributors=rows[title]) for title in reversed(rows)],
        work(title="Missing last"),
    ]
    original = deepcopy(values)
    entries = json.loads(
        export_bibliography_records(
            values,
            "commonmeta",
            options=BibliographyExportOptions(sort_by="author", sort_direction=direction),
        )
    )
    known = list(rows) if direction == "asc" else list(reversed(rows))
    assert [entry["title"] for entry in entries] == [*known, "Missing first", "Missing last"]
    assert values == original


@pytest.mark.parametrize("file_format", ["csl-json", "csl"])
def test_exclusions_use_case_insensitive_csl_names_and_support_style_projection(file_format):
    options = BibliographyExportOptions(excluded_fields=("ABSTRACT", "url"))
    assert options.validated(file_format=file_format) is options
    value = work()
    before = deepcopy(value)
    entry = json.loads(export_bibliography_records([value], "csl-json", options=options))[0]
    assert "abstract" not in entry and "URL" not in entry
    assert entry["id"] == entry["citation-key"] and entry["type"] == "article-journal"
    assert value == before


@pytest.mark.parametrize("field", ["ID", "type", "Citation-Key", "year", "ENTRYTYPE", "bad field"])
def test_identity_fields_and_non_csl_exclusions_are_explicit_errors(field):
    with pytest.raises(ValueError):
        export_bibliography_records(
            [work()], "csl-json", options=BibliographyExportOptions(excluded_fields=(field,))
        )


@pytest.mark.parametrize(
    "fields",
    [
        {"include_abstract": False},
        {"doi_policy": "omit"},
        {"url_policy": "omit"},
        {"url_policy": "omit_when_doi"},
        {"excluded_fields": ("abstract",)},
    ],
)
def test_commonmeta_rejects_content_trimming_instead_of_ignoring_it(fields):
    with pytest.raises(ValueError, match="complete Work"):
        export_bibliography_records(
            [work()], "commonmeta", options=BibliographyExportOptions(**fields)
        )


def test_commonmeta_sorting_preserves_complete_work_snapshots():
    values = [work(title="Apple"), work(title="Zebra")]
    original = deepcopy(values)
    output = export_bibliography_records(
        values,
        "commonmeta",
        options=BibliographyExportOptions(sort_by="title", sort_direction="desc"),
    )
    assert json.loads(output) == list(reversed(values))
    assert values == original


@pytest.mark.parametrize(
    "fields",
    [
        {"doi_policy": "invalid"},
        {"url_policy": "invalid"},
        {"sort_by": "invalid"},
        {"sort_by": "year"},
        {"sort_direction": "invalid"},
        {"excluded_fields": ("bad field",)},
    ],
)
def test_invalid_export_preferences_fail_before_writing(fields):
    with pytest.raises(ValueError):
        export_bibliography_records(
            [work()], "csl-json", options=BibliographyExportOptions(**fields)
        )


@pytest.mark.parametrize("file_format", ["bibtex", "ris", "biblatex"])
def test_python_exports_require_neutral_formats(file_format):
    with pytest.raises(ValueError, match="supported formats: csl-json, commonmeta"):
        export_bibliography_records([work()], file_format)


def test_empty_explicit_citation_key_list_is_not_treated_as_missing():
    with pytest.raises(ValueError, match="count"):
        export_bibliography_records([work()], "csl-json", citation_keys=[])


@pytest.mark.parametrize(
    "fields",
    [
        {"include_abstract": 1},
        {"include_abstract": "false"},
        {"citation_key_force_ascii": "false"},
        {"citation_key_force_ascii": None},
        {"doi_policy": []},
        {"url_policy": None},
        {"sort_by": []},
        {"sort_direction": None},
        {"excluded_fields": "title"},
        {"excluded_fields": ["title"]},
        {"excluded_fields": (1,)},
        {"citation_key_formula": 123},
    ],
)
def test_direct_python_options_reject_invalid_shapes(fields):
    with pytest.raises(InvalidExportOptions):
        BibliographyExportOptions(**fields).validated()


def test_input_order_ignores_descending_without_reversing_equal_rows():
    values = [work(title="Zebra"), work(title="Apple")]
    entries = json.loads(
        export_bibliography_records(
            values, "csl-json", options=BibliographyExportOptions(sort_direction="desc")
        )
    )
    assert [entry["title"] for entry in entries] == ["Zebra", "Apple"]


@pytest.mark.parametrize(
    "arguments",
    [
        ["--format", "bibtex"],
        ["--format", "ris"],
        ["--preserve-case"],
        ["--encoding", "latex"],
        ["--sort-by", "year"],
    ],
)
def test_python_cli_does_not_retain_removed_writer_flags(arguments):
    from inquiro.cli import _parser

    with pytest.raises(SystemExit) as error:
        _parser().parse_args(["lookup", "10.1234/example", *arguments])
    assert error.value.code == 2


@pytest.mark.parametrize(
    "sort_by", ["input", "citation_key", "title", "published", "publication", "author"]
)
def test_python_cli_accepts_neutral_sort_fields(sort_by):
    from inquiro.cli import _parser

    parsed = _parser().parse_args(["lookup", "10.1234/example", "--sort-by", sort_by])
    assert parsed.sort_by == sort_by
