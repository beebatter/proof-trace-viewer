# Clause matching · 子句匹配

[中文](#中文) · [English](#english)

## 中文

双轨分析和 Python SDK 采用相同的匹配规则。请记录所选模式和回退次数。匹配结果描述**公式的写法**，不能确认两次运行条件相同，也不能证明逻辑等价、推导过程相同或某项干预有效。

| 模式 | 匹配条件 |
| --- | --- |
| `exact` 默认 | 去掉首尾空白。若识别到完整 TPTP 注解，提取第三个参数。内部空白、变量名、文字顺序都保留。 |
| `structure` | 在支持的子句内忽略无关空白、析取中的文字顺序和变量的一一重命名。保留正负号、函数与常量、参数顺序、等式方向、重复次数以及变量共享。 |

例如，`p(X) | q(X)` 与 `q(A) | p(A)` 结构相同，和 `q(A) | p(B)` 结构不同。若研究者关心证明器如何排序文字，请同时检查原文。

**支持范围**包括按 TPTP 约定书写的无包装一阶子句、`cnf`，以及简单的 `tcf`。大写字母开头的未加引号词在项位置表示变量。允许一个覆盖全句的全称量词，变量须全部绑定且均有使用，类型限默认个体类型 `$i`。接受嵌套项、简单等式及不等式、ASCII 引号词和常见数值文本。数值保留原写法。其他语法应保留默认模式，尤其是把大写字母解释为常量的格式。

超出解析范围的输入按正文原文匹配，使用独立的键前缀，避免与成功规范化的子句混淆。对称性很强、过深或过大的输入可能触发资源限制。此时丢弃全部局部结果。下方接口可区分语法未覆盖和资源限制。

## English

Use `exact` to retain internal whitespace, variable names and literal order after removing surrounding whitespace and a recognized TPTP annotation. Use `structure` to identify permutations of a disjunction and bijective variable renamings in supported clauses. Polarity, argument order, equality orientation, variable sharing, repeated literals and quoted or numerical spelling remain significant.

The parser accepts bare clauses following TPTP naming conventions, CNF and simple TCF. Unquoted uppercase term identifiers are variables. A single universal prefix may bind the whole clause, with all and only the variables used, of default sort `$i`. Other quantifiers, sorts, higher-order syntax and other annotated languages fall back to the exact body in a separate key namespace. For non-TPTP naming conventions, prefer exact mode. Formula identity alone says nothing about the validity of an inference, experimental controls or the causal effect of an intervention.

```python
from prooftrace.formulakey import analyze, key

left = "cnf(a,plain, (p(X) | q(X)))."
right = "q(A) | p(A)"
assert key(left) != key(right)
assert key(left, "structure") == key(right, "structure")
assert key(left, "structure") != key("q(A) | p(B)", "structure")
assert analyze("?[X]:p(X)", "structure")["reason"] == "unsupported"
```

The browser exposes `ProofTraceFormula.body`, `.key` and `.analyze` with the same semantics. The analysis returns `key`, `normalized` and `reason`. Only `cnf` means structural normalization succeeded. The other reasons are `exact`, `unsupported` and `limit`. Compare keys only within a single mode and key version. Preserve the original formula for display, inspection and reanalysis.

### Algorithm and limits

The `cnf1` algorithm groups literals by shape, assigns variable indices at first occurrence and searches all ties at each minimal label. This distinguishes symmetric repeated predicates that share variables in different ways. If any search exceeds the budget, the whole clause falls back to text. Internal limits apply per body, with 16,384 UTF-16 units, 2,048 tokens, nesting depth 64, 96 literals and 32,768 work units for tied ordering. Every candidate costs one unit plus the number of variable occurrences in the literal and the size of the current variable map. There is no wall-clock cutoff.

[Python tests](../tests/test_formulakey.py) include a brute-force graph isomorphism oracle and check JavaScript parity when Node is available. [Browser key tests](../tests/formulakey.test.js) also run directly with Node.

### Measuring retained keys

From a source checkout, pipe any newline-delimited Proof Trace into the following optional Node probe. It keeps a key per node and a set-like map of distinct keys. The numbers describe this isolated process after an explicit garbage collection. They do not measure browser memory or the full viewer.

```sh
node --expose-gc -e '
const api = require("./prooftrace/web/formulakey.js")
const input = require("node:readline").createInterface({input:process.stdin})
const keys = [], index = new Map()
input.on("line", line => {
  if (!line.trim()) return
  const e = JSON.parse(line)
  if (e.type !== "node") return
  const k = api.key(e.formula, "structure")
  keys.push(k)
  index.set(k, 0)
})
input.on("close", () => {
  global.gc()
  console.log(keys.length, index.size, process.memoryUsage())
})
' < examples/path-iprover.jsonl
```
