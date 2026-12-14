cnf(one,axiom,switch_on).
cnf(two,axiom,(~switch_on | powered)).
cnf(three,axiom,(~powered | lit)).
cnf(deny,negated_conjecture,~lit).
