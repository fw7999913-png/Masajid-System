-- Inventory Module (inv_) — Seed 73 Actual Items for Fiscal Year 2026
-- Scope: 400-699 (Inventory only). Append-only & 100% idempotent.
-- Does NOT modify core/auth/projects tables or prior migrations (001-402).

SET LOCAL ROLE masajid_owner;

-- ============================================================================
-- 1. Partial Unique Index for Active Item Codes per Fiscal Year
-- ============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS uq_inv_items_year_code_active
  ON app.inv_items (year_id, item_code)
  WHERE item_code IS NOT NULL AND deleted_at IS NULL;

-- ============================================================================
-- 2. Ensure Year 2026 Exists (safe idempotent guard)
-- ============================================================================

INSERT INTO app.inv_years (year_number, is_closed)
VALUES (2026, false)
ON CONFLICT (year_number) DO NOTHING;

-- ============================================================================
-- 3. Idempotent Seed of 73 Actual Inventory Items for Year 2026
--    Breakdown: quran (5) + maintenance (26) + care (9) + fragrance (2)
--               + shattaf (1) + assets (30) = 73 items
-- ============================================================================

WITH seed_items (
  item_code,
  category_code,
  sub_group,
  name_ar,
  unit,
  opening_balance,
  supplied_qty,
  dispensed_qty,
  adjustment_qty,
  notes,
  sort_order
) AS (
  VALUES
    -- 1. قسم المصاحف والدواليب (quran — 5 أصناف)
    ('INV-QRN-01', 'quran', NULL::text, 'كرتون مصاحف', 'كرتون', 619::numeric, 450::numeric, 618::numeric, 0::numeric, NULL::text, 1),
    ('INV-QRN-02', 'quran', NULL::text, 'كرتون مصحف كبير', 'كرتون', 169::numeric, 0::numeric, 17::numeric, 1::numeric, NULL::text, 2),
    ('INV-QRN-03', 'quran', NULL::text, 'دولاب حفظ المصاحف', 'عدد', 0::numeric, 106::numeric, 0::numeric, 0::numeric, NULL::text, 3),
    ('INV-QRN-04', 'quran', NULL::text, 'حامل مصاحف', 'عدد', 0::numeric, 63::numeric, 0::numeric, 0::numeric, NULL::text, 4),
    ('INV-QRN-05', 'quran', NULL::text, 'سترة مصلي', 'عدد', 0::numeric, 31::numeric, 0::numeric, 0::numeric, NULL::text, 5),

    -- 2. قسم أدوات الصيانة (maintenance — 26 صنفاً)
    ('INV-MNT-01', 'maintenance', 'plumbing', 'خلاط مغسلة', 'عدد', 7::numeric, 0::numeric, 3::numeric, 0::numeric, NULL::text, 1),
    ('INV-MNT-02', 'maintenance', 'electrical', 'لمبة كوع 12 واط', 'عدد', 137::numeric, 0::numeric, 63::numeric, 0::numeric, NULL::text, 2),
    ('INV-MNT-03', 'maintenance', 'plumbing', 'رأس شطاف', 'عدد', 161::numeric, 85::numeric, 0::numeric, 0::numeric, NULL::text, 3),
    ('INV-MNT-04', 'maintenance', 'plumbing', 'شفاط مقاس 25', 'عدد', 23::numeric, 0::numeric, 11::numeric, 0::numeric, NULL::text, 4),
    ('INV-MNT-05', 'maintenance', 'plumbing', 'شفاط مقاس 20', 'عدد', 14::numeric, 0::numeric, 7::numeric, 0::numeric, NULL::text, 5),
    ('INV-MNT-06', 'maintenance', 'electrical', 'فيش ثلاثي بدون زر', 'عدد', 102::numeric, 0::numeric, 2::numeric, 0::numeric, NULL::text, 6),
    ('INV-MNT-07', 'maintenance', 'plumbing', 'سيفون عربي', 'عدد', 16::numeric, 0::numeric, 14::numeric, 0::numeric, NULL::text, 7),
    ('INV-MNT-08', 'maintenance', 'plumbing', 'كيلون', 'عدد', 10::numeric, 0::numeric, 1::numeric, 0::numeric, NULL::text, 8),
    ('INV-MNT-09', 'maintenance', 'plumbing', 'شطرطون سباكة', 'عدد', 123::numeric, 0::numeric, 123::numeric, 0::numeric, NULL::text, 9),
    ('INV-MNT-10', 'maintenance', 'plumbing', 'كباس', 'عدد', 117::numeric, 0::numeric, 99::numeric, 0::numeric, NULL::text, 10),
    ('INV-MNT-11', 'maintenance', 'electrical', 'مفتاح مكيف 7*7', 'عدد', 63::numeric, 0::numeric, 3::numeric, 0::numeric, NULL::text, 11),
    ('INV-MNT-12', 'maintenance', 'electrical', 'مفتاح مكيف طويل', 'عدد', 26::numeric, 0::numeric, 11::numeric, 0::numeric, NULL::text, 12),
    ('INV-MNT-13', 'maintenance', 'electrical', 'مفتاح ثلاثي', 'عدد', 49::numeric, 0::numeric, 0::numeric, 0::numeric, NULL::text, 13),
    ('INV-MNT-14', 'maintenance', 'electrical', 'مفتاح ثنائي', 'عدد', 46::numeric, 0::numeric, 14::numeric, 0::numeric, NULL::text, 14),
    ('INV-MNT-15', 'maintenance', 'electrical', 'فيش ثلاثي مع زر', 'عدد', 7::numeric, 0::numeric, 7::numeric, 0::numeric, NULL::text, 15),
    ('INV-MNT-16', 'maintenance', 'electrical', 'قاعدة قلم صغير', 'عدد', 177::numeric, 0::numeric, 1::numeric, 0::numeric, NULL::text, 16),
    ('INV-MNT-17', 'maintenance', 'electrical', 'قاعدة قلم مزدوج كبير', 'عدد', 136::numeric, 0::numeric, 26::numeric, 0::numeric, NULL::text, 17),
    ('INV-MNT-18', 'maintenance', 'electrical', 'قاعدة قلم مفرد كبير', 'عدد', 84::numeric, 0::numeric, 0::numeric, 0::numeric, NULL::text, 18),
    ('INV-MNT-19', 'maintenance', 'electrical', 'قلم قصير أبيض', 'عدد', 320::numeric, 0::numeric, 157::numeric, 0::numeric, NULL::text, 19),
    ('INV-MNT-20', 'maintenance', 'electrical', 'قلم طويل أبيض', 'عدد', 637::numeric, 0::numeric, 224::numeric, 0::numeric, NULL::text, 20),
    ('INV-MNT-21', 'maintenance', 'plumbing', 'لي سخان 80', 'عدد', 2::numeric, 0::numeric, 2::numeric, 0::numeric, NULL::text, 21),
    ('INV-MNT-22', 'maintenance', 'plumbing', 'هراب عادي', 'عدد', 35::numeric, 0::numeric, 9::numeric, 0::numeric, NULL::text, 22),
    ('INV-MNT-23', 'maintenance', 'plumbing', 'محبس زاوية', 'عدد', 80::numeric, 0::numeric, 13::numeric, 0::numeric, NULL::text, 23),
    ('INV-MNT-24', 'maintenance', 'electrical', 'كوع 30 واط أبيض', 'عدد', 207::numeric, 0::numeric, 142::numeric, 0::numeric, NULL::text, 24),
    ('INV-MNT-25', 'maintenance', 'plumbing', 'يد باب', 'عدد', 9::numeric, 0::numeric, 2::numeric, 0::numeric, NULL::text, 25),
    ('INV-MNT-26', 'maintenance', 'electrical', 'قلم ليد طويل', 'عدد', 0::numeric, 45::numeric, 0::numeric, 0::numeric, NULL::text, 26),

    -- 3. قسم أدوات العناية (care — 9 أصناف)
    ('INV-CAR-01', 'care', NULL::text, 'صابون أيدي جالون 30 لتر', 'جالون', 13::numeric, 40::numeric, 53::numeric, 0::numeric, NULL::text, 1),
    ('INV-CAR-02', 'care', NULL::text, 'كلوريكس جالون 30 لتر', 'جالون', 13::numeric, 40::numeric, 53::numeric, 0::numeric, NULL::text, 2),
    ('INV-CAR-03', 'care', NULL::text, 'مطهر أرضيات جالون 30 لتر', 'جالون', 13::numeric, 40::numeric, 53::numeric, 0::numeric, NULL::text, 3),
    ('INV-CAR-04', 'care', NULL::text, 'منظف زجاج 4 لتر', 'جالون', 40::numeric, 24::numeric, 37::numeric, 0::numeric, NULL::text, 4),
    ('INV-CAR-05', 'care', NULL::text, 'منظف زجاج 600 مل', 'عبوة', 40::numeric, 0::numeric, 40::numeric, 0::numeric, NULL::text, 5),
    ('INV-CAR-06', 'care', NULL::text, 'صابون يد 500 مل', 'عبوة', 53::numeric, 168::numeric, 221::numeric, 0::numeric, NULL::text, 6),
    ('INV-CAR-07', 'care', NULL::text, 'غسيل أيدي 4 لتر', 'جالون', 0::numeric, 52::numeric, 52::numeric, 0::numeric, NULL::text, 7),
    ('INV-CAR-08', 'care', NULL::text, 'مطهر ليمانول 4 لتر', 'جالون', 0::numeric, 104::numeric, 104::numeric, 0::numeric, NULL::text, 8),
    ('INV-CAR-09', 'care', NULL::text, 'منظف زجاج 650 مل', 'عبوة', 0::numeric, 96::numeric, 96::numeric, 0::numeric, NULL::text, 9),

    -- 4. قسم أجهزة وعطور أروماتك (fragrance — صنفان)
    ('INV-FRG-01', 'fragrance', NULL::text, 'أجهزة تعطير أوروماتك AF3000', 'جهاز', 108::numeric, 0::numeric, 3::numeric, 0::numeric, NULL::text, 1),
    ('INV-FRG-02', 'fragrance', NULL::text, 'عبوة معطر 500 مل', 'عبوة', 39::numeric, 0::numeric, 3::numeric, 0::numeric, NULL::text, 2),

    -- 5. قسم الشطافات الحلزونية (shattaf — صنف واحد)
    ('INV-SHT-01', 'shattaf', NULL::text, 'شطاف حلزوني', 'عدد', 2130::numeric, 0::numeric, 1312::numeric, 0::numeric, NULL::text, 1),

    -- 6. قسم موجودات الجمعية (assets — 30 صنفاً)
    ('INV-AST-01', 'assets', NULL::text, 'مكتب استقبال خشب 2.2م + سكرتارية', 'عدد', 2::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 1),
    ('INV-AST-02', 'assets', NULL::text, 'مكتب سكرتارية 1.7م', 'عدد', 3::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 2),
    ('INV-AST-03', 'assets', NULL::text, 'مكتب بدون سكرتارية', 'عدد', 1::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 3),
    ('INV-AST-04', 'assets', NULL::text, 'مكتب مدير خشب 2م', 'عدد', 1::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 4),
    ('INV-AST-05', 'assets', NULL::text, 'طاولة ضيافة خشب', 'عدد', 8::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 5),
    ('INV-AST-06', 'assets', NULL::text, 'طاولة اجتماعات 2.1م', 'عدد', 1::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 6),
    ('INV-AST-07', 'assets', NULL::text, 'دولاب', 'عدد', 5::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 7),
    ('INV-AST-08', 'assets', NULL::text, 'طقم كنب بني تركي', 'طقم', 1::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 8),
    ('INV-AST-09', 'assets', NULL::text, 'كرسي دوار ظهر طويل', 'عدد', 3::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 9),
    ('INV-AST-10', 'assets', NULL::text, 'كرسي دوار ظهر قصير', 'عدد', 10::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 10),
    ('INV-AST-11', 'assets', NULL::text, 'كرسي ثابت ظهر طويل', 'عدد', 5::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 11),
    ('INV-AST-12', 'assets', NULL::text, 'كرسي ثابت ظهر قصير', 'عدد', 1::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 12),
    ('INV-AST-13', 'assets', NULL::text, 'جهاز كمبيوتر لينوفو ثينك سنتر + شاشة لينوفو', 'جهاز', 6::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 13),
    ('INV-AST-14', 'assets', NULL::text, 'جهاز اسكنر DR-C230', 'جهاز', 2::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 14),
    ('INV-AST-15', 'assets', NULL::text, 'آلة تصوير كانون C32261', 'جهاز', 1::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 15),
    ('INV-AST-16', 'assets', NULL::text, 'طابعة ليزر إتش بي A107 أسود', 'جهاز', 2::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 16),
    ('INV-AST-17', 'assets', NULL::text, 'طابعة ليزر إتش بي 600 أسود', 'جهاز', 3::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 17),
    ('INV-AST-18', 'assets', NULL::text, 'فرامة ورق أطلس', 'جهاز', 2::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 18),
    ('INV-AST-19', 'assets', NULL::text, 'شاشة دانسات 58 بوصة + قاعدة متحركة', 'جهاز', 1::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 19),
    ('INV-AST-20', 'assets', NULL::text, 'جهاز مودم إس تي سي + خط هاتف ثابت 0148480300', 'جهاز', 1::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 20),
    ('INV-AST-21', 'assets', NULL::text, 'مقوي شبكة توب لينك', 'جهاز', 2::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 21),
    ('INV-AST-22', 'assets', NULL::text, 'رقم جوال 05062628888', 'خط', 1::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 22),
    ('INV-AST-23', 'assets', NULL::text, 'جوال سامسونج', 'جهاز', 1::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 23),
    ('INV-AST-24', 'assets', NULL::text, 'طفاية حريق', 'عدد', 2::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 24),
    ('INV-AST-25', 'assets', NULL::text, 'مكيف 18 ألف وحدة', 'جهاز', 2::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 25),
    ('INV-AST-26', 'assets', NULL::text, 'طابعة إتش بي 283', 'جهاز', 1::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 26),
    ('INV-AST-27', 'assets', NULL::text, 'طابعة إتش بي 277', 'جهاز', 1::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 27),
    ('INV-AST-28', 'assets', NULL::text, 'طابعة باركود', 'جهاز', 1::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 28),
    ('INV-AST-29', 'assets', NULL::text, 'كمبيوتر Lenovo AIO i7 32G', 'جهاز', 1::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 29),
    ('INV-AST-30', 'assets', NULL::text, 'لابتوب مايكروسوفت مجدد - سيرفس برو', 'جهاز', 1::numeric, 0::numeric, 0::numeric, 0::numeric, 'مقر الجمعية', 30)
)
INSERT INTO app.inv_items (
  year_id,
  category_id,
  item_code,
  name_ar,
  sub_group,
  unit,
  opening_balance,
  supplied_qty,
  dispensed_qty,
  adjustment_qty,
  notes,
  sort_order,
  is_active
)
SELECT
  y.id,
  c.id,
  s.item_code,
  s.name_ar,
  s.sub_group,
  s.unit,
  s.opening_balance,
  s.supplied_qty,
  s.dispensed_qty,
  s.adjustment_qty,
  s.notes,
  s.sort_order,
  true
FROM seed_items s
JOIN app.inv_years y ON y.year_number = 2026
JOIN app.inv_categories c ON c.code = s.category_code
WHERE NOT EXISTS (
  SELECT 1
  FROM app.inv_items existing
  WHERE existing.year_id = y.id
    AND existing.item_code = s.item_code
    AND existing.deleted_at IS NULL
);
