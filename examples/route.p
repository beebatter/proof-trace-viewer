cnf(ab,axiom,edge(a,b)).
cnf(bc,axiom,edge(b,c)).
cnf(cd,axiom,edge(c,d)).
cnf(branch,axiom,edge(b,e)).
cnf(base,axiom,(~edge(X,Y) | reachable(X,Y))).
cnf(next,axiom,(~reachable(X,Y) | ~edge(Y,Z) | reachable(X,Z))).
cnf(counterexample,negated_conjecture,~reachable(a,d)).
