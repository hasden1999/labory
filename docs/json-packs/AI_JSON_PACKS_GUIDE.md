<div dir="rtl" style="text-align: right; direction: rtl;">

# دليل ومواصفات حزم JSON القابلة للتوليد بالذكاء الاصطناعي — Labryo LIMS

هذا الدليل يحدّد القواعد الصارمة، والقياسات المعتمدة، والمخططات (`JSON Schema`)، والأمثلة الاصطناعية الكاملة لتوليد ملفات `JSON` صالحة وآمنة لنظام **Labryo LIMS** عبر **مسارين مستقلين تماماً**:

1. **المسار الأول (`labryo.appearance.v1`):** تصميم مرن **للمظهر فقط** (الترويسة، التذييل، الزخرفة الجانبية، الألوان، الخطوط المدمجة، توزيع المشرفَين المتجاورَين بأحجام مستقلة للأسماء، ومقاسات `A4` و`A5`) — **يُحظر فيه نقل هوية المختبر أو بيانات المرضى أو الصور أو الروابط**.
2. **المسار الثاني (`labryo.simple_test_form.v1`):** تعريف **فحص بسيط مخصص** (مثل مسحة إفرازات الثدي `Breast Discharge` بأربعة أسطر: وصف + عدد + وحدة، أو مسحة أذن/عين/جرح) يدخل الدليل (`TestCatalog`) وشاشات إدخال النتائج والطباعة — **دون تعقيد الفورمات السريرية المدمجة (`CBC`/`S.F.A`/`OGTT`)**.

---

## قواعد الأمان والتحقق الصارم (تنطبق على المسارين معاً)

يرفض المحرك أي ملف `JSON` يخالف أياً من القواعد التالية فوراً قبل المعاينة أو الحفظ:

- **الحجم الأقصى للملف:** `48 KB` (`49,152` بايت).
- **منع الأكواد نهائياً:** يُمنع وجود أي وسوم `HTML`/`SVG` (`<`, `>`) أو `JavaScript` (`javascript:`, `vbscript:`, `on*=`) أو حقن `CSS` (`expression(`, `@import`, `url(`, `;`, `{`, `}`).
- **منع الروابط الخارجية والملفات المضمنة:** يُمنع وجود أي رابط (`http://`, `https://`, `//`, `ftp://`, `file://`) أو `data:` URI (لا صور `base64` ولا خطوط خارجية).
- **منع تلوث النماذج (`Prototype Pollution`):** يُرفض وجود المفاتيح `__proto__`, `constructor`, `prototype` على أي مستوى.
- **ممنوع البيانات الحقيقية (`Zero PHI / Zero Real Identity`):** يجب أن تكون كل الأمثلة المولّدة اصطناعية تماماً، ويُحظر إدخال أسماء مختبرات أو أطباء أو هواتف أو عناوين أو بيانات مرضى حقيقية داخل ملفات المظهر.

---

## المسار الأول: حزمة المظهر المرن (`labryo.appearance.v1`)

- **المخطط الرسمي:** `docs/json-packs/appearance-theme.schema.json`
- **أمثلة اصطناعية جاهزة:**
  - `docs/json-packs/examples/appearance-classic-dual-supervisors.json` (`A4` مع زخرفة جانبية ومشرفَين متجاورَين)
  - `docs/json-packs/examples/appearance-a5-modern-compact.json` (`A5` مدمج)

### الحقول المحظورة نهائياً في المسار الأول (هوية وبيانات حساسة)
إذا وُجد أي مفتاح من المفاتيح التالية داخل ملف المظهر يُرفض الملف بالكامل:
`labName`, `labNameEn`, `labSubtitle`, `labTagline`, `supervisors`, `doctorName`, `doctorTitle`, `phone`, `whatsappNumber`, `address`, `workingHours`, `labLicense`, `accreditationBadge`, `reportFooter`, `logoUrl`, `customLetterheadUrl`, `customStampUrl`, `watermarkImage`, `watermarkText`, `currency`, `authMode`, `patientName`, `patientPhone`, `sampleNumber`.

### القياسات والحدود الرقمية المعتمدة (`A4` و`A5`)

| الخاصية | النطاق المسموح | القيمة القياسية `A4` | القيمة القياسية `A5` | ملاحظات الطابعة |
|---|---|---|---|---|
| `paperSize` | `"A4"` \| `"A5"` | `"A4"` | `"A5"` | حجم الورقة الافتراضي |
| `topMarginMm` / `bottomMarginMm` | `4` – `35` mm | `8` – `12` mm | `6` – `10` mm | أقل من `8mm` يظهر تحذير هامش طابعة |
| `leftMarginMm` / `rightMarginMm` | `3` – `25` mm | `8` – `12` mm | `6` – `10` mm | يُنصح بزيادة الهامش عند تفعيل الزخرفة الجانبية |
| `headerPaddingY` | `0` – `36` px | `8` – `14` px | `4` – `8` px | الحشوة الرأسية للترويسة |
| `labNameFontSize` | `16` – `32` px | `24` – `28` px | `18` – `22` px | خط اسم المختبر في الترويسة |
| `testNameFontSize` / `resultValueFontSize` | `9` – `20` px | `13` – `14.5` px | `11` – `12.5` px | أحجام خطوط جدول النتائج |
| `unitFontSize` / `refRangeFontSize` | `8.5` – `18` px | `12` – `13` px | `10` – `11.5` px | الوحدة والمعدل الطبيعي |
| `specialFormFontSize` | `10` – `20` px | `14` px | `12` – `13` px | يتجاوز `16px` على `A5` يطلق تحذير تمدد |
| `specialFormLineSpacingPct` | `80` – `150` % | `100` % | `95` – `100` % | تباعد الأسطر للفورمات الجاهزة |
| `contactFontSize` | `9` – `16` px | `12` px | `10.5` px | شريط التواصل السفلي/العلوي |
| `sideOrnamentWidthPx` | `10` – `28` px | `18` – `22` px | `12` – `16` px | عرض الزخرفة الجانبية المتجهية الآمنة |

### توزيع المشرفَين المتجاورَين (`supervisorsLayout`)
يتحكم هذا القسم **بالمظهر والتوزيع فقط** بينما تُقرأ أسماء وألقاب المشرفَين دائماً من هوية المختبر المحفوظة محلياً:

| الحقل | القيم المسموحة | الغرض |
|---|---|---|
| `mode` | `"default"` \| `"side_by_side"` \| `"split_edges"` \| `"two_columns"` \| `"stacked"` | `split_edges` يضع المشرف الأول يميناً والثاني يساراً (كما في الفورمات الكلاسيكية)؛ `side_by_side` / `two_columns` يعرضهما متجاورَين بالتساوي |
| `placement` | `"inherit"` \| `"header"` \| `"footer"` \| `"both"` \| `"none"` | موضع ظهور كتلة المشرفَين |
| `primaryNameFontSizePx` | `9` – `22` px | حجم خط اسم **المشرف الأول** بشكل مستقل |
| `secondaryNameFontSizePx` | `9` – `22` px | حجم خط اسم **المشرف الثاني** بشكل مستقل |
| `titleFontSizePx` | `8` – `16` px | حجم خط اللقب/التخصص أسفل الاسم |
| `distribution` | `"space_between"` \| `"even_columns"` \| `"center_pair"` \| `"compact"` | توزيع المسافة بين المشرفَين |
| `gapPx` | `6` – `48` px | الفاصل الأفقي بين المشرفَين |
| `showDivider` | `true` \| `false` | إظهار فاصل عمودي رفيع بين المشرفَين |
| `alignment` | `"center"` \| `"right"` \| `"left"` | محاذاة النص داخل كل بطاقة مشرف |

### القيم المسموحة للخطوط والزخارف (بدون إضافة خطوط جديدة)
- **الخطوط المدمجة المسموحة (`fontFamily`):**
  `"Alexandria"`, `"Cairo"`, `"Tajawal"`, `"Almarai"`, `"IBM Plex Sans Arabic"`, `"Noto Kufi Arabic"`, `"Readex Pro"`, `"Changa"`, `"Rubik"`, `"Amiri"`, `"Inter"`, `"Segoe UI"`, `"Arial"`.
- **خط الترويسة (`headerFontFamily`):** نفس القائمة أعلاه أو `"SAME"`.
- **الزخرفة الجانبية الآمنة (`sideOrnamentStyle`):**
  `"none"`, `"classic_vine"`, `"geometric_strip"`, `"double_rule"`, `"clinical_dots"`.
- **الألوان:** صيغة Hex قياسية فقط (`#RGB` أو `#RRGGBB`).

---

## المسار الثاني: حزمة الفحص البسيط المخصص (`labryo.simple_test_form.v1`)

- **المخطط الرسمي:** `docs/json-packs/simple-test-form.schema.json`
- **أمثلة اصطناعية جاهزة:**
  - `docs/json-packs/examples/simple-form-breast-discharge.json` (فحص إفرازات الثدي بـ 4 أسطر: وصف + عدد + وحدة `HPF`)
  - `docs/json-packs/examples/simple-form-ear-swab.json` (فحص مسحة الأذن المباشرة)

### قيود التسمية ومنع التعارض مع الفورمات الأصلية
- يجب أن يبدأ `packMeta.packId` بالبادئة `custom-form-` (أحرف إنجليزية صغيرة وأرقام وشرطات فقط).
- يجب أن يبدأ `testCatalog.id` بالبادئة `custom-test-`.
- **ممنوع استخدام رموز الفورمات السريرية المدمجة:** `CBC`, `FBC`, `GUE`, `URINE`, `GSE`, `STOOL`, `SFA`, `SEMEN`, `AMH`, `BHCG`, `HCG`, `OGTT`, `COAG`, `HVS`, `CULTURE`, `BLOOD-FILM`, `BODY-FLUID`, `STONE`.

### أنواع الحقول البسيطة المدعومة (`fields[i].kind`) — حد أقصى `16` حقلاً
1. `"descriptor_count_unit"`: سطر مركّب مثل `Pus cell : FEW ( 3 - 4 ) HPF` يتضمن خيارات وصف (`descriptorOptions`) وخيارات عدد/مدى (`countOptions`) ووحدة (`unit`) وحدّاً اختيارياً للشذوذ (`abnormalDescriptors`, `maxNormalCount`).
2. `"bracketed_value"`: سطر قيمة داخل أقواس مثل `Epithelial Cell : ( NIL )` مع خيارات سريعة (`options`).
3. `"text"`: سطر نصي مع خيارات سريعة مثل `Others : NO SEEN OTHERS`.
4. `"select"`: قائمة اختيار مغلقة بخيارات محددة.

### حماية النتائج السابقة والتعديل المحلي والاستعادة
- يُحفظ تعريف الحزمة الأصلية المستوردة كسجل **ثابت (`baseline`)** داخل بيانات المختبر (`Settings.extendedJson`) والمشمولة بالنسخ الاحتياطي و`ConfigLock`.
- يمكن للمختبر تعديل العنوان أو النمط أو الأسطر أو الخيارات محلياً؛ فيرتفع `localVersion` ويُحفظ الإصدار السابق في `versionHistory`، ويمكن الاستعادة إلى `baseline` بنقرة واحدة في أي وقت.
- عند حفظ نتيجة مريض لهذا الفحص، تُحفظ داخل `SampleTest.resultValue` لقطة مجمدة (`_snapshot`) من تعريف الفورمة وقت الإدخال؛ فلا تتأثر النتائج أو التقارير السابقة بأي تعديل أو استعادة لاحقة حتى بعد الأرشفة السنوية.

</div>
