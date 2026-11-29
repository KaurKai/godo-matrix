-- kv_store.updated_at her yazımda sunucu saatiyle yenilenir; istemci bu sürümle eşzamanlı yazımı yakalar
create or replace function public.kv_store_touch() returns trigger language plpgsql set search_path='' as $f$ begin new.updated_at := clock_timestamp(); return new; end $f$;
drop trigger if exists kv_store_touch on public.kv_store;
create trigger kv_store_touch before insert or update on public.kv_store for each row execute function public.kv_store_touch();
