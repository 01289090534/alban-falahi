-- Additive scheduling field: existing alerts keep their current repeat_daily behavior.
ALTER TABLE public.branch_alerts
  ADD COLUMN IF NOT EXISTS repeat_days integer[];

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'branch_alerts_repeat_days_valid'
      AND conrelid = 'public.branch_alerts'::regclass
  ) THEN
    ALTER TABLE public.branch_alerts
      ADD CONSTRAINT branch_alerts_repeat_days_valid
      CHECK (
        repeat_days IS NULL OR (
          cardinality(repeat_days) BETWEEN 1 AND 7
          AND repeat_days <@ ARRAY[0,1,2,3,4,5,6]::integer[]
        )
      );
  END IF;
END
$$;
