% Garden path. Does rain make the path through the garden slippery?
cnf(rain,axiom,rain(garden)).
cnf(rain_wets_path,axiom,(~rain(X) | wet(path(X)))).
cnf(wet_is_slippery,axiom,(~wet(Y) | slippery(Y))).
cnf(deny_goal,negated_conjecture,~slippery(path(garden))).
