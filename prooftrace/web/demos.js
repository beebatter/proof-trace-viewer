window.PROOF_DEMOS = {
  "vampire": [
    {
      "type": "start",
      "schema": "prooftrace/v1",
      "prover": "Vampire",
      "problem": "Garden path",
      "mode": "search",
      "selection": "activation"
    },
    {
      "type": "node",
      "id": "1",
      "formula": "rain(garden)",
      "rule": "input(axiom)",
      "parents": [],
      "role": "input"
    },
    {
      "type": "node",
      "id": "2",
      "formula": "~rain(X0) | wet(path(X0))",
      "rule": "input(axiom)",
      "parents": [],
      "role": "input"
    },
    {
      "type": "node",
      "id": "3",
      "formula": "~wet(X0) | slippery(X0)",
      "rule": "input(axiom)",
      "parents": [],
      "role": "input"
    },
    {
      "type": "node",
      "id": "4",
      "formula": "~slippery(path(garden))",
      "rule": "input(negated conjecture)",
      "parents": [],
      "role": "goal"
    },
    {
      "type": "select",
      "id": "4",
      "step": 1
    },
    {
      "type": "select",
      "id": "1",
      "step": 2
    },
    {
      "type": "select",
      "id": "3",
      "step": 3
    },
    {
      "type": "select",
      "id": "2",
      "step": 4,
      "formula": "wet(path(X0)) | ~rain(X0)"
    },
    {
      "type": "node",
      "id": "5",
      "formula": "~rain(X0) | slippery(path(X0))",
      "rule": "resolution",
      "parents": [
        "2",
        "3"
      ],
      "role": "derived"
    },
    {
      "type": "select",
      "id": "5",
      "step": 5,
      "formula": "slippery(path(X0)) | ~rain(X0)"
    },
    {
      "type": "node",
      "id": "6",
      "formula": "~rain(garden)",
      "rule": "resolution",
      "parents": [
        "5",
        "4"
      ],
      "role": "derived"
    },
    {
      "type": "node",
      "id": "7",
      "formula": "$false",
      "rule": "forward subsumption resolution",
      "parents": [
        "6",
        "1"
      ],
      "role": "contradiction"
    },
    {
      "type": "finish",
      "status": "unsatisfiable",
      "detail": "SZS Unsatisfiable. Solver-reported refutation.",
      "root": "7"
    }
  ],
  "iprover": [
    {
      "type": "start",
      "schema": "prooftrace/v1",
      "prover": "iProver",
      "problem": "Garden path",
      "mode": "search",
      "selection": "given"
    },
    {
      "type": "node",
      "id": "c_49",
      "parents": [],
      "formula": "tcf(c_49,plain, (rain(garden)),file('redacted', rain)).",
      "rule": "file",
      "role": "input",
      "at_ms": 9.674
    },
    {
      "type": "node",
      "id": "c_52",
      "parents": [],
      "formula": "tcf(c_52,plain, (~slippery(path(garden))),file('redacted', deny_goal)).",
      "rule": "file",
      "role": "input",
      "at_ms": 9.674
    },
    {
      "type": "node",
      "id": "c_51",
      "parents": [],
      "formula": "tcf(c_51,plain,![X0:$i]:  (~wet(X0)|slippery(X0)),file('redacted', wet_is_slippery)).",
      "rule": "file",
      "role": "input",
      "at_ms": 9.674
    },
    {
      "type": "node",
      "id": "c_50",
      "parents": [],
      "formula": "tcf(c_50,plain,![X0:$i]:  (~rain(X0)|wet(path(X0))),file('redacted', rain_wets_path)).",
      "rule": "file",
      "role": "input",
      "at_ms": 9.674
    },
    {
      "type": "select",
      "step": 1,
      "id": "c_52",
      "queue": {
        "name": "Q1",
        "size": 4
      },
      "reason": "猜想距离↑ → 符号数↑ → 子句编号↑",
      "at_ms": 10.176
    },
    {
      "type": "select",
      "step": 2,
      "id": "c_49",
      "queue": {
        "name": "Q1",
        "size": 3
      },
      "reason": "猜想距离↑ → 符号数↑ → 子句编号↑",
      "at_ms": 10.284
    },
    {
      "type": "select",
      "step": 3,
      "id": "c_51",
      "queue": {
        "name": "Q1",
        "size": 2
      },
      "reason": "猜想距离↑ → 符号数↑ → 子句编号↑",
      "at_ms": 10.311
    },
    {
      "type": "select",
      "step": 4,
      "id": "c_50",
      "queue": {
        "name": "Q1",
        "size": 1
      },
      "reason": "猜想距离↑ → 符号数↑ → 子句编号↑",
      "at_ms": 10.33
    },
    {
      "type": "node",
      "id": "c_61",
      "parents": [
        "c_50",
        "c_51"
      ],
      "formula": "tcf(c_61,plain,![X0:$i]:  (~rain(X0)|slippery(path(X0))),inference(superposition,[status(thm)],[c_50,c_51])).",
      "rule": "superposition",
      "role": "derived",
      "at_ms": 10.351
    },
    {
      "type": "node",
      "id": "c_64",
      "parents": [
        "c_61"
      ],
      "formula": "tcf(c_64,plain, (~rain(garden)|slippery(path(garden))),inference(instantiation,[status(thm)],[c_61])).",
      "rule": "instantiation",
      "role": "derived",
      "at_ms": 10.602
    },
    {
      "type": "node",
      "id": "c_65",
      "parents": [
        "c_64",
        "c_52",
        "c_49"
      ],
      "formula": "tcf(c_65,plain, ($false),inference(prop_impl_just,[status(thm)],[c_64,c_52,c_49])).",
      "rule": "prop_impl_just",
      "role": "contradiction",
      "at_ms": 10.602
    },
    {
      "type": "finish",
      "status": "unsatisfiable",
      "detail": "iProver: UNSATISFIABLE",
      "root": "c_65"
    }
  ],
  "tstp": [
    {
      "type": "start",
      "schema": "prooftrace/v1",
      "prover": "TSTP",
      "problem": "Garden path",
      "mode": "proof",
      "selection": "none"
    },
    {
      "type": "node",
      "id": "f1",
      "role": "input",
      "formula": "(\n  rain(garden))",
      "rule": "input",
      "parents": []
    },
    {
      "type": "node",
      "id": "f2",
      "role": "input",
      "formula": "(\n  ( ! [X0] : (wet(path(X0)) | ~rain(X0)) ))",
      "rule": "input",
      "parents": []
    },
    {
      "type": "node",
      "id": "f3",
      "role": "input",
      "formula": "(\n  ( ! [X0] : (~wet(X0) | slippery(X0)) ))",
      "rule": "input",
      "parents": []
    },
    {
      "type": "node",
      "id": "f4",
      "role": "goal",
      "formula": "(\n  ~slippery(path(garden)))",
      "rule": "input",
      "parents": []
    },
    {
      "type": "node",
      "id": "f5",
      "role": "derived",
      "formula": "(\n  ( ! [X0] : (slippery(path(X0)) | ~rain(X0)) ))",
      "rule": "resolution",
      "parents": [
        "f2",
        "f3"
      ]
    },
    {
      "type": "node",
      "id": "f6",
      "role": "derived",
      "formula": "(\n  ~rain(garden))",
      "rule": "resolution",
      "parents": [
        "f5",
        "f4"
      ]
    },
    {
      "type": "node",
      "id": "f7",
      "role": "contradiction",
      "formula": "(\n  $false)",
      "rule": "forward_subsumption_resolution",
      "parents": [
        "f6",
        "f1"
      ]
    },
    {
      "type": "finish",
      "status": "unsatisfiable",
      "detail": "SZS Unsatisfiable, proof text only",
      "root": "f7"
    }
  ]
};
