-- REVIEW ONLY. Do not apply before auditing legacy orphan/duplicate names and negative historical balances.
-- Names remain per-user; NULL is unassigned. Never repair data implicitly.
BEGIN;
ALTER TABLE public.portfolio_accounts ADD CONSTRAINT ledger_account_name UNIQUE(user_id,name),
  ADD CONSTRAINT ledger_canonical_name CHECK (name = btrim(name) AND name NOT IN ('','未分配','不指定','未指定','全部帳戶'));
ALTER TABLE public.stock_holdings ADD CONSTRAINT ledger_account_fk FOREIGN KEY(user_id,account)
  REFERENCES public.portfolio_accounts(user_id,name) ON UPDATE RESTRICT ON DELETE RESTRICT;
CREATE INDEX ledger_replay_idx ON public.stock_holdings(user_id,account,upper(stock_code),buy_date,id);
-- READ COMMITTED assumption. Serialize writers before writes; deferred check sees final batch and actual identity values.
CREATE FUNCTION public.ledger_writer_lock() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE uid uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN uid := OLD.user_id; ELSE uid := NEW.user_id; END IF;
  IF TG_OP = 'UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN RAISE EXCEPTION 'cannot move trade across users'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(uid::text, 0));
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
CREATE TRIGGER ledger_lock BEFORE INSERT OR UPDATE OR DELETE ON public.stock_holdings FOR EACH ROW EXECUTE FUNCTION public.ledger_writer_lock();
CREATE FUNCTION public.ledger_check_book(uid uuid, acct text, code text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT FROM (SELECT sum(shares) OVER (ORDER BY buy_date,id) AS qty FROM public.stock_holdings
    WHERE user_id = uid AND account IS NOT DISTINCT FROM acct AND upper(stock_code) = upper(code)) book WHERE qty < 0)
  THEN RAISE EXCEPTION 'historical oversell' USING ERRCODE = '23514'; END IF;
END $$;
CREATE FUNCTION public.ledger_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM public.ledger_check_book(OLD.user_id, OLD.account, OLD.stock_code); END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM public.ledger_check_book(NEW.user_id, NEW.account, NEW.stock_code); END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ledger_inventory AFTER INSERT OR UPDATE OR DELETE ON public.stock_holdings
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ledger_guard();
COMMIT;
