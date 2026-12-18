-- Backup of live function before delivery-fee fix
-- Captured 2026-12-18 from project qxwvuxkbcghbkztjrzon
CREATE OR REPLACE FUNCTION public.adjust_order_items(p_order_id uuid, p_changed_by uuid, p_changes jsonb, p_reason text DEFAULT 'المنتج غير متوفر'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  o public.orders%ROWTYPE;
  it record;
  ch jsonb;
  new_qty numeric;
  old_sub numeric;
  new_sub numeric;
  new_total numeric;
  new_service numeric;
  normalized jsonb := '[]'::jsonb;
  removed numeric;
  d public.global_menu_discounts%ROWTYPE;
  new_global_discount numeric := 0;
  other_discount numeric := 0;
  recalculated_discount numeric := 0;
BEGIN
  SELECT * INTO o
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  IF o.status::text IN ('delivered','cancelled','rejected') THEN
    RAISE EXCEPTION 'لا يمكن تعديل طلب مكتمل أو ملغي';
  END IF;
  IF jsonb_typeof(p_changes) <> 'array' OR jsonb_array_length(p_changes) = 0 THEN
    RAISE EXCEPTION 'لا توجد تعديلات';
  END IF;

  old_sub := COALESCE(o.subtotal,0);

  FOR ch IN SELECT value FROM jsonb_array_elements(p_changes)
  LOOP
    SELECT * INTO it
    FROM public.order_items
    WHERE id = (ch->>'item_id')::uuid AND order_id = o.id
    FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'أحد أصناف الطلب غير موجود'; END IF;

    new_qty := ROUND(COALESCE((ch->>'new_quantity')::numeric,it.quantity),3);
    IF new_qty < 0 OR new_qty > it.quantity THEN
      RAISE EXCEPTION 'الكمية الجديدة غير صالحة';
    END IF;

    removed := ROUND(GREATEST(it.quantity-new_qty,0),3);

    IF new_qty <> it.quantity THEN
      normalized := normalized || jsonb_build_array(jsonb_build_object(
        'item_id',it.id,
        'product_id',it.product_id,
        'product_name_ar',it.product_name_ar,
        'product_name_en',it.product_name_en,
        'old_quantity',it.quantity,
        'new_quantity',new_qty,
        'removed_quantity',removed,
        'unit_price',it.unit_price,
        'removed_value',ROUND(removed*it.unit_price,2)
      ));

      IF new_qty = 0 THEN
        DELETE FROM public.order_items WHERE id = it.id;
      ELSE
        UPDATE public.order_items
        SET quantity = new_qty, line_total = ROUND(new_qty*unit_price,2)
        WHERE id = it.id;
      END IF;
    END IF;
  END LOOP;

  IF jsonb_array_length(normalized) = 0 THEN RAISE EXCEPTION 'لم يتم تغيير أي كمية'; END IF;

  SELECT COALESCE(SUM(line_total),0) INTO new_sub
  FROM public.order_items
  WHERE order_id = o.id AND quantity > 0;

  new_service := ROUND(
    new_sub * (COALESCE((SELECT service_fee_percent FROM public.store_settings WHERE id=true),0)/100),
    2
  );

  -- Preserve coupon/points discounts separately from the global-menu discount.
  other_discount := GREATEST(COALESCE(o.discount,0)-COALESCE(o.global_discount,0),0);
  other_discount := LEAST(other_discount,new_sub);

  -- Global discounts must still qualify after quantities have changed.
  IF o.coupon_id IS NULL THEN
    SELECT * INTO d
    FROM public.global_menu_discounts
    WHERE is_active = true
      AND (starts_at IS NULL OR starts_at <= now())
      AND (ends_at IS NULL OR ends_at >= now())
      AND new_sub >= COALESCE(min_order_amount,0)
      AND (COALESCE(max_order_amount,0)=0 OR new_sub <= max_order_amount)
    ORDER BY priority DESC, created_at DESC
    LIMIT 1;

    IF FOUND THEN
      IF d.discount_type = 'percent' THEN
        new_global_discount := new_sub * COALESCE(d.discount_value,0) / 100;
      ELSE
        new_global_discount := COALESCE(d.discount_value,0);
      END IF;

      IF d.max_discount IS NOT NULL AND d.max_discount > 0 THEN
        new_global_discount := LEAST(new_global_discount,d.max_discount);
      END IF;
      new_global_discount := LEAST(GREATEST(new_global_discount,0),GREATEST(new_sub-other_discount,0));
    END IF;
  END IF;

  recalculated_discount := ROUND(other_discount+new_global_discount,2);
  new_total := ROUND(
    GREATEST(0,new_sub-recalculated_discount)
    + COALESCE(new_service,0)
    + COALESCE(o.delivery_fee,0)
    + COALESCE(o.tip_amount,0),
    2
  );

  UPDATE public.orders
  SET subtotal = ROUND(new_sub,2),
      discount = recalculated_discount,
      global_discount = ROUND(new_global_discount,2),
      service_fee = new_service,
      total = new_total,
      updated_at = now()
  WHERE id = o.id;

  INSERT INTO public.order_adjustments(
    order_id,changed_by,reason,changes,old_subtotal,new_subtotal,old_total,new_total
  )
  VALUES(
    o.id,p_changed_by,
    COALESCE(NULLIF(TRIM(p_reason),''),'المنتج غير متوفر'),
    normalized,ROUND(old_sub,2),ROUND(new_sub,2),ROUND(o.total,2),new_total
  );

  RETURN jsonb_build_object(
    'order_id',o.id,
    'order_number',o.order_number,
    'changes',normalized,
    'old_subtotal',ROUND(old_sub,2),
    'new_subtotal',ROUND(new_sub,2),
    'old_total',ROUND(o.total,2),
    'new_total',new_total,
    'old_global_discount',COALESCE(o.global_discount,0),
    'new_global_discount',ROUND(new_global_discount,2),
    'discount',recalculated_discount
  );
END;
$function$
;
