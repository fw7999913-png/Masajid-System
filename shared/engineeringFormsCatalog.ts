// Canonical catalog of the 41 Engineering Inspection Forms for mosque maintenance and construction,
// aligned with docs/FIELD-FOLLOWUP-AND-ARCHIVE.md (4 categories, 41 templates: F01..F41).
import type {
  EngineeringFormCategoryCode,
  FormFieldDefinition,
  FormSchemaSnapshot,
  FormSectionDefinition,
} from './forms.ts'

export interface CatalogTemplateSeed {
  code: string
  formNumber: number
  title: string
  categoryCode: EngineeringFormCategoryCode
  categoryLabel: string
  description: string
  schema: FormSchemaSnapshot
}

export const engineeringFormCategories: ReadonlyArray<{
  code: EngineeringFormCategoryCode
  label: string
}> = [
  { code: 'prep_foundations', label: 'التجهيز والأساسات' },
  { code: 'structure_masonry', label: 'الهيكل الإنشائي والمباني' },
  { code: 'mep_insulation', label: 'التأسيسات والعزل' },
  { code: 'finishing', label: 'التشطيبات' },
]

function statusField(key: string, label: string): FormFieldDefinition {
  return { key, label, type: 'status' }
}

function numField(key: string, label: string, unit?: string, placeholder?: string): FormFieldDefinition {
  return { key, label, type: 'number', unit, placeholder }
}

function textField(key: string, label: string, placeholder?: string): FormFieldDefinition {
  return { key, label, type: 'text', placeholder }
}

function noteField(key = 'notes', label = 'ملاحظات هندسية'): FormFieldDefinition {
  return { key, label, type: 'textarea', placeholder: 'أضف أي ملاحظات أو متطلبات معالجة (اختياري)' }
}

function boolField(key: string, label: string): FormFieldDefinition {
  return { key, label, type: 'boolean' }
}

function daysContexts(count: number, prefix = 'اليوم'): Array<{ contextKey: string; label: string }> {
  return Array.from({ length: count }, (_, idx) => ({
    contextKey: `day_${idx + 1}`,
    label: `${prefix} ${idx + 1}`,
  }))
}

function curingSection(days: number, title = 'متابعة الرش والمعالجة المائية'): FormSectionDefinition {
  return {
    key: 'curing_days',
    title,
    description: 'سجل متابعة يومية مستقلة لكل يوم رش ومعالجة دون تداخل بين الأيام.',
    repeatable: true,
    contextLabel: 'يوم المتابعة',
    defaultContexts: daysContexts(days),
    fields: [
      { key: 'curing_date', label: 'تاريخ اليوم', type: 'date' },
      statusField('morning_spray', 'الرش الصباحي'),
      statusField('evening_spray', 'الرش المسائي'),
      boolField('burlap_covered', 'التغطية بالخيش / النايلون'),
      noteField('day_notes', 'ملاحظات اليوم'),
    ],
  }
}

function concretePourSection(): FormSectionDefinition {
  return {
    key: 'concrete_mixers',
    title: 'قراءات الخرسانة واختبار الهبوط (حسب الخلاطة)',
    description: 'كرّر القسم لكل خلاطة خرسانة لتسجيل وقت الوصول واختبار الهبوط ودرجة الحرارة.',
    repeatable: true,
    contextLabel: 'الخلاطة / الدفعة',
    defaultContexts: [{ contextKey: 'mixer_1', label: 'الخلاطة 1' }],
    fields: [
      textField('delivery_ticket', 'رقم الفسح / التذكرة', 'مثال: 4521'),
      numField('slump_mm', 'نتيجة اختبار الهبوط', 'سم', 'مثال: 10'),
      numField('temp_c', 'درجة حرارة الخرسانة', '°م', 'مثال: 28'),
      numField('strength_mpa', 'إجهاد الخرسانة التصميمي', 'ميجا باسكال', 'مثال: 30'),
      statusField('vibrator_compaction', 'الدمك بالهزاز الميكانيكي'),
      noteField('mixer_notes', 'ملاحظات الخلاطة'),
    ],
  }
}

function standardInspectionSection(
  key: string,
  title: string,
  items: Array<[string, string]>,
  extraFields: FormFieldDefinition[] = [],
  opts?: { repeatable?: boolean; contextLabel?: string; defaultContexts?: Array<{ contextKey: string; label: string }>; description?: string },
): FormSectionDefinition {
  return {
    key,
    title,
    description: opts?.description,
    repeatable: opts?.repeatable ?? false,
    contextLabel: opts?.contextLabel,
    defaultContexts: opts?.defaultContexts,
    fields: [
      ...items.map(([k, lbl]) => statusField(k, lbl)),
      ...extraFields,
      noteField(),
    ],
  }
}

export const ENGINEERING_FORMS_CATALOG: readonly CatalogTemplateSeed[] = [
  // =========================================================================
  // 1. التجهيز والأساسات (6 استمارات: F01 - F06)
  // =========================================================================
  {
    code: 'F01',
    formNumber: 1,
    title: 'الحفر والردم',
    categoryCode: 'prep_foundations',
    categoryLabel: 'التجهيز والأساسات',
    description: 'استلام مناسيب الحفر ونوع التربة وطبقات الردم واختبارات الدك.',
    schema: {
      sections: [
        standardInspectionSection('excavation_check', 'استلام أعمال الحفر والمناسيب', [
          ['site_cleaning', 'تنظيف الموقع وإزالة المخلفات'],
          ['boundaries_axes', 'مطابقة الحدود والمحاور المساحية'],
          ['excavation_level', 'مطابقة منسوب التأسيس بالمخطط'],
          ['bottom_leveling', 'تسوية وتنظيف قاع الحفر'],
          ['side_safety', 'تدعيم وسلامة جوانب الحفر'],
        ], [
          numField('excavation_depth_m', 'عمق الحفر الفعلي', 'م'),
          textField('soil_type', 'وصف نوع التربة', 'صخرية / رملية / ...'),
        ]),
        standardInspectionSection(
          'backfill_layers',
          'طبقات الردم واختبار الدك (حسب الطبقة)',
          [
            ['material_approved', 'مطابقة تربة الردم المعتمدة'],
            ['watering_ok', 'الرش بالماء قبل الدك'],
            ['compaction_done', 'الدمك بالرصاصة / الدكاك'],
          ],
          [
            numField('layer_thickness_cm', 'سماكة الطبقة', 'سم', '25'),
            numField('compaction_ratio', 'نسبة الدك المخبرية', '%', '95'),
          ],
          { repeatable: true, contextLabel: 'طبقة الردم', defaultContexts: [{ contextKey: 'layer_1', label: 'الطبقة 1' }] },
        ),
      ],
    },
  },
  {
    code: 'F02',
    formNumber: 2,
    title: 'البيارات',
    categoryCode: 'prep_foundations',
    categoryLabel: 'التجهيز والأساسات',
    description: 'فحص أبعاد البيارة ومبانيها واللياسة والغطاء الخرساني وربط المواسير.',
    schema: {
      sections: [
        standardInspectionSection('septic_dimensions', 'الأبعاد والإنشاءات الأساسية', [
          ['excavation_ok', 'استلام حفر البيارة والمنسوب'],
          ['base_slab_ok', 'صبة القاعدة / النظافة'],
          ['walls_masonry', 'بناء الجدران أو الصب الخرساني'],
          ['waterproofing', 'العزل أو التغليف حسب التصميم'],
          ['pipe_inlet_slope', 'ميول وربط ماسورة الصرف الداخلة'],
          ['manhole_cover', 'صب السقف وتركيب فتحة التفتيش والغطاء'],
        ], [
          numField('length_m', 'الطول الداخلي', 'م'),
          numField('width_m', 'العرض الداخلي', 'م'),
          numField('depth_m', 'العمق الصافي', 'م'),
        ]),
      ],
    },
  },
  {
    code: 'F03',
    formNumber: 3,
    title: 'الخزان',
    categoryCode: 'prep_foundations',
    categoryLabel: 'التجهيز والأساسات',
    description: 'استلام حفر وعزل وتسليح وصب واختبار تسرب خزان المياه الأرضي.',
    schema: {
      sections: [
        standardInspectionSection('tank_excavation_insulation', 'الحفر وصبة النظافة والعزل الخارجي', [
          ['tank_excavation', 'مطابقة أبعاد ومنسوب الحفر'],
          ['blinding_slab', 'صبة النظافة السفلية'],
          ['protection_walls', 'مباني الحماية الجانبية'],
          ['outer_waterproofing', 'العزل المائي الخارجي (لفائف / بيتومين)'],
          ['protection_screed', 'طبقة حماية العزل السفلية'],
        ], [
          numField('tank_length_m', 'طول الخزان الداخلي', 'م'),
          numField('tank_width_m', 'عرض الخزان الداخلي', 'م'),
          numField('tank_depth_m', 'عمق الخزان الداخلي', 'م'),
        ]),
        standardInspectionSection('tank_rebar_formwork', 'التسليح والشدة والوترستوب', [
          ['raft_rebar', 'تسليح اللبشة (الفرش والغطاء والكراسي)'],
          ['walls_rebar', 'تسليح الجدران الرأسي والأفقي'],
          ['waterstop_installed', 'تركيب شريط مانع التسرب (Waterstop)'],
          ['spacers_cover', 'البسكوت والغطاء الخرساني'],
          ['sleeve_pipes', 'تأسيس مواسير التغذية والتهوية والفائض'],
          ['top_slab_opening', 'تسليح السقف وفتحة الصيانة المرتفعة'],
        ]),
        concretePourSection(),
        standardInspectionSection('tank_water_test', 'العزل الداخلي واختبار المياه', [
          ['inner_plaster_cove', 'رقبة الزجاجة واللياسة الداخلية'],
          ['inner_epoxy_cement', 'العزل الإسمنتي / الإيبوكسي المعتمد للمياه'],
          ['leak_test_passed', 'اختبار التعبئة وعدم وجود تسرب'],
        ], [numField('test_hours', 'مدة اختبار التعبئة', 'ساعة', '48')]),
      ],
    },
  },
  {
    code: 'F04',
    formNumber: 4,
    title: 'صبة النظافة والقواعد – المنارة',
    categoryCode: 'prep_foundations',
    categoryLabel: 'التجهيز والأساسات',
    description: 'استلام صبة النظافة والشدة والتسليح وأشاير قاعدة المنارة.',
    schema: {
      sections: [
        standardInspectionSection('minaret_blinding', 'صبة النظافة والخنزيرة', [
          ['center_alignment', 'توقيع مركز ومحاور المنارة'],
          ['blinding_thickness', 'سماكة ومستوى صبة النظافة'],
          ['polyethylene_sheet', 'فرش النايلون تحت القاعدة'],
        ], [numField('blinding_cm', 'سماكة صبة النظافة', 'سم', '10')]),
        standardInspectionSection('minaret_footing_rebar', 'الشدة الخشبية وتسليح قاعدة المنارة', [
          ['formwork_dimensions', 'مطابقة أبعاد وارتفاع القاعدة'],
          ['bottom_top_mesh', 'الشبكة السفلية والعلوية للحديد'],
          ['minaret_dowels', 'أشاير رقبة المنارة وطول التماسك والكانات'],
          ['cover_spacers', 'البسكوت والنظافة قبل الصب'],
          ['bitumen_isolation', 'عزل القاعدة بالبيتومين بعد فك الشدة'],
        ]),
        concretePourSection(),
      ],
    },
  },
  {
    code: 'F05',
    formNumber: 5,
    title: 'الردم بعد صب القواعد',
    categoryCode: 'prep_foundations',
    categoryLabel: 'التجهيز والأساسات',
    description: 'متابعة عزل القواعد والرقاب وطبقات الردم والدمك حتى منسوب الميدة.',
    schema: {
      sections: [
        standardInspectionSection('pre_backfill', 'التجهيز والعزل قبل الردم', [
          ['curing_completed', 'اكتمال مدة المعالجة المائية للقواعد'],
          ['bitumen_coats', 'دهان القواعد والرقاب بالبيتومين (وجهان)'],
          ['debris_removed', 'إزالة الأخشاب والمخلفات من الموقع'],
        ]),
        standardInspectionSection(
          'post_footing_layers',
          'طبقات الردم والدمك (حسب الطبقة)',
          [
            ['soil_clean', 'خلو تربة الردم من الحجارة الكبيرة والأملاح'],
            ['water_spraying', 'الغمر / الرش المناسب بالماء'],
            ['mechanical_compaction', 'الدمك الميكانيكي حول الرقاب وبكامل المساحة'],
          ],
          [
            numField('layer_depth_cm', 'سماكة الطبقة', 'سم', '25'),
            numField('compaction_pct', 'نسبة الدك', '%'),
          ],
          { repeatable: true, contextLabel: 'طبقة الردم', defaultContexts: [{ contextKey: 'layer_1', label: 'الطبقة 1' }] },
        ),
      ],
    },
  },
  {
    code: 'F06',
    formNumber: 6,
    title: 'الميدة وصبة النظافة',
    categoryCode: 'prep_foundations',
    categoryLabel: 'التجهيز والأساسات',
    description: 'استلام شدة وتسليح وصب الميدة وعزلها ومتابعة الرش لمدة 5 أيام.',
    schema: {
      sections: [
        standardInspectionSection('grade_beam_prep', 'النظافة والشدة والتسليح', [
          ['blinding_under_beam', 'صبة النظافة أسفل الميدة'],
          ['beam_axes_width', 'مطابقة محاور وعرض وارتفاع الميدة'],
          ['top_bottom_steel', 'الحديد العلوي والسفلي والإضافي'],
          ['stirrups_spacing', 'الكانات وتكثيفها عند الأعمدة'],
          ['plumbing_sleeves', 'تركيب جرابات وتأسيسات السباكة والكهرباء'],
          ['concrete_cover', 'البسكوت والنظافة قبل الصب'],
          ['bitumen_after_strip', 'العزل بالبيتومين بعد فك الأخشاب'],
        ]),
        concretePourSection(),
        curingSection(5, 'متابعة الرش المائي للميدة (5 أيام)'),
      ],
    },
  },

  // =========================================================================
  // 2. الهيكل الإنشائي والمباني (8 استمارات: F07 - F14)
  // =========================================================================
  {
    code: 'F07',
    formNumber: 7,
    title: 'إنشاء المنارة',
    categoryCode: 'structure_masonry',
    categoryLabel: 'الهيكل الإنشائي والمباني',
    description: 'متابعة مراحل إنشاء بدن المنارة والشرفة والقبة والهلال لكل مرحلة/منسوب.',
    schema: {
      sections: [
        standardInspectionSection(
          'minaret_lifts',
          'مراحل صب وبناء المنارة (حسب المنسوب / المرحلة)',
          [
            ['verticality_check', 'فحص الرأسية والشاقولية والمركزية'],
            ['rebar_laps_stirrups', 'التسليح وأطوال التشريك والكانات'],
            ['formwork_bracing', 'الشدة والتقويات والسقالات الآمنة'],
            ['electrical_conduits', 'تأسيس مواسير الإنارة والصوتيات ومانعة الصواعق'],
            ['pour_finishing', 'جودة الصب وخلوه من التعشيش'],
          ],
          [numField('lift_level_m', 'منسوب المرحلة', 'م')],
          { repeatable: true, contextLabel: 'المرحلة / المنسوب', defaultContexts: [{ contextKey: 'lift_1', label: 'المرحلة 1 (البدن السفلي)' }] },
        ),
        standardInspectionSection('minaret_top', 'الشرفة والقبة والهلال', [
          ['balcony_slab', 'استلام الشرفة وحاجز الأمان'],
          ['dome_crescent', 'تركيب وتثبيت القبة والهلال'],
          ['lightning_rod_base', 'قاعدة مانعة الصواعق والتأريض'],
        ]),
      ],
    },
  },
  {
    code: 'F08',
    formNumber: 8,
    title: 'الأعمدة',
    categoryCode: 'structure_masonry',
    categoryLabel: 'الهيكل الإنشائي والمباني',
    description: 'استلام حطاطات وتسليح ونجارة وصب الأعمدة ومتابعة الرش لمدة 7 أيام.',
    schema: {
      sections: [
        standardInspectionSection('columns_rebar_formwork', 'الحطاطات والتسليح والنجارة', [
          ['axes_offset', 'مراجعة الحطاطات والمحاور والتربيع'],
          ['bar_count_diameter', 'عدد وأقطار أسياخ التسليح ومطابقة المخطط'],
          ['stirrups_confinement', 'الكانات وتكثيفها في الثلث العلوي والسفلي'],
          ['spacers_cover', 'البسكوت والغطاء الخرساني'],
          ['plumb_bracing', 'الوزنية الرأسية والتدعيم والتقويات'],
          ['cleaning_windows', 'نظافة قاع العمود قبل الصب'],
          ['post_strip_check', 'سلامة الخرسانة وخلوها من التعشيش بعد الفك'],
        ]),
        concretePourSection(),
        curingSection(7, 'متابعة الرش والمعالجة المائية للأعمدة (7 أيام)'),
      ],
    },
  },
  {
    code: 'F09',
    formNumber: 9,
    title: 'التسليح والتخشيبة والصب',
    categoryCode: 'structure_masonry',
    categoryLabel: 'الهيكل الإنشائي والمباني',
    description: 'نموذج عام لاستلام الشدة الخشبية والتسليح والصب للعناصر الإنشائية.',
    schema: {
      sections: [
        standardInspectionSection('formwork_steel', 'استلام التخشيبة والتسليح قبل الصب', [
          ['formwork_level', 'مراجعة المناسيب والأبعاد والتربيع'],
          ['shoring_bracing', 'كفاية الجكات والشدات والتقويات الجانبية'],
          ['rebar_compliance', 'مطابقة التسليح للأقطار والأعداد والتوزيع'],
          ['ties_spacers', 'التربيط والبسكوت والغطاء الخرساني'],
          ['mep_embeds', 'مراجعة الفتحات وتأسيسات الكهرباء والسباكة والتكييف'],
          ['clean_before_pour', 'تنظيف الشدة بالهواء / الماء قبل الصب'],
        ], [textField('element_name', 'اسم العنصر الإنشائي', 'مثال: كمرة المحراب / سقف المواضي')]),
        concretePourSection(),
      ],
    },
  },
  {
    code: 'F10',
    formNumber: 10,
    title: 'السقف',
    categoryCode: 'structure_masonry',
    categoryLabel: 'الهيكل الإنشائي والمباني',
    description: 'استلام نجارة وحدادة وتأسيسات وصب ومعالجة سقف المسجد أو الملحقات.',
    schema: {
      sections: [
        standardInspectionSection('slab_formwork', 'النجارة والشدة المعدنية / الخشبية', [
          ['slab_level_height', 'منسوب وارتفاع السقف الصافي'],
          ['beams_dimensions', 'أبعاد وأعماق الكمرات الساقطة والمدفونة'],
          ['props_bracing', 'الجكات والفرشات والتدعيم السفلي'],
          ['side_boards', 'استقامة الداير وتقوية الجوانب'],
        ]),
        standardInspectionSection('slab_rebar_mep', 'التسليح وتأسيسات السقف', [
          ['beams_rebar', 'تسليح الكمرات والكانات والتعليق'],
          ['ribs_blocks_mesh', 'الهوردي / البلاطة المصمتة والشبكة العلوية'],
          ['electrical_boxes_pipes', 'تمديدات مواسير الكهرباء وعلب الإنارة والمراوح'],
          ['hvac_plumbing_sleeves', 'فتحات التكييف والسباكة ومزاريب الصرف'],
          ['cover_chairs', 'الكراسي والبسكوت ونظافة السقف'],
        ]),
        concretePourSection(),
        curingSection(7, 'متابعة معالجة ورش السقف (7 أيام)'),
      ],
    },
  },
  {
    code: 'F11',
    formNumber: 11,
    title: 'كمرة الربط فوق الشبابيك',
    categoryCode: 'structure_masonry',
    categoryLabel: 'الهيكل الإنشائي والمباني',
    description: 'استلام منسوب وتسليح وصب كمرة الربط والعتب فوق فتحات النوافذ والأبواب.',
    schema: {
      sections: [
        standardInspectionSection('lintel_tie_beam', 'الشدة والتسليح والصب', [
          ['window_sill_level', 'توحيد منسوب أسفل الكمرة فوق جميع الفتحات'],
          ['bearing_length', 'طول الركوب والارتكاز على المباني والأعمدة'],
          ['rebar_stirrups', 'التسليح الرئيسي والكانات'],
          ['formwork_plumb', 'وزن الجوانب والتقوية قبل الصب'],
          ['pouring_curing', 'الصب والدمك والمعالجة المائية'],
        ], [numField('lintel_level_m', 'منسوب كمرة الربط', 'م')]),
      ],
    },
  },
  {
    code: 'F12',
    formNumber: 12,
    title: 'أعمال البناء – مسجد الحمراء',
    categoryCode: 'structure_masonry',
    categoryLabel: 'الهيكل الإنشائي والمباني',
    description: 'استمارة استلام أعمال البناء والبلوك والزوايا والربط (وفق المرجع المعتمد دون تعميم مواصفات إلزامية).',
    schema: {
      sections: [
        standardInspectionSection('masonry_general', 'تجهيز وبناء الجدران والبلوك', [
          ['block_type_approved', 'مطابقة نوع ومقاس البلوك (معزول / عادي / بركاني)'],
          ['first_course_layout', 'توقيع القدّة (أول مدماك) والتربيع والفتحات'],
          ['mortar_joints', 'تعبئة العراميس الأفقية والرأسية (تكحيل)'],
          ['wall_plumb_level', 'الشاقولية والاستقامة بالقدّة والميزان'],
          ['column_anchors', 'زوايا الربط المجلفنة مع الأعمدة كل 3 مداميك'],
          ['curing_masonry', 'رش المباني بالماء لمدة 3 أيام'],
        ]),
      ],
    },
  },
  {
    code: 'F13',
    formNumber: 13,
    title: 'الطبانة',
    categoryCode: 'structure_masonry',
    categoryLabel: 'الهيكل الإنشائي والمباني',
    description: 'استلام صب أو تركيب طبانة السترة والأسوار وميول تصريف المياه.',
    schema: {
      sections: [
        standardInspectionSection('coping_check', 'استلام أعمال الطبانة', [
          ['coping_alignment', 'استقامة وميزان الطبانة على كامل السترة'],
          ['inward_slope', 'الميول للداخل لمنع تسيل المياه على الواجهة'],
          ['drip_groove', 'وجود مجرى تقطير سفلي (فرزة مطر)'],
          ['joints_sealing', 'معالجة الفواصل واللحامات والتشطيب النهائي'],
        ]),
      ],
    },
  },
  {
    code: 'F14',
    formNumber: 14,
    title: 'مباني المسجد والسترة',
    categoryCode: 'structure_masonry',
    categoryLabel: 'الهيكل الإنشائي والمباني',
    description: 'فحص مباني حوائط المسجد والمحراب والسترة العلوية وتثبيت العتب.',
    schema: {
      sections: [
        standardInspectionSection('mosque_walls_parapet', 'مباني المسجد والسترة', [
          ['qibla_mihrab_axis', 'ضبط اتجاه القبلة وتناظر المحراب'],
          ['insulated_outer_walls', 'استخدام البلوك المعزول للجدران الخارجية'],
          ['parapet_height_bracing', 'ارتفاع السترة العلوية والأعمدة الشمعية الداعمة'],
          ['door_window_openings', 'أبعاد وتعامد فتحات الأبواب والنوافذ'],
          ['lintels_installed', 'تركيب الأعتاب الخرسانية فوق الفتحات'],
          ['mortar_curing', 'جودة المونة والتكحيل والرش بالماء'],
        ], [numField('parapet_height_m', 'ارتفاع السترة', 'م')]),
      ],
    },
  },

  // =========================================================================
  // 3. التأسيسات والعزل (6 استمارات: F15 - F20)
  // =========================================================================
  {
    code: 'F15',
    formNumber: 15,
    title: 'أعمال الكهرباء',
    categoryCode: 'mep_insulation',
    categoryLabel: 'التأسيسات والعزل',
    description: 'استلام التأسيسات والتمديدات واللوحات والتركيبات النهائية والاختبارات (4 أقسام).',
    schema: {
      sections: [
        standardInspectionSection('elec_conduits', 'القسم 1: التأسيس والمواسير والعلب', [
          ['conduit_routing', 'مسارات المواسير والالتزام بالمناسيب الرأسية والأفقية'],
          ['box_levels_plumb', 'مناسيب ووزنية علب المفاتيح والأفياش'],
          ['separate_low_current', 'فصل مواسير التيار الخفيف عن مواسير القوى'],
          ['pipe_protection', 'حماية وتقفيل نهايات المواسير قبل اللياسة'],
        ]),
        standardInspectionSection('elec_wiring', 'القسم 2: سحب الأسلاك والكابلات', [
          ['cable_gauge_brand', 'مطابقة مقاطع الأسلاك والكابلات والعلامة المعتمدة'],
          ['color_coding', 'توحيد ألوان الأسلاك (فاز / نيوترال / أرضي)'],
          ['no_joints_in_pipe', 'عدم وجود وصلات داخل المواسير'],
          ['earth_wire_all', 'توصيل سلك التأريض لجميع الدوائر'],
        ]),
        standardInspectionSection('elec_panels', 'القسم 3: الطبلونات ولوحات التوزيع', [
          ['panel_location_height', 'موقع وارتفاع لوحات التوزيع الرئيسية والفرعية'],
          ['breakers_rcd', 'مطابقة سعة القواطع وقواطع التسرب الأرضي (ELCB/RCD)'],
          ['phase_balancing', 'توزيع واتزان الأحمال على الفازات'],
          ['circuit_labeling', 'تسمية وفهرسة جميع القواطع بالعربية'],
        ]),
        standardInspectionSection('elec_fixtures_tests', 'القسم 4: التركيبات النهائية والاختبارات', [
          ['lighting_uniformity', 'تركيب وتشغيل كشافات الإنارة والنجف والمراوح'],
          ['switches_sockets_ok', 'تثبيت واختبار المفاتيح والأفياش'],
          ['insulation_megger', 'اختبار العزل والاستمرارية (Megger)'],
          ['load_operation_test', 'اختبار التشغيل الكامل تحت الحمل'],
        ], [numField('insulation_mohm', 'قراءة مقاومة العزل', 'ميجا أوم')]),
      ],
    },
  },
  {
    code: 'F16',
    formNumber: 16,
    title: 'الأعمال الصحية',
    categoryCode: 'mep_insulation',
    categoryLabel: 'التأسيسات والعزل',
    description: 'استلام تغذية المياه والصرف والميول واختبارات الضغط والتسرب حسب الموقع/دورة المياه.',
    schema: {
      sections: [
        standardInspectionSection(
          'plumbing_zones',
          'التغذية والصرف والتركيبات (حسب المنطقة / دورة المياه)',
          [
            ['supply_pipes_ppr', 'تمديدات التغذية الحار والبارد ولحام المواسير'],
            ['drainage_slopes', 'تمديدات الصرف والميول والصفايات والتهوية'],
            ['pressure_test_ok', 'اختبار ضغط مواسير التغذية دون هبوط'],
            ['drain_flood_test', 'اختبار تصريف المياه وعدم وجود تسرب'],
            ['fixtures_installation', 'تركيب وتثبيت الخلاطات والمغاسل والكراسي والسخانات'],
            ['wudu_bench_valves', 'مناسيب ومحابس مواضي المسجد'],
          ],
          [numField('pressure_bar', 'ضغط الاختبار', 'بار', '10')],
          {
            repeatable: true,
            contextLabel: 'دورة المياه / منطقة السباكة',
            defaultContexts: [{ contextKey: 'wc_1', label: 'دورة مياه 1' }],
          },
        ),
        standardInspectionSection('plumbing_pumps_roof', 'المضخات والخزانات العلوية وغرف التفتيش', [
          ['pumps_pressure_switch', 'تركيب واختبار المضخات والعوامات'],
          ['upper_tanks_connections', 'توصيلات الخزانات العلوية والتهوية والفائض'],
          ['inspection_chambers', 'غرف التفتيش وأغطيتها المحكمة'],
        ]),
      ],
    },
  },
  {
    code: 'F17',
    formNumber: 17,
    title: 'التأريض والحماية من الصواعق',
    categoryCode: 'mep_insulation',
    categoryLabel: 'التأسيسات والعزل',
    description: 'فحص شبكة التأريض وحفرة التأريض وقراءة المقاومة ومنظومة الصواعق للمنارة.',
    schema: {
      sections: [
        standardInspectionSection('earthing_lightning', 'منظومة التأريض ومانعة الصواعق', [
          ['earth_pit_rod', 'حفرة التأريض وقضيب النحاس ومواد التحسين'],
          ['copper_conductor', 'مقطع وسلامة موصل النحاس والربط بالنحاسيات'],
          ['panel_earth_bus', 'ربط نظام التأريض باللوحة الرئيسية'],
          ['minaret_air_terminal', 'تثبيت مانعة الصواعق أعلى المنارة والنازل المعزول'],
          ['earth_resistance_ok', 'قبول قراءة مقاومة التأريض'],
        ], [numField('earth_ohm', 'قراءة مقاومة التأريض', 'أوم', 'مثال: 1.8')]),
      ],
    },
  },
  {
    code: 'F18',
    formNumber: 18,
    title: 'التكييف والتهوية',
    categoryCode: 'mep_insulation',
    categoryLabel: 'التأسيسات والعزل',
    description: 'استلام تأسيسات النحاس والصرف ومجاري الهواء والوحدات والتشغيل لكل وحدة تكييف.',
    schema: {
      sections: [
        standardInspectionSection(
          'hvac_units',
          'فحص وحدات التكييف والتأسيس (حسب الوحدة / المنطقة)',
          [
            ['copper_insulation', 'مواسير النحاس وسماكتها والعزل الحراري'],
            ['condensate_drain', 'مواسير تصريف مياه التكييف وميولها واختبارها'],
            ['ducts_grilles', 'مجاري الهواء (الدكت) والجريلات إن وجدت'],
            ['unit_mounting', 'تثبيت الوحدة الداخلية والخارجية والقواعد المطاطية'],
            ['cooling_test', 'اختبار التبريد ومستوى الصوت وعدم التسرب'],
          ],
          [
            numField('capacity_btu_ton', 'السعة التبريدية', 'طن'),
            numField('supply_temp_c', 'درجة هواء التبريد', '°م'),
          ],
          {
            repeatable: true,
            contextLabel: 'وحدة التكييف / المنطقة',
            defaultContexts: [{ contextKey: 'ac_1', label: 'مكيف الصحن 1' }],
          },
        ),
        standardInspectionSection('ventilation_fans', 'مراوح الشفط والتهوية', [
          ['wc_exhaust_fans', 'تركيب وتشغيل مراوح شفط دورات المياه'],
          ['fresh_air_check', 'تأكد من كفاءة التهوية وعدم ارتداد الروائح'],
        ]),
      ],
    },
  },
  {
    code: 'F19',
    formNumber: 19,
    title: 'الصوتيات وكاميرات المراقبة',
    categoryCode: 'mep_insulation',
    categoryLabel: 'التأسيسات والعزل',
    description: 'استلام تمديدات السماعات والمايكات والمكسر وكاميرات المراقبة وجهاز التسجيل.',
    schema: {
      sections: [
        standardInspectionSection('sound_system', 'نظام الصوتيات', [
          ['speaker_cables', 'تمديدات أسلاك السماعات الداخلية والخارجية (المنارة)'],
          ['indoor_speakers', 'توزيع وتثبيت السماعات الداخلية وتوجيهها'],
          ['outdoor_horns', 'تثبيت سماعات المنارة ومقاومتها للعوامل الجوية'],
          ['mixer_mics', 'تركيب جهاز الصوت (المكسر) ومايكات المحراب والمنبر'],
          ['clarity_no_feedback', 'اختبار نقاء الصوت وعدم وجود صدى أو صفير'],
        ]),
        standardInspectionSection('cctv_system', 'نظام كاميرات المراقبة', [
          ['cctv_cabling', 'تمديدات الكاميرات (UTP/Coax) والكهرباء'],
          ['camera_angles', 'تثبيت الكاميرات ومراجعة زوايا التغطية والخصوصية'],
          ['nvr_storage_test', 'تشغيل جهاز التسجيل (NVR/DVR) ومراجعة التخزين'],
        ]),
      ],
    },
  },
  {
    code: 'F20',
    formNumber: 20,
    title: 'عزل السطح المائي والحراري',
    categoryCode: 'mep_insulation',
    categoryLabel: 'التأسيسات والعزل',
    description: 'استلام خرسانة الميول والعزل المائي والحراري واختبار الغمر للأسطح.',
    schema: {
      sections: [
        standardInspectionSection('roof_insulation', 'طبقات العزل المائي والحراري', [
          ['surface_cleaning', 'تنظيف السطح ومعالجة التعشيش ورقبة الزجاجة'],
          ['foam_slope_screed', 'خرسانة الميول الرغوية باتجاه المزاريب'],
          ['primer_waterproof', 'البرايمر والعزل المائي (لفائف / فوم) ورفع الوزرة'],
          ['thermal_boards', 'ألواح العزل الحراري المعتمدة بسماكتها'],
          ['geotextile_layer', 'طبقة الفلتر (جيوتكستايل) فوق العزل'],
          ['drain_outlets_sealed', 'إحكام العزل حول المزاريب والفتحات'],
          ['flood_test_48h', 'اختبار الغمر بالماء وعدم وجود تسرب أو رطوبة'],
        ], [numField('flood_test_hours', 'مدة اختبار الغمر', 'ساعة', '48')]),
      ],
    },
  },

  // =========================================================================
  // 4. التشطيبات (21 استمارة: F21 - F41)
  // =========================================================================
  {
    code: 'F21',
    formNumber: 21,
    title: 'اللياسة الداخلية والخارجية',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام الطرطشة والشبك والبؤج والأوتار واللياسة والزوايا والرش.',
    schema: {
      sections: [
        standardInspectionSection('plaster_prep', 'التجهيز والطرطشة والبؤج', [
          ['wall_cleaning_wetting', 'تنظيف الجدران ورشها قبل الطرطشة'],
          ['mesh_joints', 'تركيب شبك الفايبر / المعدن بين الخرسانة والبلوك'],
          ['corner_beads', 'تركيب زوايا اللياسة عند الأركان والفتحات'],
          ['spatter_dash', 'جودة الطرطشة المسمارية والتغطية الكاملة'],
          ['dots_screed_plumb', 'وزن البؤج والأوتار والتربيع'],
        ]),
        standardInspectionSection('plaster_finish', 'التلييس والاستلام النهائي', [
          ['surface_flatness', 'استواء السطح بالقدّة الأفقية والرأسية'],
          ['thickness_uniform', 'انتظام السماكة وخلوها من التطبيل والتشققات'],
          ['window_door_reveals', 'ضبط حلقان وبطنيات الفتحات والعلب الكهربائية'],
          ['curing_3days', 'الرش بالماء لمدة 3 أيام على الأقل'],
        ]),
      ],
    },
  },
  {
    code: 'F22',
    formNumber: 22,
    title: 'اللياسة حسب المناطق',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'مصفوفة متابعة اللياسة لكل منطقة أو غرفة (قاعة الصلاة، المصلى النسائي، غرف السكن...) بسياقات مستقلة.',
    schema: {
      sections: [
        standardInspectionSection(
          'plaster_by_zone',
          'متابعة اللياسة لكل منطقة / غرفة',
          [
            ['mesh_corners', 'الشبك والزوايا'],
            ['spatter_dash', 'الطرطشة المسمارية'],
            ['dots_leveling', 'البؤج والأوتار والتربيع'],
            ['plaster_coat', 'تنفيذ طبقة اللياسة والاستواء'],
            ['water_curing', 'الرش والمعالجة المائية'],
          ],
          [numField('approx_area_m2', 'المساحة التقريبية', 'م²')],
          {
            repeatable: true,
            contextLabel: 'المنطقة / الغرفة',
            defaultContexts: [
              { contextKey: 'prayer_hall', label: 'قاعة الصلاة الرئيسية' },
              { contextKey: 'imam_room_1', label: 'سكن الإمام — غرفة 1' },
            ],
            description: 'أضف سياقًا لكل غرفة أو منطقة (حتى مع تشابه أسماء الغرف بين سكن الإمام والمؤذن).',
          },
        ),
      ],
    },
  },
  {
    code: 'F23',
    formNumber: 23,
    title: 'الألمنيوم والشبابيك',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام مقاطع الألمنيوم والزجاج المزدوج والتثبيت والسيليكون والإكسسوارات.',
    schema: {
      sections: [
        standardInspectionSection(
          'aluminum_windows',
          'فحص الشبابيك وقطاعات الألمنيوم (حسب الموقع / الواجهة)',
          [
            ['profile_color_gauge', 'مطابقة قطاع الألمنيوم وسماكته ولونه'],
            ['double_glazing', 'الزجاج المزدوج والعزل الحراري والمطاط'],
            ['plumb_anchoring', 'وزنية الإطار والتثبيت المحكم'],
            ['silicone_sealing', 'إحكام السيليكون الخارجي والداخلي ضد الماء والغبار'],
            ['locks_screens', 'سلامة الأقفال والمفصلات وشبك الحشرات'],
          ],
          [],
          {
            repeatable: true,
            contextLabel: 'الواجهة / مجموعة النوافذ',
            defaultContexts: [{ contextKey: 'front_facade', label: 'الواجهة الرئيسية' }],
          },
        ),
      ],
    },
  },
  {
    code: 'F24',
    formNumber: 24,
    title: 'الواجهات الخارجية',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام تكسية الواجهات الخارجية (حجر / بروفايل / جي آر سي) والميول والزخارف.',
    schema: {
      sections: [
        standardInspectionSection(
          'exterior_facades',
          'فحص الواجهات الخارجية (حسب الجهة)',
          [
            ['substrate_ready', 'جهوزية واستواء السطح قبل التشطيب'],
            ['cladding_material', 'مطابقة مواد الواجهة واللون والنقشة المعتمدة'],
            ['fixing_mechanical', 'سلامة التثبيت الميكانيكي / اللاصق للكسوة'],
            ['joints_alignment', 'استقامة الخطوط والفواصل والزوايا'],
            ['cleaning_sealant', 'التنظيف وحماية السطح من الأمطار'],
          ],
          [],
          {
            repeatable: true,
            contextLabel: 'جهة الواجهة',
            defaultContexts: [{ contextKey: 'main_elevation', label: 'الواجهة الأمامية' }],
          },
        ),
      ],
    },
  },
  {
    code: 'F25',
    formNumber: 25,
    title: 'ألواح الطين',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام توريد وتثبيت وتشطيب ألواح الطين / التكسيات التراثية والزوايا.',
    schema: {
      sections: [
        standardInspectionSection('clay_panels', 'توريد وتركيب ألواح الطين', [
          ['panels_approved', 'مطابقة العينة المعتمدة واللون والسماكة'],
          ['surface_prep', 'جهوزية الجدار ونظافته'],
          ['adhesive_fixing', 'جودة اللصق والتثبيت وخلوها من الفراغات'],
          ['joints_finish', 'تناسق الفواصل والزوايا والنظافة النهائية'],
        ]),
      ],
    },
  },
  {
    code: 'F26',
    formNumber: 26,
    title: 'الأسقف الجبسية',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام الشاسيه المعدني وألواح الجبس المقاوم للرطوبة والفتحات والمعجون.',
    schema: {
      sections: [
        standardInspectionSection(
          'gypsum_ceilings',
          'الأسقف الجبسية المستعارة (حسب المنطقة)',
          [
            ['metal_grid_hangers', 'توزيع التيش والجسور المعدنية وسماكتها'],
            ['mep_clearance', 'مراجعة تمديدات الكهرباء والتكييف قبل التقفيل'],
            ['board_type_ok', 'استخدام الألواح المناسبة (أخضر مقاوم للرطوبة للحمامات)'],
            ['level_shadow_gap', 'استواء المنسوب وفتحات الإنارة والصيانة وفتحات التكييف'],
            ['tape_putty_sanding', 'الشطرطون والمعجون والصنفرة دون تموجات'],
          ],
          [],
          {
            repeatable: true,
            contextLabel: 'منطقة السقف الجبسي',
            defaultContexts: [{ contextKey: 'main_hall_ceiling', label: 'سقف قاعة الصلاة' }],
          },
        ),
      ],
    },
  },
  {
    code: 'F27',
    formNumber: 27,
    title: 'بورسلان جدران الحمامات والمواضي',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام تركيب بورسلان حوائط دورات المياه والمواضي والزوايا والترويبة لكل دورة مياه.',
    schema: {
      sections: [
        standardInspectionSection(
          'wc_wall_porcelain',
          'بورسلان الجدران (حسب دورة المياه / المواضي)',
          [
            ['wall_plaster_waterproof', 'جهوزية الجدار والعزل المائي حول المناطق الرطبة'],
            ['adhesive_full_bed', 'استخدام الغراء المعتمد والتغطية الكاملة دون تطبيل'],
            ['plumb_spacers', 'الوزنية الرأسية والفواصل بالصلايب'],
            ['miter_trims_cuts', 'جودة القص حول الخلاطات والأفياش والزوايا (شطف 45° / فريم)'],
            ['grout_cleaning', 'الترويبة المقاومة للماء والتنظيف النهائي'],
          ],
          [],
          {
            repeatable: true,
            contextLabel: 'دورة المياه / المواضي',
            defaultContexts: [{ contextKey: 'wudu_area', label: 'منطقة المواضي' }],
          },
        ),
      ],
    },
  },
  {
    code: 'F28',
    formNumber: 28,
    title: 'رخام حوائط وأعمدة المسجد والمحراب',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام تكسية رخام المحراب والأعمدة والوزرات والجدران والتثبيت والجلي.',
    schema: {
      sections: [
        standardInspectionSection('marble_walls_mihrab', 'رخام الحوائط والأعمدة والمحراب', [
          ['marble_sample_veins', 'مطابقة نوع الرخام واللون وتناسق العروق'],
          ['mechanical_or_adhesive', 'التثبيت الميكانيكي / المونة البيضاء حسب الارتفاع'],
          ['mihrab_symmetry', 'تناظر وتعامد رخام المحراب والأعمدة'],
          ['joints_polishing', 'التلحيم بالبوليستر/الجولي والتلميع والنظافة'],
        ]),
      ],
    },
  },
  {
    code: 'F29',
    formNumber: 29,
    title: 'أرضيات حمامات المسجد ودورات المياه',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام عزل واختبار وميول وتبليط أرضيات الحمامات والمواضي لكل دورة مياه.',
    schema: {
      sections: [
        standardInspectionSection(
          'wc_floors',
          'أرضيات الحمامات والمواضي (حسب الوحدة)',
          [
            ['floor_waterproofing', 'العزل المائي للأرضية واختبار الغمر'],
            ['anti_slip_tile', 'استخدام بلاط مانع للانزلاق معتمد'],
            ['drain_slope_test', 'اختبار الميول بالماء نحو الصفاية دون تجمّع'],
            ['grout_sealing', 'الترويبة العازلة والتنظيف'],
          ],
          [],
          {
            repeatable: true,
            contextLabel: 'دورة المياه / المواضي',
            defaultContexts: [{ contextKey: 'wc_floor_1', label: 'دورة مياه 1' }],
          },
        ),
      ],
    },
  },
  {
    code: 'F30',
    formNumber: 30,
    title: 'الأرصفة الخارجية والإنترلوك',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام دك التربة والبردورات وفرشة الرمل وتركيب وميول الإنترلوك.',
    schema: {
      sections: [
        standardInspectionSection('interlock_sidewalks', 'الأرصفة والبردورات والإنترلوك', [
          ['subbase_compaction', 'دك طبقة الأساس والرص قبل التركيب'],
          ['curbstone_alignment', 'استقامة ومناسيب البردورات وخرسانة تثبيتها'],
          ['sand_bed_slope', 'فرشة الرمل والميول لتصريف مياه الأمطار'],
          ['interlock_pattern', 'تناسق التركيب والقص عند الأطراف والدمك بالهزاز'],
          ['joint_sand_fill', 'تعبئة الفواصل بالرمل الناعم'],
        ]),
      ],
    },
  },
  {
    code: 'F31',
    formNumber: 31,
    title: 'البلاط للأرضيات أسفل الفرش',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام منسوب واستواء بلاط أو صبة الأرضية أسفل السجاد بقاعة الصلاة.',
    schema: {
      sections: [
        standardInspectionSection('under_carpet_tiles', 'أرضيات أسفل السجاد والفرش', [
          ['subfloor_clean', 'تنظيف الأرضية وضبط المنسوب الموحد'],
          ['tile_flatness', 'استواء البلاط بالقدّة وعدم وجود تطبيل أو بروز حواف (تسنين)'],
          ['grout_filled', 'تعبئة جميع الفواصل والتنظيف التام قبل الفرش'],
          ['floor_boxes_flush', 'مساواة علب الكهرباء والصوتيات الأرضية لمنسوب البلاط'],
        ]),
      ],
    },
  },
  {
    code: 'F32',
    formNumber: 32,
    title: 'بلاط الأسطح',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام بلاط السطح وفواصل التمدد والنعلات وميول الصرف إلى المزاريب.',
    schema: {
      sections: [
        standardInspectionSection('roof_tiles', 'تبليط السطح وفواصل التمدد', [
          ['insulation_protected', 'حماية العزل قبل فرد الدفان والبلاط'],
          ['slope_to_drains', 'اختبار الميول بالماء باتجاه المزاريب'],
          ['expansion_joints', 'تنفيذ فواصل التمدد وتعبئتها بالماستيك المرن'],
          ['skirting_sealing', 'تركيب النعلة حول السترة وتكحيلها جيدًا'],
        ]),
      ],
    },
  },
  {
    code: 'F33',
    formNumber: 33,
    title: 'بورسلان أرضيات السكن',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'متابعة تركيب بورسلان أرضيات سكن الإمام والمؤذن والوزرات مع متابعة يومية (3 أيام).',
    schema: {
      sections: [
        standardInspectionSection(
          'residence_porcelain',
          'بورسلان أرضيات السكن (حسب الغرفة / اليوم)',
          [
            ['tile_matching', 'مطابقة لون ومقاس وتون البورسلان'],
            ['level_lippage', 'استواء السطح وخلوه من التسنين والتطبيل'],
            ['spacers_grout', 'انتظام الفواصل والترويبة والنعلة الجانبية'],
            ['cleaning_protection', 'التنظيف والحماية بعد التركيب'],
          ],
          [],
          {
            repeatable: true,
            contextLabel: 'اليوم / الغرفة',
            defaultContexts: daysContexts(3, 'يوم المتابعة'),
          },
        ),
      ],
    },
  },
  {
    code: 'F34',
    formNumber: 34,
    title: 'درج المنارة',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام تشطيب وتكسية وأمان درجات درج المنارة والإنارة الداخلية.',
    schema: {
      sections: [
        standardInspectionSection('minaret_stairs', 'درج المنارة الداخلي', [
          ['riser_tread_uniform', 'انتظام ارتفاع القائمة وعرض النائمة'],
          ['anti_slip_nosing', 'شطف الحواف أو شرائط منع الانزلاق'],
          ['handrail_safety', 'تثبيت الدرابزين / المقبض وسلامته'],
          ['stair_lighting', 'تشغيل الإنارة الداخلية للدرج'],
        ]),
      ],
    },
  },
  {
    code: 'F35',
    formNumber: 35,
    title: 'رخام أرضيات المسجد',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام توريد وتركيب وجلي وتلميع رخام المداخل والأروقة وأرضيات المسجد.',
    schema: {
      sections: [
        standardInspectionSection('mosque_floor_marble', 'رخام أرضيات المسجد', [
          ['marble_spec', 'مطابقة نوع وسماكة الرخام وتناسق العروق'],
          ['mortar_no_hollow', 'استواء التركيب وخلو الألواح من التطبيل'],
          ['joints_color_match', 'معالجة الفواصل بلون مطابق للرخام'],
          ['grinding_polishing', 'الجلي والتلميع والكريستال والحماية'],
        ]),
      ],
    },
  },
  {
    code: 'F36',
    formNumber: 36,
    title: 'رخام بسطات المداخل وسلالم المسجد',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام رخام البسطات والدرج الخارجي ومنحدرات ذوي الإعاقة وميول الأمطار.',
    schema: {
      sections: [
        standardInspectionSection('entrance_marble_steps', 'بسطات المداخل والسلالم ومنحدرات الوصول', [
          ['step_dimensions', 'انتظام مقاسات الدرج والبسطة والمنسوب'],
          ['anti_slip_grooves', 'تنفيذ فرزات منع الانزلاق للدرج الخارجي'],
          ['accessible_ramp', 'مطابقة منحدر ذوي الإعاقة وكبار السن وميوله'],
          ['rain_slope', 'ميول خارجي طفيف لتصريف مياه الأمطار'],
        ]),
      ],
    },
  },
  {
    code: 'F37',
    formNumber: 37,
    title: 'رخام درج السكن',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام رخام درج سكن الإمام والمؤذن والنعلات والدرابزين.',
    schema: {
      sections: [
        standardInspectionSection('residence_stair_marble', 'رخام درج السكن', [
          ['tread_riser_ok', 'استقامة القوائم والنوائم والزاوية'],
          ['skirting_match', 'تناسق النعلات الجانبية وقفل الفواصل'],
          ['handrail_installed', 'تثبيت الدرابزين بارتفاع آمن'],
          ['polish_clean', 'الجلي والتنظيف النهائي'],
        ]),
      ],
    },
  },
  {
    code: 'F38',
    formNumber: 38,
    title: 'سلم المنارة',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'فحص سلم الصيانة المعدني/الثابت لأعلى المنارة ومثبتاته وقفص الحماية.',
    schema: {
      sections: [
        standardInspectionSection('minaret_ladder', 'سلم الصيانة العلوي للمنارة', [
          ['steel_galvanized', 'جلفنة/طلاء السلم المقاوم للصدأ وسماكة القطاعات'],
          ['anchoring_bolts', 'متانة التثبيت في الخرسانة بمسامير تثبيت معتمدة'],
          ['safety_cage', 'سلامة قفص الحماية أو نقاط الربط الآمن'],
          ['access_hatch', 'إحكام باب / غطاء فتحة الصعود لمنع دخول المطر'],
        ]),
      ],
    },
  },
  {
    code: 'F39',
    formNumber: 39,
    title: 'الأبواب',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام الحلوق والضلف والمفصلات والأقفال والدفاش لكل باب (خشب / حديد / ألمنيوم / WPC).',
    schema: {
      sections: [
        standardInspectionSection(
          'doors_check',
          'فحص الأبواب والإكسسوارات (حسب الباب / الموقع)',
          [
            ['frame_plumb_fixed', 'وزنية الحلق وتثبيته ومعالجة الفراغ بالفوم/المونة'],
            ['leaf_spec_finish', 'مطابقة خامة ولون وسماكة ضلفة الباب'],
            ['hinges_alignment', 'المفصلات وسلاسة الفتح والإغلاق دون احتكاك'],
            ['locks_closers_stops', 'الأقفال والمقابض والدفاش والمصدات الأرضية'],
          ],
          [
            {
              key: 'door_material',
              label: 'نوع الباب',
              type: 'select',
              options: ['خشب', 'حديد', 'ألمنيوم', 'WPC / مقاوم للماء'],
            },
          ],
          {
            repeatable: true,
            contextLabel: 'موقع / نوع الباب',
            defaultContexts: [{ contextKey: 'main_door', label: 'المدخل الرئيسي' }],
          },
        ),
      ],
    },
  },
  {
    code: 'F40',
    formNumber: 40,
    title: 'الدهانات',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'متابعة مراحل الأساس والمعجون والوجه الأول والوجه النهائي للدهانات حسب المنطقة.',
    schema: {
      sections: [
        standardInspectionSection(
          'painting_coats',
          'مراحل الدهانات الداخلية والخارجية (حسب المنطقة)',
          [
            ['sanding_primer', 'الصنفرة وتنظيف السطح ووجه الأساس (برايمر)'],
            ['putty_coat_1', 'وجه المعجون الأول والصنفرة'],
            ['putty_coat_2', 'وجه المعجون الثاني والصنفرة وتلقيط العيوب'],
            ['paint_coat_1', 'وجه الدهان الأول المعتمد'],
            ['paint_final_coat', 'الوجه النهائي وتجانس اللون وخلوه من التموج واللطخات'],
            ['edges_cleanup', 'القص النظيف عند الزوايا والعلب وتنظيف الأرضيات'],
          ],
          [textField('paint_code', 'كود اللون والشركة', 'مثال: جوتن 1001')],
          {
            repeatable: true,
            contextLabel: 'المنطقة / الجدار',
            defaultContexts: [{ contextKey: 'prayer_hall_walls', label: 'جدران قاعة الصلاة' }],
          },
        ),
      ],
    },
  },
  {
    code: 'F41',
    formNumber: 41,
    title: 'لوحة المشروع واللوحات الإرشادية',
    categoryCode: 'finishing',
    categoryLabel: 'التشطيبات',
    description: 'استلام لوحة اسم المسجد واللوحات الإرشادية (المواضي، المصلى النسائي، المخارج، السلامة).',
    schema: {
      sections: [
        standardInspectionSection('signage_check', 'لوحة المسجد واللوحات الإرشادية', [
          ['mosque_main_sign', 'لوحة اسم المسجد الرئيسية (المقاس والخط والإضاءة)'],
          ['directional_signs', 'اللوحات الإرشادية (دورات المياه، المصلى النسائي، المداخل)'],
          ['safety_exit_signs', 'لوحات السلامة ومخارج الطوارئ واللوحات التحذيرية'],
          ['fixing_visibility', 'متانة التثبيت والارتفاع المناسب ووضوح الرؤية'],
        ]),
      ],
    },
  },
]
