-- Kur farkı ve iade (düzeltme) faturaları için e_documents.source_kind = 'adjustment'
alter table public.e_documents drop constraint e_documents_source_kind_check;
alter table public.e_documents add constraint e_documents_source_kind_check check (source_kind = any (array['shipment','purchase_invoice','nilvera_inbox','nilvera_portal','adjustment']));
