"""Versioned, syntactic clause identity. Keep in sync with web/formulakey.js."""
import re

# Match JS String.trim, including the BOM, when comparing raw trace text.
_SPACE = "\t\n\v\f\r \xa0\u1680\u2028\u2029\u202f\u205f\u3000\ufeff" + "".join(
    chr(i) for i in range(0x2000, 0x200B)
)
_HEADER = re.compile(r"(tcf|cnf|fof|thf|tff)[" + _SPACE + r"]*\(", re.ASCII | re.I)
_ROLES = frozenset("""
    axiom hypothesis definition assumption lemma theorem corollary conjecture
    negated_conjecture plain type fi_domain fi_functors fi_predicates unknown
    interpretation logic
""".split())
_END = {"(": ")", "[": "]", "{": "}"}


def body(formula: str) -> str:
    """Remove only a recognized annotation wrapper, preserving internal text."""
    src = formula.strip(_SPACE)
    match = _HEADER.match(src)
    if not match or not src.endswith("."):
        return src
    start = i = match.end()
    field, quote, result = 0, "", ""
    stack = []
    while i < len(src):
        c = src[i]
        if quote:
            if c == "\\":
                i += 1
            elif c == quote:
                quote = ""
        elif c in "'\"":
            quote = c
        elif c in _END:
            stack.append(_END[c])
        elif not stack and c in ",)":
            arg = src[start:i].strip(_SPACE)
            if not arg or field > 4 or (field == 1 and arg.lower() not in _ROLES):
                return src
            if field == 2:
                result = arg
            if c == ")":
                return result if result and src[i + 1:].strip(_SPACE) == "." else src
            field += 1
            start = i + 1
        elif c in ")]}" and (not stack or stack.pop() != c):
            return src
        i += 1
    return src


# Single-quoted symbols and double-quoted objects remain opaque. Restriction to
# printable ASCII in quotes also makes Python and JS sort the same signatures.
_TOKEN = re.compile(
    r"[ \t\n\r\v\f]+|[A-Za-z][A-Za-z_0-9]*|\$\$?[a-z][A-Za-z_0-9]*"
    r"|[+-]?(?:0|[1-9][0-9]*)(?:/[1-9][0-9]*|(?:\.[0-9]+)?[eE][+-]?[0-9]+|\.[0-9]+)?"
    r"|'(?:[ -&(-\[\]-~]|\\['\\])+'"
    r'|"(?:[ -!#-\[\]-~]|\\["\\])*"'
    r"|!=|[=~|(),!\[\]:]"
)


class _Unsupported(Exception):
    pass


class _Limit(Exception):
    pass


def _variable(token):
    return bool(token) and "A" <= token[0] <= "Z"


def _parse(src):
    # Count UTF-16 units for parity with JS even in unsupported input.
    if len(src) > 16384 or (len(src) > 8192 and len(src.encode("utf-16-le", "surrogatepass")) > 32768):
        raise _Limit
    tokens = []
    i = 0
    while i < len(src):
        match = _TOKEN.match(src, i)
        if not match:
            raise _Unsupported
        i = match.end()
        token = match.group()
        if not token[0].isspace():
            tokens.append(token)
            if len(tokens) > 2048:
                raise _Limit

    pos = 0
    tokens.append("")  # sentinel
    literals, used = [], set()

    def take(token):
        nonlocal pos
        if tokens[pos] != token:
            return False
        pos += 1
        return True

    def expect(token):
        if not take(token):
            raise _Unsupported

    def term(depth):
        nonlocal pos
        if depth > 64:
            raise _Limit
        name = tokens[pos]
        if not name:
            raise _Unsupported
        pos += 1
        if _variable(name):
            used.add(name)
            return False
        if name[0] in '"0123456789+-':
            return False
        if not ("a" <= name[0] <= "z" or name[0] in "'$"):
            raise _Unsupported
        if take("("):
            term(depth + 1)
            while take(","):
                term(depth + 1)
            expect(")")
        return True

    def part(depth, negative=False):
        if depth > 64:
            raise _Limit
        if not negative:
            negative = take("~")
        if take("("):
            part(depth + 1, negative)
            while not negative and take("|"):
                part(depth + 1)
            expect(")")
            return
        start = pos
        atom = term(depth)
        if take("=") or take("!="):
            term(depth)
        elif not atom:
            raise _Unsupported
        symbols = tokens[start:pos]
        shape = ("~" if negative else "") + "".join("@" if _variable(t) else t for t in symbols)
        literals.append((shape, tuple(t for t in symbols if _variable(t))))
        if len(literals) > 96:
            raise _Limit

    # TCF's explicitly universally quantified, default-sort variables have
    # the same scope as implicit CNF variables only when bound over the clause.
    declared = set()
    if take("!"):
        expect("[")
        while True:
            name = tokens[pos]
            if not _variable(name) or name in declared:
                raise _Unsupported
            declared.add(name)
            pos += 1
            if take(":"):
                expect("$i")
            if not take(","):
                break
        expect("]")
        expect(":")
    part(0)
    while not declared and take("|"):
        part(0)
    if tokens[pos] or (declared and declared != used):
        raise _Unsupported
    return literals


def _canonical(literals):
    """Sort by variable-free shape, then enumerate only tied minimal prefixes.

    Every possible literal order within a shape has a unique first-use
    numbering. Keeping all prefix ties preserves variable sharing even in
    symmetric clauses. Budget exhaustion discards the whole partial result.
    """
    groups = {}
    for shape, names in literals:
        groups.setdefault(shape, []).append(names)
    ordered = sorted(groups.items())
    budget = 32768

    def visit(index, pending, mapping):
        nonlocal budget
        if not pending:
            if index == len(ordered):
                return ""
            shape, pending = ordered[index]
            index += 1
            prefix = f"{len(shape)}:{shape}:"
        else:
            prefix = ""
        best, alternatives, seen = None, [], set()
        for i, names in enumerate(pending):
            budget -= 1 + len(names) + len(mapping)
            if budget < 0:
                raise _Limit
            if names in seen:
                continue
            seen.add(names)
            assigned = mapping.copy()
            label = ",".join(str(assigned.setdefault(name, len(assigned))) for name in names)
            if best is None or label < best:
                best, alternatives = label, []
            if label == best:
                alternatives.append((i, assigned))
        suffix = min(visit(index, pending[:i] + pending[i + 1:], assigned)
                     for i, assigned in alternatives)
        return prefix + best + ";" + suffix

    return "cnf1:" + visit(0, [], {})


def analyze(formula: str, mode: str = "exact") -> dict:
    """Return a key plus coverage information. No logical equivalence claims."""
    text = body(formula)
    if mode == "exact":
        return {"key": text, "normalized": False, "reason": "exact"}
    if mode != "structure":
        raise ValueError("mode must be 'exact' or 'structure'")
    header = _HEADER.match(formula.strip(_SPACE))
    try:
        if header and (header[1].lower() not in {"cnf", "tcf"} or text == formula.strip(_SPACE)):
            raise _Unsupported
        result = _canonical(_parse(text))
        return {"key": result, "normalized": True, "reason": "cnf"}
    except (_Limit, _Unsupported) as error:
        return {"key": "text:" + text, "normalized": False,
                "reason": "limit" if isinstance(error, _Limit) else "unsupported"}


def key(formula: str, mode: str = "exact") -> str:
    """Return the exact body or a conservative structural comparison key."""
    return body(formula) if mode == "exact" else analyze(formula, mode)["key"]
