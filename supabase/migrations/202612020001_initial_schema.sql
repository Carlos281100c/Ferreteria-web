create extension if not exists pgcrypto;

create table public.stores (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 100),
  slug text not null unique,
  created_at timestamptz not null default now()
);

create table public.store_memberships (
  store_id uuid not null references public.stores(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'manager', 'cashier')),
  created_at timestamptz not null default now(),
  primary key (store_id, user_id)
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  sku text not null check (length(trim(sku)) between 1 and 80),
  barcode text,
  name text not null check (length(trim(name)) between 1 and 160),
  category text not null check (category in ('Tornillería', 'Pinturas', 'Herramientas', 'Electricidad', 'Plomería')),
  detail text not null default '',
  price_usd numeric(14, 2) not null check (price_usd >= 0 and price_usd <> 'NaN'::numeric),
  cost_usd numeric(14, 2) not null default 0 check (cost_usd >= 0 and cost_usd <> 'NaN'::numeric),
  stock numeric(14, 3) not null default 0 check (stock >= 0 and stock <> 'NaN'::numeric),
  min_stock numeric(14, 3) not null default 0 check (min_stock >= 0 and min_stock <> 'NaN'::numeric),
  icon text not null default '🔧',
  color text not null default 'sand',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, sku),
  unique (store_id, barcode),
  unique (id, store_id)
);

create table public.sales (
  id uuid primary key default gen_random_uuid(),
  sale_number bigint generated always as identity unique,
  store_id uuid not null references public.stores(id) on delete restrict,
  created_by uuid not null references auth.users(id),
  idempotency_key uuid not null,
  exchange_rate numeric(14, 4) not null check (exchange_rate > 0),
  total_usd numeric(14, 2) not null check (total_usd >= 0),
  total_bs numeric(14, 2) not null check (total_bs >= 0),
  change_usd numeric(14, 2) not null default 0 check (change_usd >= 0),
  customer_phone text,
  created_at timestamptz not null default now(),
  unique (store_id, idempotency_key),
  unique (id, store_id)
);

create table public.sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null,
  store_id uuid not null,
  product_id uuid not null,
  product_name text not null,
  sku text not null,
  quantity numeric(14, 3) not null check (quantity > 0),
  unit_price_usd numeric(14, 2) not null check (unit_price_usd >= 0),
  unit_cost_usd numeric(14, 2) not null check (unit_cost_usd >= 0),
  line_total_usd numeric(14, 2) not null check (line_total_usd >= 0),
  foreign key (sale_id, store_id) references public.sales(id, store_id) on delete restrict,
  foreign key (product_id, store_id) references public.products(id, store_id) on delete restrict
);

create table public.sale_payments (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null,
  store_id uuid not null,
  method text not null check (method in ('cash', 'mobile_transfer', 'card')),
  currency text not null check (currency in ('USD', 'BS')),
  amount numeric(14, 2) not null check (amount > 0),
  amount_usd numeric(14, 2) not null check (amount_usd >= 0),
  foreign key (sale_id, store_id) references public.sales(id, store_id) on delete restrict,
  check ((method = 'cash') or currency = 'BS')
);

create table public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  product_id uuid not null,
  created_by uuid references auth.users(id),
  sale_id uuid,
  movement_type text not null check (movement_type in ('initial_stock', 'sale', 'adjustment', 'waste')),
  quantity_delta numeric(14, 3) not null check (quantity_delta <> 0),
  reason text not null check (length(trim(reason)) between 1 and 240),
  created_at timestamptz not null default now(),
  foreign key (product_id, store_id) references public.products(id, store_id) on delete restrict,
  foreign key (sale_id, store_id) references public.sales(id, store_id) on delete restrict
);

create index products_store_active_idx on public.products (store_id, active, name);
create index sales_store_created_idx on public.sales (store_id, created_at desc);
create index movements_store_product_created_idx on public.inventory_movements (store_id, product_id, created_at desc);

create or replace function public.is_store_member(p_store_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.store_memberships membership
    where membership.store_id = p_store_id
      and membership.user_id = (select auth.uid())
  );
$$;

create or replace function public.can_manage_store(p_store_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.store_memberships membership
    where membership.store_id = p_store_id
      and membership.user_id = (select auth.uid())
      and membership.role in ('owner', 'manager')
  );
$$;

create or replace function public.create_store(p_name text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_store_id uuid;
  v_name text := trim(p_name);
  v_slug text;
begin
  if auth.uid() is null then
    raise exception 'Debes iniciar sesión para crear una ferretería';
  end if;
  if v_name is null or length(v_name) not between 2 and 100 then
    raise exception 'El nombre de la ferretería debe tener entre 2 y 100 caracteres';
  end if;

  v_slug := trim(both '-' from regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'));
  insert into public.stores (name, slug)
  values (v_name, left(v_slug, 60) || '-' || substr(gen_random_uuid()::text, 1, 8))
  returning id into v_store_id;

  insert into public.store_memberships (store_id, user_id, role)
  values (v_store_id, auth.uid(), 'owner');

  return v_store_id;
end;
$$;

create or replace function public.process_sale(
  p_store_id uuid,
  p_idempotency_key uuid,
  p_exchange_rate numeric,
  p_items jsonb,
  p_payments jsonb,
  p_customer_phone text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_existing public.sales%rowtype;
  v_sale_id uuid;
  v_sale_number bigint;
  v_receipt_items jsonb;
  v_receipt_payments jsonb;
  v_total numeric(14, 2) := 0;
  v_paid_usd numeric(14, 2) := 0;
  v_change_usd numeric(14, 2);
  v_item jsonb;
  v_payment jsonb;
  v_product public.products%rowtype;
  v_quantity numeric(14, 3);
  v_price numeric(14, 2);
  v_cost numeric(14, 2);
  v_currency text;
  v_method text;
  v_amount numeric(14, 2);
  v_amount_usd numeric(14, 2);
  v_item_count integer;
  v_distinct_item_count integer;
begin
  if auth.uid() is null or not public.is_store_member(p_store_id) then
    raise exception 'No tienes acceso a esta ferretería';
  end if;
  if not exists (
    select 1 from public.store_memberships
    where store_id = p_store_id and user_id = auth.uid()
      and role in ('owner', 'manager', 'cashier')
  ) then
    raise exception 'No tienes permiso para registrar ventas';
  end if;
  if p_idempotency_key is null or p_exchange_rate is null
    or p_exchange_rate::text in ('NaN', 'Infinity', '-Infinity')
    or p_exchange_rate <= 0 then
    raise exception 'La clave de venta y una tasa válida son obligatorias';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La venta debe incluir al menos un producto';
  end if;
  if p_payments is null or jsonb_typeof(p_payments) <> 'array' or jsonb_array_length(p_payments) = 0 then
    raise exception 'La venta debe incluir al menos un pago';
  end if;

  select * into v_existing
  from public.sales
  where store_id = p_store_id and idempotency_key = p_idempotency_key;
  if found then
    select coalesce(
      jsonb_agg(jsonb_build_object(
        'name', product_name,
        'quantity', quantity,
        'price', unit_price_usd
      ) order by product_name),
      '[]'::jsonb
    )
    into v_receipt_items
    from public.sale_items
    where sale_id = v_existing.id;
    select jsonb_build_object(
      'usd', coalesce(sum(amount) filter (where method = 'cash' and currency = 'USD'), 0),
      'cashBs', coalesce(sum(amount) filter (where method = 'cash' and currency = 'BS'), 0),
      'mobile', coalesce(sum(amount) filter (where method = 'mobile_transfer'), 0),
      'card', coalesce(sum(amount) filter (where method = 'card'), 0)
    )
    into v_receipt_payments
    from public.sale_payments
    where sale_id = v_existing.id;
    return jsonb_build_object(
      'id', v_existing.id,
      'sale_number', v_existing.sale_number,
      'total_usd', v_existing.total_usd,
      'total_bs', v_existing.total_bs,
      'change_usd', v_existing.change_usd,
      'exchange_rate', v_existing.exchange_rate,
      'payments', v_receipt_payments,
      'items', v_receipt_items
    );
  end if;

  select count(*), count(distinct item ->> 'product_id')
  into v_item_count, v_distinct_item_count
  from jsonb_array_elements(p_items) as items(item);
  if v_item_count <> v_distinct_item_count then
    raise exception 'No repitas un producto en el detalle de la venta';
  end if;

  for v_item in
    select item from jsonb_array_elements(p_items) as items(item)
    order by item ->> 'product_id'
  loop
    if coalesce(v_item ->> 'product_id', '') = '' then
      raise exception 'El identificador de un producto no es válido';
    end if;
    v_quantity := (v_item ->> 'quantity')::numeric;
    if v_quantity is null or v_quantity::text in ('NaN', 'Infinity', '-Infinity') or v_quantity <= 0 then
      raise exception 'La cantidad de cada producto debe ser mayor que cero';
    end if;

    select * into v_product
    from public.products
    where id = (v_item ->> 'product_id')::uuid
      and store_id = p_store_id
      and active = true
    for update;
    if not found then
      raise exception 'Un producto ya no está disponible en esta ferretería';
    end if;
    if v_product.stock < v_quantity then
      raise exception 'Existencias insuficientes para el producto %', v_product.name;
    end if;

    v_price := v_product.price_usd;
    v_cost := v_product.cost_usd;
    v_total := v_total + round(v_price * v_quantity, 2);
  end loop;

  for v_payment in select value from jsonb_array_elements(p_payments)
  loop
    v_method := v_payment ->> 'method';
    v_currency := v_payment ->> 'currency';
    v_amount := (v_payment ->> 'amount')::numeric;
    if v_method is null
      or v_currency is null
      or v_amount is null
      or v_amount::text in ('NaN', 'Infinity', '-Infinity')
      or v_method not in ('cash', 'mobile_transfer', 'card')
      or v_currency not in ('USD', 'BS')
      or v_amount <= 0
      or (v_method <> 'cash' and v_currency <> 'BS') then
      raise exception 'Un método o monto de pago no es válido';
    end if;
    v_amount_usd := case
      when v_currency = 'USD' then v_amount
      else round(v_amount / p_exchange_rate, 2)
    end;
    v_paid_usd := v_paid_usd + v_amount_usd;
  end loop;
  if v_paid_usd < v_total then
    raise exception 'El monto recibido no cubre el total de la venta';
  end if;
  v_change_usd := round(v_paid_usd - v_total, 2);

  insert into public.sales (
    store_id, created_by, idempotency_key, exchange_rate,
    total_usd, total_bs, change_usd, customer_phone
  )
  values (
    p_store_id, auth.uid(), p_idempotency_key, p_exchange_rate,
    v_total, round(v_total * p_exchange_rate, 2), v_change_usd,
    nullif(trim(p_customer_phone), '')
  )
  on conflict (store_id, idempotency_key) do nothing
  returning id, sale_number into v_sale_id, v_sale_number;

  if not found then
    select * into v_existing
    from public.sales
    where store_id = p_store_id and idempotency_key = p_idempotency_key;
    select coalesce(
      jsonb_agg(jsonb_build_object(
        'name', product_name,
        'quantity', quantity,
        'price', unit_price_usd
      ) order by product_name),
      '[]'::jsonb
    )
    into v_receipt_items
    from public.sale_items
    where sale_id = v_existing.id;
    select jsonb_build_object(
      'usd', coalesce(sum(amount) filter (where method = 'cash' and currency = 'USD'), 0),
      'cashBs', coalesce(sum(amount) filter (where method = 'cash' and currency = 'BS'), 0),
      'mobile', coalesce(sum(amount) filter (where method = 'mobile_transfer'), 0),
      'card', coalesce(sum(amount) filter (where method = 'card'), 0)
    )
    into v_receipt_payments
    from public.sale_payments
    where sale_id = v_existing.id;
    return jsonb_build_object(
      'id', v_existing.id,
      'sale_number', v_existing.sale_number,
      'total_usd', v_existing.total_usd,
      'total_bs', v_existing.total_bs,
      'change_usd', v_existing.change_usd,
      'exchange_rate', v_existing.exchange_rate,
      'payments', v_receipt_payments,
      'items', v_receipt_items
    );
  end if;

  for v_item in select item from jsonb_array_elements(p_items) as items(item)
  loop
    v_quantity := (v_item ->> 'quantity')::numeric;
    select * into v_product
    from public.products
    where id = (v_item ->> 'product_id')::uuid and store_id = p_store_id;
    v_price := v_product.price_usd;
    v_cost := v_product.cost_usd;

    insert into public.sale_items (
      sale_id, store_id, product_id, product_name, sku, quantity,
      unit_price_usd, unit_cost_usd, line_total_usd
    )
    values (
      v_sale_id, p_store_id, v_product.id, v_product.name, v_product.sku,
      v_quantity, v_price, v_cost, round(v_price * v_quantity, 2)
    );

    update public.products
    set stock = stock - v_quantity, updated_at = now()
    where id = v_product.id and store_id = p_store_id;

    insert into public.inventory_movements (
      store_id, product_id, created_by, sale_id, movement_type, quantity_delta, reason
    )
    values (
      p_store_id, v_product.id, auth.uid(), v_sale_id, 'sale', -v_quantity,
      'Venta #' || v_sale_number
    );
  end loop;

  for v_payment in select value from jsonb_array_elements(p_payments)
  loop
    v_method := v_payment ->> 'method';
    v_currency := v_payment ->> 'currency';
    v_amount := (v_payment ->> 'amount')::numeric;
    v_amount_usd := case
      when v_currency = 'USD' then v_amount
      else round(v_amount / p_exchange_rate, 2)
    end;
    insert into public.sale_payments (
      sale_id, store_id, method, currency, amount, amount_usd
    )
    values (v_sale_id, p_store_id, v_method, v_currency, v_amount, v_amount_usd);
  end loop;

  select coalesce(
    jsonb_agg(jsonb_build_object(
      'name', product_name,
      'quantity', quantity,
      'price', unit_price_usd
    ) order by product_name),
    '[]'::jsonb
  )
  into v_receipt_items
  from public.sale_items
  where sale_id = v_sale_id;
  select jsonb_build_object(
    'usd', coalesce(sum(amount) filter (where method = 'cash' and currency = 'USD'), 0),
    'cashBs', coalesce(sum(amount) filter (where method = 'cash' and currency = 'BS'), 0),
    'mobile', coalesce(sum(amount) filter (where method = 'mobile_transfer'), 0),
    'card', coalesce(sum(amount) filter (where method = 'card'), 0)
  )
  into v_receipt_payments
  from public.sale_payments
  where sale_id = v_sale_id;
  return jsonb_build_object(
    'id', v_sale_id,
    'sale_number', v_sale_number,
    'total_usd', v_total,
    'total_bs', round(v_total * p_exchange_rate, 2),
    'change_usd', v_change_usd,
    'exchange_rate', p_exchange_rate,
    'payments', v_receipt_payments,
    'items', v_receipt_items
  );
end;
$$;

create or replace function public.adjust_inventory(
  p_store_id uuid,
  p_product_id uuid,
  p_quantity_delta numeric,
  p_reason text,
  p_movement_type text default 'adjustment'
)
returns numeric
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_stock numeric(14, 3);
begin
  if auth.uid() is null or not public.can_manage_store(p_store_id) then
    raise exception 'Solo un administrador puede ajustar el inventario';
  end if;
  if p_quantity_delta is null
    or p_quantity_delta::text in ('NaN', 'Infinity', '-Infinity')
    or p_quantity_delta = 0
    or p_movement_type is null
    or p_movement_type not in ('adjustment', 'waste')
    or (p_movement_type = 'waste' and p_quantity_delta > 0)
    or length(trim(coalesce(p_reason, ''))) not between 1 and 240 then
    raise exception 'El ajuste requiere cantidad y motivo válidos';
  end if;

  update public.products
  set stock = stock + p_quantity_delta, updated_at = now()
  where id = p_product_id and store_id = p_store_id
    and active = true and stock + p_quantity_delta >= 0
  returning stock into v_stock;
  if not found then
    raise exception 'El producto no existe o el ajuste dejaría existencias negativas';
  end if;

  insert into public.inventory_movements (
    store_id, product_id, created_by, movement_type, quantity_delta, reason
  )
  values (
    p_store_id, p_product_id, auth.uid(), p_movement_type, p_quantity_delta, trim(p_reason)
  );
  return v_stock;
end;
$$;

create or replace function public.record_initial_stock()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.stock > 0 then
    insert into public.inventory_movements (
      store_id, product_id, created_by, movement_type, quantity_delta, reason
    )
    values (
      new.store_id, new.id, auth.uid(), 'initial_stock', new.stock,
      'Existencia inicial del producto'
    );
  end if;
  return new;
end;
$$;

create trigger products_record_initial_stock
after insert on public.products
for each row execute function public.record_initial_stock();

alter table public.stores enable row level security;
alter table public.store_memberships enable row level security;
alter table public.products enable row level security;
alter table public.sales enable row level security;
alter table public.sale_items enable row level security;
alter table public.sale_payments enable row level security;
alter table public.inventory_movements enable row level security;

create policy "Members can read their stores"
on public.stores for select to authenticated
using (public.is_store_member(id));

create policy "Users can read their memberships"
on public.store_memberships for select to authenticated
using (user_id = (select auth.uid()) or public.can_manage_store(store_id));

create policy "Members can read products"
on public.products for select to authenticated
using (public.is_store_member(store_id));

create policy "Managers can create products"
on public.products for insert to authenticated
with check (public.can_manage_store(store_id));

create policy "Managers can update products"
on public.products for update to authenticated
using (public.can_manage_store(store_id))
with check (public.can_manage_store(store_id));

create policy "Members can read sales"
on public.sales for select to authenticated
using (public.is_store_member(store_id));

create policy "Members can read sale items"
on public.sale_items for select to authenticated
using (public.is_store_member(store_id));

create policy "Members can read sale payments"
on public.sale_payments for select to authenticated
using (public.is_store_member(store_id));

create policy "Managers can audit inventory movements"
on public.inventory_movements for select to authenticated
using (public.can_manage_store(store_id));

revoke all on public.stores, public.store_memberships, public.products,
  public.sales, public.sale_items, public.sale_payments, public.inventory_movements
  from anon, authenticated;
grant usage on schema public to authenticated;
grant select on public.stores, public.store_memberships, public.products,
  public.sales, public.sale_items, public.sale_payments to authenticated;
grant insert on public.products to authenticated;
grant update (sku, barcode, name, category, detail, price_usd, cost_usd, min_stock, icon, color, active)
  on public.products to authenticated;
grant select on public.inventory_movements to authenticated;

revoke all on function public.is_store_member(uuid) from public;
revoke all on function public.can_manage_store(uuid) from public;
grant execute on function public.is_store_member(uuid) to authenticated;
grant execute on function public.can_manage_store(uuid) to authenticated;
revoke all on function public.create_store(text) from public;
revoke all on function public.process_sale(uuid, uuid, numeric, jsonb, jsonb, text) from public;
revoke all on function public.adjust_inventory(uuid, uuid, numeric, text, text) from public;
grant execute on function public.create_store(text) to authenticated;
grant execute on function public.process_sale(uuid, uuid, numeric, jsonb, jsonb, text) to authenticated;
grant execute on function public.adjust_inventory(uuid, uuid, numeric, text, text) to authenticated;

do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array['products', 'sales']
    loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end;
$$;
