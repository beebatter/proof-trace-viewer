% Can we prove that the garden path is slippery?
% We have rain in the garden. Rain wets a path. A wet path is slippery.
cnf(rain,axiom,rain(garden)).
cnf(rain_wets_path,axiom,(~rain(X) | wet_path(X))).
cnf(wet_is_slippery,axiom,(~wet_path(X) | slippery(X))).
cnf(deny_goal,negated_conjecture,~slippery(garden)).
