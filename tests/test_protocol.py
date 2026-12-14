"""v1 contract shared with the installed Schema and the real browser importer."""
import io
import json
from pathlib import Path
import unittest

from prooftrace.protocol import SCHEMA, convert, event_schema, validated

ROOT = Path(__file__).resolve().parents[1]


def cases():
    """An event failure must also fail the schema. Run failures need stream state."""
    data = json.loads((ROOT / "tests/protocol_cases.json").read_text(encoding="utf-8"))
    base = data["base"]
    yield "v1", "ok", base
    for name, kind, index, fields in data["patch"]:
        rows = base.copy()
        rows[index] = {**rows[index], **fields}
        yield name, kind, rows
    for name, kind, order in data["order"]:
        yield name, kind, [base[i] for i in order]
    definitions = event_schema()["$defs"]
    for row in (base[0], base[1], base[3], base[4]):
        for key in definitions[row["type"]]["required"]:
            rows = base.copy()
            rows[base.index(row)] = {k: v for k, v in row.items() if k != key}
            yield f"missing-{row['type']}-{key}", "event", rows


def inputs(rows):
    yield "jsonl", "\ufeff" + "\r\n".join(map(json.dumps, rows)) + "\r\n"
    yield "json", json.dumps(rows, indent=2)


def parse(source):
    return list(validated(convert("auto", io.StringIO(source), "Test")))


class ProtocolCases(unittest.TestCase):
    def test_schema_is_bundled_and_fresh(self):
        source = ROOT / "schema/event.schema.json"
        self.assertEqual(source.read_bytes(), (ROOT / "prooftrace/event.schema.json").read_bytes())
        schema = event_schema()
        self.assertEqual(schema["properties"]["schema"]["const"], SCHEMA)
        schema.clear()
        self.assertEqual(event_schema(), json.loads(source.read_bytes()))

    def test_v1_streams(self):
        for name, kind, rows in cases():
            for fmt, source in inputs(rows):
                with self.subTest(name=name, fmt=fmt):
                    if kind == "ok":
                        self.assertEqual(parse(source), rows)
                    else:
                        with self.assertRaises(ValueError):
                            parse(source)

    def test_graph_cannot_downgrade_unrecognized_version(self):
        for prefix in ["", '"type":"start",']:
            with self.assertRaises(ValueError):
                parse('{' + prefix + '"schema":"prooftrace/v2","nodes":[{"id":"a","formula":"p"}]}')

    def test_typed_error_for_extreme_integer(self):
        _, _, rows = next(cases())
        custom = [*rows[:-1], dict(rows[-1], at_ms=10**500)]
        with self.assertRaisesRegex(ValueError, "at_ms"):
            list(validated(custom))


if __name__ == "__main__":
    unittest.main()
