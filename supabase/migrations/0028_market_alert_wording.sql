-- alerts about other sellers must not read like your own sale
do $do$ declare d text := pg_get_functiondef('private.watch_check'::regproc); a text := $a$w.artist || ': ' || best_q || ' sold on resale', 'About $'$a$; begin
  if position(a in d) = 0 then raise exception 'changed'; end if;
  execute replace(d, a, $b$'Market (not your sale): ' || w.artist, best_q || ' sold by any seller, about $'$b$);
end $do$;
