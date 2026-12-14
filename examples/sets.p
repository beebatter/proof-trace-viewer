cnf(member0,axiom,member(pip,birds)).
cnf(sub1,axiom,subset(birds,animals)).
cnf(sub2,axiom,subset(animals,living)).
cnf(lift,axiom,(~member(X,A) | ~subset(A,B) | member(X,B))).
cnf(counterexample,negated_conjecture,~member(pip,living)).
