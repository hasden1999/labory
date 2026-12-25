# سجل التغييرات والترقيات (CHANGELOG)

جميع التغييرات الموثقة هنا خضعت لاختبارات انحدار صارمة وتم فحصها لضمان استقرار النظام وبيانات المختبر الطبية بنسبة 100%.

## [2.6.4] - 2026-12-25

- **إظهار أول 6 قوالب من المدرسة المعمارية الجديدة في مصمم الفورمة، وإخفاء أسماء الفورمات في معالج التثبيت لأول مرة مع اعتماد «المدار المطبعي» تلقائياً دون المساس بالمستخدمين الحاليين (`apps/web/src/components/workspace/designer/{ArchitecturalPresetsGallery,Step1TemplateColors,designerState}.ts(x)`, `apps/web/src/components/{LabOnboardingModal,LabContext}.tsx`, `apps/web/src/lib/repos/settingsLicenseRepo.ts`, `apps/web/src/app/api/samples/[id]/print/{ReportShellCss,ArchitecturalTemplates}.ts`, `tools/{build-standalone-installer,build-legacy-installer}.js`, `tests/unit/{defaultFormPreset,firstRunTrialAndOnboarding}.test.ts`, `tests/live/segments/05_printing_pdf_designer_and_verify.live.ts`):**
  - **أول 6 عناصر معمارية في مصمم الفورمة:** استبدال الأزرار الستة المقترحة القديمة قبل زر «كل القوالب (39)» في `Step1TemplateColors.tsx` بأول 6 قوالب من المدرسة المعمارية الجديدة (`ARCHITECTURAL_HEADER_OPTIONS.slice(0, 6)`: المدار المطبعي، العمود السويسري، الملكي البغدادي، الطية السداسية، الموجة العضوية، الأجنحة الدبلوماسية) عبر المكوّن المشترك `ArchitecturalPresetCard` مع معايناتها المصغّرة، وبقاء كافة القوالب الـ 39 متاحة عند الضغط على «كل القوالب».
  - **معالج التثبيت لأول مرة والفورمة التلقائية (`المدار المطبعي`):** إزالة قائمة وأسماء الفورمات بالكامل من `LabOnboardingModal.tsx` بحيث لا تُعرض أسماء الفورمات ولا خيار انتقائها عند التثبيت لأول مرة، واعتماد فورمة **المدار المطبعي** (`sana_editorial_sweep` / `SANA_EDITORIAL_SWEEP`) تلقائياً للمختبرات الجديدة (مع إمكانية تعديلها لاحقاً من مصمم الفورمة) والإبقاء الكامل على كافة الإعدادات الافتراضية المحددة سابقاً (الكحلي الملوكي `#1e3a8a`/`#3b82f6`، خط `Alexandria`، شعار `dna_orb_crest`، زخرفة `ecg`، بطاقات `cards`، جدول `zebra`/`gradient`/`RELAXED`، أوزان `bold`، الهوامش `6/5/3/3 mm`، إيقاف الإطار والتذييل والتوقيع، شريط التواصل السفلي `ribbon` `12.5px`)، مع تحديث قاعدة البذرة في سكربتَي المثبّت (`build-standalone-installer.js` و`build-legacy-installer.js`).
  - **حماية إعدادات المستخدمين الحاليين + إصلاحان في محرك الطباعة:** إضافة حماية صريحة في `hydrateSettingsFromRow` لاستنتاج `headerStyle` من `row.reportTemplate` المحفوظ عند عدم وجود `extendedJson.headerStyle` (مع الحفاظ التام على تصميم المستخدم القائم عند إعادة فتح معالج الإعداد)، وإزالة فلتر `grayscale` المكرر من `.report-edge-art-layer` في `ReportShellCss.ts` لتفادي مهلة `Chromium PDF` في وضع `BW_ARROWS` مع `sana_editorial_sweep` (`>15s` → `372ms` بصفر تسربات لونية)، وتكييف الهامش السلبي لشعار `corner_arc_minimal` في `ArchitecturalTemplates.ts` مع الهوامش الضيقة (`3mm`) لمنع أي قص أو فيضان.
  - **التحقق الشامل:** اجتياز `typecheck` (`0` أخطاء)، `lint:boundaries` (`453/0`)، `test:domain` (`4/4`)، `test:unit` (`89/89` شاملاً `defaultFormPreset` و`firstRunTrialAndOnboarding` و`reportDesignerFixes` و`gueGseSfaHistoryAndLayoutLiveDom` و`designerFullSystemLiveDom`)، `test:security` (`13/13`)، `test:acceptance` (`1/1`)، `test:upgrade` (`7/7`, `0` انحراف)، `test:golden` (`6/6`)، وبناء `Next.js 15.5.29` (`Middleware 37.4 kB`).

### إصلاحات السلامة السريرية والصلاحيات والتدقيق — 2026-12-24

- **تقوية شاملة لنظام الصلاحيات والأدوار، توحيد قفل ما بعد الطباعة للأجهزة والشاشة الرئيسية، وترقية سجل التدقيق وتاريخ تعديلات التقارير وسجل التقارير الصادرة (`apps/web/src/lib/rbacPolicy.ts`, `apps/web/src/app/api/samples/[id]/route.ts`, `apps/web/src/app/api/staff/{route,[id]/route}.ts`, `apps/web/src/lib/repos/{inventoryStaffRepo,sampleRepo,deviceRepo}.ts`, `apps/web/src/app/api/settings/route.ts`, `apps/web/src/app/api/auth/login/route.ts`, `apps/web/src/app/api/audit-logs/route.ts`, `apps/web/src/components/{AppShell,common/ReportAmendmentsHistoryModal}.tsx`, `apps/web/src/widgets/unified-workspace/{model/useUnifiedWorkspace,ui/UnifiedActionBar}.ts(x)`, `apps/web/src/app/{patients,audit-logs}/page.tsx`, `tests/security/rbacLockAndAuditHardening.test.ts`):**
  - **حراسة الصلاحيات والأدوار على الخادم والواجهة:** تقييد الحقول في `PATCH /api/samples/[id]` حسب الدور (منع `TECHNICIAN` من تعديل المبالغ والخصومات، منع `RECEPTION`/`ACCOUNTANT` من تعديل الملاحظات والسياق السريري، وحصر الخصم `> 50%` بـ `OWNER`)، ومواءمة `rbacPolicy.ts` لمنع الفني من شفتات الصندوق ومنع المحاسب من `mark-delivered`، وتوحيد مسار `/api/staff` عبر `enforceApiRbac` مع منع تعطيل/تخفيض/حذف آخر `OWNER` نشط على الخادم ومنع تكرار رمز `PIN` بين الموظفين النشطين ومنع تفعيل `MULTI_USER` قبل تسجيل `OWNER` نشط (`400 NO_ACTIVE_OWNER`)، وتمرير `request` في `attachSessionCookie` لراية `Secure`، وإضافة حراسة المسارات حسب الدور (`canRoleAccessRoute`) في `AppShell.tsx` وتحديث `useUnifiedWorkspace.ts` لقراءة الدور من `fetchCurrentAuthSession`.
  - **توحيد قفل ما بعد الطباعة للأجهزة والشاشة الرئيسية:** توسيع `isSampleLockedForAutoOverwrite` في `deviceRepo.ts` لحماية العينات المطبوعة (`printCount > 0` / `printedAt` / `verifiedAt` عند تفعيل `lockReportsAfterPrint`) من الاستبدال الآلي عبر الأجهزة وتحويلها لتعارض مراجعة مع تسجيل `SampleAmendment` عند `forceOverwrite`، وتوثيق الفحوصات الإلحاقية `Add-On` بعد الطباعة كصف متسلسل في `SampleAmendment`، ودعم شارة القفل وإضافة `Add-On` ونافذة التعديل الرسمي (`Amend Report`) مع تعليق الحفظ الصامت للعينات المقفولة في الشاشة الرئيسية `/` (`UnifiedActionBar.tsx`).
  - **ترقية سجل التدقيق وتاريخ التعديلات وسجل التقارير الصادرة:** تسجيل `AuditLog` إلزامي لتعديلات `/api/settings` (شاملاً `authMode` و`lockReportsAfterPrint` بفروقات `oldData/newData`) وإزالة ازدواجية سجلات `STAFF`؛ إنشاء مكوّن `ReportAmendmentsHistoryModal.tsx` وربطه بزر «سجل النسخ» في `/patients` و`/results` و`/samples` لعرض الفروقات واللقطة الكاملة لما قبل التعديل؛ وإضافة وضع `?view=reports` في `/api/audit-logs` وترقية `/audit-logs` بتبويبين («سجل التدقيق والرقابة» + «سجل التقارير الصادرة والمنقّحة»)، فلاتر `AMEND`/`REPORT_PRINTED`/`REPORT_DELIVERED`/`DEVICE_FORCE_OVERWRITE`، فلتر نطاق التاريخ و«كل التواريخ»، زر فحص سلامة سلسلة `SHA-256` (`?verifyChain=1`)، تفكيك عرض `JSON` لفروقات عربية مقروءة، وتصدير `CSV` عربي (`buildArabicCsv`).
  - **التحقق الشامل:** إضافة حزمة `tests/security/rbacLockAndAuditHardening.test.ts` (`6/6`) واجتياز `typecheck` (`0`)، `lint:boundaries` (`453/0`)، `mainWorkspaceRedesign`، `batch7b_postPrintLockAndAmendments` (`7/7`)، `staffAndRolesManagement` (`6/6`)، **`test:security` (`13/13`)**، `test:acceptance` (`1/1`)، `test:upgrade` (`7/7`)، `test:golden` (`6/6`)، وبناء `Next.js 15.5.29` (`Middleware 37.4 kB`).

- **إصلاح مطابقة وتظليل شرائح التدرّج التشخيصي (`DIAGNOSTIC_TIER`) في فحوصات السكر والمديات متعددة المستويات (`packages/domain/src/{clinicalContext,rangeClassification}.ts`, `apps/web/src/app/api/samples/[id]/print/PrintBody.ts`, `apps/web/src/widgets/unified-workspace/ui/ResultsGridPanel.tsx`, `tests/unit/rangeClassification.test.ts`):**
  - توحيد معاملة العمر المفتوح (`ageMin: 0, ageMax: null` مع `ageMin: null, ageMax: null`) عبر `hasExplicitAgeConstraint` في `patientRanges` ومنع إقصاء شرائح التدرّج التشخيصي المتوافقة مع المريض (مثل `Prediabetic`/`Predibetic` و`Diabetic`) حتى عند تخصيص العمر أو الجنس على شريحة `Normal` فقط، مع توسيع `inferRangeConditionMeta` للتعرف على التصريفات الكاملة والتهجئات الشائعة (`Diabetic`/`Predibetic`/`Deficient`/`Insufficient`/`Sufficient`).
  - احترام عوامل الحدود الصارمة (`<` / `>`) والشاملة (`<=` / `>=`) عند مطابقة الشريحة الرقمية في `resolveDynamicReferenceRange`، ومنع السقوط الافتراضي القسري (`Fallback`) فوق شريحة `Normal` عندما تقع نتيجة فحص التدرّج التشخيصي خارج المدى الطبيعي (مع إبقاء `baselineRange` مرجعاً لحساب أسهم `↑`/`↓` وشريط النطاق البصري `Range Bar`).
  - إضافة حارس أمان بصري في `PrintBody.ts` و`ResultsGridPanel.tsx` يمنع وضع سهم التطابق الأزرق (`▶`) في التقرير المطبوع أو علامة التطابق الخضراء (`✓`) في شاشة الإدخال على أي شريحة تحمل عنوان حالة طبيعية (`isNormalcyLabel`) متى ما كانت النتيجة مصنّفة كغير طبيعية (`HIGH`/`LOW`)، مع الحفاظ الكامل على تظليل الشرائح الديموغرافية (`Male`/`Female`/`Children`).
  - إضافة حزمة اختبارات الانحدار رقم `11` في `rangeClassification.test.ts` (`11/11`) واجتياز فحوصات `typecheck` (`0`)، `lint:boundaries` (`452/0`)، `test:domain` (`4/4`)، `catalogClinicalReferenceRanges` (`5/5`)، `hormonesClinicalContextAndConditions` (`5/5`)، `gueGseSfaHistoryAndLayoutLiveDom` (`9/9`)، `test:security` (`12/12`)، `test:acceptance` (`1/1`)، `test:upgrade` (`7/7`)، `test:golden` (`6/6`)، وبناء `Next.js 15.5.29` (`Middleware 37.4 kB`).

### الإعدادات الافتراضية لفورمة التقرير — 2026-12-23

- **اعتماد الإعدادات الافتراضية الجديدة لفورمة التقرير عند أول تشغيل للبرنامج (`apps/web/src/lib/repos/settingsLicenseRepo.ts`, `apps/web/src/components/LabContext.tsx`, `apps/web/src/components/workspace/designer/designerState.ts`, `apps/web/src/components/LabOnboardingModal.tsx`, `apps/web/src/app/api/samples/[id]/print/sfa/SfaPrintTemplate.ts`, `tools/build-standalone-installer.js`, `tools/build-legacy-installer.js`, `tools/run_test_suite.mjs`, `tests/unit/defaultFormPreset.test.ts`, `tests/unit/integratedPlanVerification.test.ts`):**
  - اعتماد قالب **الطية السداسية الجزيئية** (`bio_hex_molecular` / `BIO_HEX_MOLECULAR`) افتراضياً على ورق `A4` بلوحة **كحلي ملوكي (Royal Navy)** (`primaryColor: '#1e3a8a'`, `secondaryColor: '#3b82f6'`, `headerBgColor: '#1e3a8a'`, `labNameColor: '#1e3a8a'`)، مع اسم مختبر بحجم `30px` بمحاذاة يمين (`RIGHT`) ونمط عريض بارز (`BOLD`)، وشعار **مدار DNA** (`dna_orb_crest`) وزخرفة **موجة نبض ECG** (`ecg`) مع تفعيل رسوم الحواف (`showEdgeArt: true`).
  - ضبط بطاقة المريض على **بطاقات عصرية** (`cards`) بحجم `16px` للاسم و`12px` للتفاصيل، وجدول النتائج على **تقليم لوني** (`zebra` + `tableZebraStriping: true`) وترويسة **شريط متدرج ملون** (`gradient`) وتباعد صفوف **واسع ورحب** (`RELAXED`) مع إيقاف التجميع حسب الفئة (`groupByCategory: false`) وإيقاف الفواصل الأفقية (`tableRowBorders: false`).
  - اعتماد خط **الإسكندرية (`Alexandria`)** لكل من اسم المختبر والنتائج بمقياس عام كبير (`LARGE`) ووزن عريض (`bold`) لجميع الأعمدة الأربعة بأحجام واضحة ومتوازنة (`14px` اسم الفحص، `14.5px` النتيجة، `13px` الوحدة، `13px` المعدل الطبيعي)، ونمط طباعة **ملوّن (`COLOR`)**، ووصل ضمان **تفصيلي (`DETAILED`)**، ومعايرة الهوامش بالوضع الافتراضي (`6/5/3/3 mm`)، وإيقاف الإطار الخارجي والتذييل الرسمي والتوقيع (`showReportBorder: false`, `showFooter: false`, `showFooterSignature: false`)، وضبط شريط التواصل السفلي على `12.5px` بنمط الشريط المتدرج (`ribbon`) دون أي تأثير على المختبرات الحالية أو القوالب الكلاسيكية الـ 27.
  - ضبط ارتفاع مخطط الصفحة الثانية في `S.F.A` المتقدم على `A4` تحت الإجهاد القصوى (`16px/125%`) مع شريط التواصل السفلي المعماري لضمان تطابق `1:1` مع صفحات الـ `PDF` وصفر فيضان، وإضافة اختبار الوحدة `defaultFormPreset.test.ts`؛ اجتياز كامل لبوابات التحقق (`typecheck` `0`، `lint:boundaries` `452/0`، `test:domain` `4/4`، `test:unit` `89/89`، `test:security` `12/12`، `test:acceptance` `1/1`، `test:upgrade` `7/7`، `test:golden` `6/6`، وبناء `Next.js 15.5.29`).
- إعداد إعلان عمودي باللهجة العراقية يبدأ بتخصيص فورمة المختبر ومعاينتها قبل الطباعة، ثم يعرض البحث عن الفحوصات ومتابعة المقبوضات والديون. صُوّرت الواجهات ببيانات تجريبية معزولة، وحُفظ الإعلان خارج حزمة التطبيق.

## [2.6.3] - 2026-12-22

- **إصلاح جذري لتوافق `HL7 OBR-2 / OBR-3` مع أجهزة الهرمونات `Wondfo SmarLumi FC-2100` ومطابقة مرادفات الفحوصات (`apps/web/src/lib/deviceEngine.ts`, `apps/web/src/lib/repos/deviceRepo.ts`, `tests/unit/acculabDevicesAndAliasMatching.test.ts`):**
  - معالجة أولوية استخراج رقم العينة في `parseHl7V2Messages` بحيث يُفضَّل `OBR-3` (`Filler Order Number`) تلقائياً عند وجود توقيع `Wondfo / FC2000 / FC2100 / SmarLumi` أو عند تضمين `OBR-1` للرقم `_${OBR-3}_` أو عندما يكون `OBR-3` رقم عينة/باركوداً قياسياً بينما `OBR-2` رمز كاشف/كارتردج مثل `FY1825901F` أو `FA4626801B`، مع الحفاظ الكامل على أولوية `OBR-2` لأجهزة `Acculab ABA / CIA3000` ومنع أي تداخل مع رقم التسلسل الداخلي للعينات غير المسجّلة.
  - تمرير `alternateSampleBarcodes` واستخدامه في `deviceRepo.ts` لمطابقة `SampleTube.barcode` الصريحة فقط (مع تجاهل الأرقام التسلسلية الصرفة)، وتوسيع مرادفات المناعة والهرمونات لتشمل `'25-OH VD'` و`'25-OH-D'` و`'25OHD'` و`'Β-HCG'` و`'VIT-B12'`/`'VIT B12'`.
  - إضافة اختبارات انحدار بالحزم الحية الحقيقية لجهاز `Wondfo SmarLumi FC-2100` (`VB12` و`25-OH VD`) وحارس عدم التداخل لـ `Acculab`؛ اجتياز `acculabDevicesAndAliasMatching` و`deviceBridgeAndAstmSafety` (`12/12`) و`phase3DevicesWorkbench` (`5/5`) و`typecheck` (`0`) و`lint:boundaries` (`452/0`).
- **تطوير معمارية السياق السريري الثلاثية للفحوصات الهرمونية والمشروطة (معمارية طويلة المدى `v155`)، وترقية فورمة وطباعة منحنى تحمل السكر (`OGTT / GTT Curve`) وفق معايير `ADA 2025/2026` و`WHO` و`ACOG` وفورمة التخثر (`COAG_PROFILE`) (`packages/domain/src/{clinicalContext,rangeClassification,clinicalCalculations,index}.ts`, `packages/data/src/catalog/{catalogData,hormoneAssayPresets}.ts`, `apps/web/prisma/schema.prisma`, `apps/web/src/lib/{dbMigration,appVersion,archiveEngine,orderHelpers,ogttProtocol,specializedFormRanges,testClassifier}.ts`, `apps/web/src/lib/repos/sampleRepo.ts`, `apps/web/src/app/api/samples/[id]/{results,amend,print/route,print/PrintBody}.ts`, `apps/web/src/components/{common/ClinicalContextBar,catalog/ReferenceRangesEditor,catalog/CatalogManagerView,workstations/ClinicalFormWorkstationModal}.tsx`, `apps/web/src/widgets/unified-workspace/{model/types,model/useUnifiedWorkspace,lib/intakeAutoSave,ui/ResultsGridPanel,ui/UnifiedActionBar}.ts(x)`, `apps/web/src/app/patients/page.tsx`, `tests/unit/{hormonesClinicalContextAndConditions,ogttProtocolAndPrintLiveDom}.test.ts`):**
  - **محرك السياق السريري الثلاثي + عمود `Sample.clinicalContextJson` (`SCALE_SCHEMA_VERSION = 155`):** فصل الشرائح المرجعية إلى ديموغرافية (`DEMOGRAPHIC`) ومشروطة فسيولوجياً (`CONDITION`: أطوار الدورة الشهرية، أثلاث الحمل وأسابيعه، توقيت السحب الصباحي/المسائي، التدخين، علاج مضادات التخثر، ووضعية الجسم) وتدرّجات تشخيصية (`DIAGNOSTIC_TIER`) عبر وسم `[COND:{...}]` داخل `ReferenceRange.note` مع التوافق الخلفي التلقائي لقواعد البيانات الحالية (`Append-Only / ConfigLock` دون استبدال أي تعديل للمستخدمين)، وإضافة عمود `Sample.clinicalContextJson` في `schema.prisma` و`dbMigration.ts` و`archiveEngine.ts` و`sampleRepo.ts` مع إعادة التقييم الآلي عند تغيّر السياق وقفل ما بعد الطباعة/التعديل الرسمي (`409 LOCKED_AFTER_PRINT` + `amend`), وإصلاح `isNormalcyLabel` لفحوصات المناعة الكمّية (`Rubella IgG`, `Anti-HBs`), وتحديث `LH/FSH Ratio` ليكون واعياً بطور الدورة.
  - **شريط السياق السريري الذكي (`ClinicalContextBar`) ومحرّر النسب وملفات الأجهزة الهرمونية (`hormoneAssayPresets.ts`):** شريط سياق خالٍ من الاحتكاك يظهر تلقائياً فقط عند وجود فحوصات مشروطة في `/` و`/patients` (أطوار الدورة مع حساب الطور من يوم الدورة، أثلاث الحمل والأسابيع، `AM/PM`، التدخين، `INR`، الوضعية)، وترقية `ReferenceRangesEditor` بعمود نوع الشرط وإزالة تحذيرات التداخل الكاذبة و4 قوالب سريعة وقوالب أجهزة التحليل الهرمونية بنقرة واحدة (`Roche Cobas`, `Siemens Atellica/Centaur`, `Abbott Architect/Alinity`, `Beckman Access/Mindray/MAGLUMI`) ومحاكي حي متصل بـ `classifyResultRange`.
  - **معايرة دليل التحاليل (`62` فحصاً / `166` صفاً موسماً) وترقية طباعة الهرمونات:** إضافة شريحة الأطفال `Pediatric (< 11y)` لـ `FSH`/`LH`/`E2`/`PROG` وتحديد عمر الإنجاب (`12-55y`) لصفوف الحمل وترقية الفحوصات الهرمونية الديناميكية الستة (`DEXA1`, `DEXA-HD`, `ACTH-STIM`, `GH-SUP`, `GH-STIM`, `WDT`) من النص الافتراضي `"Negative"` إلى المعايير المعتمدة؛ وفي الطباعة (`PrintBody.ts`): حجب شرائح الجنس المغاير والأطفال في تقارير الهرمونات المشروطة وعرض الشارة السريرية للسياق ومنع الأسهم الكاذبة أو شريط النطاق عند غياب الطور مع ملاحظة سريرية مهنية (`Cycle phase not specified — correlate clinically`) وتوافق كامل مع `ALL`/`APPLICABLE_ONLY`/`BW_ARROWS`.
  - **ترقية شاملة لمنحنى تحمل السكر (`OGTT / GTT Curve`) وفورمة التخثر (`COAG_PROFILE`):** دعم 7 بروتوكولات معتمدة (`50 g` GCT، `75 g` للبالغين، `75 g` IADPSG للحوامل، `100 g` Carpenter-Coustan وNDDG، المنحنى الممتد `7` نقاط، والأطفال `1.75 g/kg` بحد أقصى `75 g`) وجميع النقاط السبع (`FBG`, `30`, `60`, `90`, `120`, `150`, `180 min`) وعمود الحالة الحية `State` وسكر وأسيتون الإدرار (`Urine Glucose` / `Urine Acetone` بافتراض `No Sample` وإظهار عمود الأسيتون في الطباعة شرطياً عند وجود قراءة فعلية) وحارس الجنس الذكري لمنع اقتراح سكري الحمل للذكور وخطوط عتبات ديناميكية وخط هبوط السكر `70 mg/dL` في رسم `SVG`، بالإضافة لمنتقي أهداف علاج مضادات التخثر (`2.0-3.0` للوارفارين و`2.5-3.5` للصمام الصناعي) في `COAG_PROFILE`.
  - **التحقق الشامل (`npm run verify`):** اجتياز `typecheck` (`0` أخطاء)، `lint:boundaries` (`452` ملفاً / `0` انتهاكات)، `test:domain` (`4/4`)، **`test:unit` (`88/88` شاملاً الحزمتين الجديدتين)**، `test:security` (`12/12`)، `test:acceptance` (`1/1`)، `test:upgrade` (`7/7`)، `test:golden` (`6/6`)، وبناء الإنتاج `Next.js 15.5.29` (`Middleware 37.4 kB`).
- أُصلح اختلاف المدى المعروض عن حدود التصنيف في `FSH` و`LH` و`E2` والبروجسترون و`17-OHP` والفحوصات ذات المديات المشروطة. عند غياب السياق تُعرض البدائل دون اختيار مرحلة من القيمة أو وضع علامة طبيعي أو مرتفع أو منخفض. يُحترم وقت السحب المحدّد في `CORT-AM` ووحدة القياس في `LPA` وتبقى التنبيهات الحرجة مستقلة.
- مُنع استرجاع حدود عامة عند الحفظ، وصُحّحت قراءة حالة التنبيه عند إعادة فتح العينة. أصبحت المديات المتعددة في شاشة المرضى للقراءة فقط حتى لا يستبدل الضغط عليها النتيجة المقاسة برقم محسوب. أُضيفت اختبارات للدليل وشاشة الاستقبال والحفظ والتقرير. لم تتغير القيم المرجعية في الدليل أو العينات السابقة.

## [2.6.2] - 2026-12-21

- **إصلاح جذري لانهيار الإقلاع وحلقات قتل `Watchdog` والتأخيرات على قواعد البيانات الضخمة (`3+ GB` / `500K+` عينة على أجهزة `4 GB RAM`) وترقية المخطط والفهارس المغطّية إلى `SCALE_SCHEMA_VERSION = 154` (`apps/web/src/lib/{prisma,dbMigration,appVersion,backupEngine,archiveEngine,whatsappWebEngine}.ts`, `apps/web/src/app/{ready,health}/route.ts`, `apps/desktop/main.js`, `apps/web/src/lib/repos/{dbMode,sampleRepo,patientRepo,financialRepo,doctorCommissionRepo,tubeRepo,deletedArchiveRepo}.ts`, `apps/web/src/app/api/{tests,reports/dashboard,backup/restore}/route.ts`, `tests/unit/batch5a_scaleQueryPerf.test.ts`):**
  - **إغلاق حلقة موت الإقلاع البارد (`initDbWAL` + `Watchdog`) على القواعد متعدّدة الجيجابايت:** قصر `PRAGMA quick_check(1)` الكامل على القواعد `<= 64 MiB` واستبداله بفحص جذور `B-Tree` الفوري `O(1)` (`verifyLargeSqliteRootPagesFast` لـ `schema_version` و`sqlite_master` والجداول الحرجة مع فشل مغلق `DB_CORRUPT:` عند التلف) للقواعد الأكبر، وتحويل النسخ الاحتياطي الوقائي قبل الترقية `copyFileDurableFsync` إلى بثّ غير متزامن `1 MB` مع `fsync` وبروتوكول نبض الترقية الحي (`status: 'MIGRATING'` في `/ready?db=1` و`/health?db=1`، و`allowActiveMigration: true` بمهلة `15m` في `startBackgroundHealthWatchdog` و`handlePowerOrUnlockRecovery` بـ `apps/desktop/main.js`) مع استجابة `/ready` الفورية أثناء التهيئة؛ هبط إقلاع قاعدة `3.28 GiB` من **`> 358,600 ms` (انهيار وحلقة قتل)** إلى **`4,785.9 ms` (`200 READY`)**.
  - **عزل القراءة عن الكتابة بمسبح `PrismaClient` مخصّص للقراءة فقط (`getReadOnlyPrisma`):** ترقية عميل القراءة إلى مسبح مستقل محدود (`2` اتصالات على أجهزة `<= 4.6 GB RAM` و`3` على الأكبر، كلٌّ بـ `PRAGMA query_only = ON` وكاش `-16000`/`-24000` وتوجيه `Least-In-Flight` عبر `ensureReadOnlyDbReady()` وعزل متغيرات `process.env` عند الإنشاء الكسول) بحيث لا تحجب التقارير الثقيلة مسارات الاستقبال أو حفظ النتائج أو `/ready`.
  - **ترقية المخطط `v154` (`TotalTestUsageSummary` + الفهارس الجزئية المغطّية `Covering Indexes` + `analysis_limit = 400`):** إضافة جدول التجميع التراكمي `TotalTestUsageSummary` بصيانة ذرّية متزامنة ومحايدة التكرار (`Idempotent`) في `incrementDailyTestUsageInTx` و`recomputeDailyTestUsageSummariesInTx`، وبناء الفهارس المغطّية `Sample_unpaid_patient_covering_idx` و`Sample_ledger_covering_idx` و`Sample_isDeleted_status_isUrgent_createdAt_idx` و`Sample_doctor_period_covering_idx` و`Sample_doctor_alltime_covering_idx` و`FinancialTransaction_doctor_payout_covering_idx` و`DebtRecord_debtor_covering_idx` و`Debtor_type_createdAt_idx` و`DailyTestUsageSummary_day_covering_idx` وتوسيع `SampleTest_isCritical_sampleId_idx`، وتقييد `ANALYZE`/`PRAGMA optimize` بـ `PRAGMA analysis_limit = 400` عند الترقية والإغلاق والأرشفة.
  - **إعادة كتابة الاستعلامات الحرجة ودعم نسخ `.labbak` البثّي حتى `8 GiB` وتنقية سجلات واتساب:** إلغاء فرز `TEMP B-TREE` في `unpaidOnly` عبر `INDEXED BY "Sample_unpaid_createdAt_id_idx"`، وسقف `FTS5` الأحدث (`1500/2500`) مع كاش العدّاد النشط، ودفع تجميع وترقيم الديون (`130,804` حسابات) بالكامل إلى `SQL` مع كاش نسبي `30s`، وإزالة `COUNT(*)` الكامل لـ `DailyTestUsageSummary` واستبدال `GROUP BY` الشامل بـ `TotalTestUsageSummary` في ربحية التحاليل ولوحة التحكم، وتغطية استعلامات نسب وإحصاءات الأطباء (`808,456` زيارة) ودفتر الصندوق (`1.18M` حركة) ومرضى الديون وطابور السحب (`O(pending)`)، ورفع سقف فك واستعادة `.labbak` البثّي إلى `8 GiB` (`MAX_STREAMING_LABBAK_BYTES`) مع إبقاء سقف `JSON` بالذاكرة مصاناً وفحص سريع ما بعد `VACUUM INTO` للقواعد `> 256 MiB`، وكتم طوفان سجلات فك التشفير الداخلية في `Baileys` عبر `pino({ level: 'silent' })`.
  - **القياس الفعلي الحي على قاعدة `3.28 GiB` (`200K` مريض، `500K` عينة، `2M` فحص، `1.18M` حركة، `RSS = 268 MB`) واجتياز `npm run verify`:** الإقلاع البارد **`4.79s`**، نسب الأطباء `> 86s` → **`2.43s` بارد / `176ms` دافئ**، دفتر الصندوق الشهري `67.96s` → **`278ms` / `31ms`** والشامل `25.50s` → **`1.38s` / `47ms`**، لوحة التحكم `30d` `65.94s` → **`7.16s` / `15ms`** والشاملة `> 90s` → **`1.00s` / `10ms`**، غير المسددة `51.88s` → **`3.52s` / `105ms`**، الديون `40.91s` → **`7.52s` / `0.07ms`**، إحصاءات الأطباء `26.24s` → **`803ms` / `0.06ms`**، ربحية التحاليل `22.79s` → **`280ms–1.35s` / `< 0.2ms`**، مرضى الديون `19.17s` → **`800ms` / `323ms`**، بحث العينات `17.99s` → **`1.13s` / `321ms`**، وطابور السحب الشامل `102.65s` → **`8.80s`**؛ مع اجتياز كامل حزمة `npm run verify` (`typecheck` `0`، `lint:boundaries` `448/0`، `test:domain` `4/4`، `test:unit` `86/86`، `test:security` `12/12`، `test:acceptance` `1/1`، `test:upgrade` `7/7`، `test:golden` `6/6`، وبناء `Next.js 15.5.29` `40/40`).

## [2.6.2] - 2026-12-20

- **توضيح وتغميق الوحدات (`Unit`) والنورمالات (`Ref. Range` / `NORMAL RANGE`) في جميع الفورمات الجاهزة، توحيد تصميم `G.S.E` ليطابق جدول `G.U.E`، وإضافة التحليل السابق لـ `G.U.E` و`G.S.E` و`S.F.A` (`apps/web/src/app/api/samples/[id]/print/{PrintBody.ts,route.ts,cbc/CbcPrintTemplates.ts,sfa/SfaPrintTemplate.ts}`, `apps/web/src/app/api/templates/preview/route.ts`, `apps/web/src/components/workstations/GseModal.tsx`, `apps/web/src/lib/{gseEvaluation.ts,deviceEngine.ts,semenReportModel.ts}`, `tests/unit/{readyFormsClarityAndContrast,gueGseSfaHistoryAndLayoutLiveDom,specialFormLineSpacing,specialFormsAndPrint,batch1_clinicalSafety}.test.ts`):**
  - **تباين ووضوح الوحدات والنورمالات في جميع الفورمات الجاهزة والتحاليل العامة:** استبدال خط `Consolas` الرفيع بخط `sans-serif` مع `tabular-nums` وتغميق كافة خلايا `Unit` و`Ref. Range` وترويسات ومحاور منحنيات `CBC` (عبر القوالب الـ `13` كافة)، وتغميق عمود `NORMAL RANGE` في `G.U.E` بنفس حجم خط النتيجة وبوزن `700`/`800` ولون `#0f172a` (`#000000` في `BW_ARROWS`)، وإزالة التبهيت `opacity: 0.85` من التحاليل العامة، وتغميق الوحدات والمديات المرجعية في `S.F.A` و`AMH` و`Total β-HCG` والزرع وسوائل الجسم والحصوات والتخثر و`OGTT` و`H.V.Swab`، مع معايرة مضغوطة لـ `MINDRAY_3PART`/`MINDRAY_5PART` على `A5` وتقييد `padding-top: 12px` لوضع `embed=1` داخل `@media screen` فقط.
  - **توحيد تصميم الخروج العام (`G.S.E`) مع الإدرار العام (`G.U.E`):** استبدال بطاقات `G.S.E` القديمة بالجدول الهيكلي الموحد المطابق لـ `G.U.E` في الطباعة والمعاينة الحية داخل `GseModal.tsx` (`PARAMETER | RESULT | NORMAL RANGE` والأقسام المرقّمة `1. PHYSICAL EXAMINATION` و`2. CHEMICAL EXAMINATION` و`3. MICROSCOPIC & PARASITOLOGY EXAMINATION`) مع إضافة `parseGseDisplayMeta` و`formatGseMicroscopicHpf` و`isDirectionalGseNumericEntry` ودعم سهم الانخفاض الأزرق `↓` لحموضة `pH < 5.5` وتوافق `BW_ARROWS` الكامل.
  - **إضافة التحليل السابق لـ `G.U.E` و`G.S.E` و`S.F.A` مع توسيع مرادفات الاستعلام:** إضافة عمود رابع تلقائي `LR : YYYY-MM-DD` في `G.U.E` و`G.S.E` بعرض أعمدة متوازنة ومختبرة (`28/28/21/23%` على `A4` و`29/27/21/23%` على `A5` مقابل `38/34/28%` بدون زيارة سابقة) مع تقدير التفاف الأسطر المتعددة للبلورات والطفيليات وإبقاء صفوف `Crystals`/`Casts`/`Yeast` مرئية عند وجود نتيجة إيجابية سابقة، وإضافة شريط `Patient History In Our Lab` أسفل صفحة `S.F.A` الثانية (`buildSfaPatientHistoryHtml`: آخر زيارتين على `A4` وزيارة واحدة على `A5`)، مع احترام كامل لخيارات `showPreviousResults=false` و`includePrevious=false` وحماية `XSS` وتوسيع مرادفات البحث (`GUE/URINE-ROUTINE`، `GSE/STOOL-ROUTINE`، `SFA/SEM-ANAL`) في `print/route.ts` ومعاينة `urinalysis` في `templates/preview/route.ts`.
  - **التحقق الحي والشامل:** اجتياز اختبار `Chromium DOM + SQLite + PDF` الحي (`gueGseSfaHistoryAndLayoutLiveDom.test.ts`: `9/9` حالات على `A4`/`A5` مع إجهاد `16px/125%` و`BW_ARROWS` بتطابق `1:1` مع صفحات `PDF` الفعلية وصفر فيضان أفقي أو عمودي)، واجتياز `readyFormsClarityAndContrast` (`3/3`)، و`typecheck` (`0`)، و`lint:boundaries` (`448/0`)، و`test:domain` (`4/4`)، و`test:unit` (**`86/86`**)، و`test:security` (`12/12`)، و`test:acceptance` (`1/1`)، و`test:upgrade` (`7/7`)، و`test:golden` (`6/6`)، وبناء `Next.js 15.5.29` (`Middleware 37.4 kB`).

## [2.6.2] - 2026-12-18

- **تضمين كلمة `Risk` ومرادفات خطورة الدهون في الكتالوج ومحرك الحسابات التلقائية والبحث (`packages/data/src/catalog/catalogData.ts`, `packages/domain/src/{clinicalCalculations,clinicalIntelligence}.ts`, `apps/web/src/widgets/unified-workspace/{model/useUnifiedWorkspace.ts,ui/CatalogCartPanel.tsx}`, `apps/web/src/components/catalog/CatalogManagerView.tsx`, `apps/web/src/features/add-sample-tests/ui/AddSampleTestsModal.tsx`, `tests/unit/clinicalCalculationsEngine.test.ts`):**
  - تحديث أسماء فحوصات خطورة الدهون في الكتالوج لتضمين `Risk` دون تغيير العدد الإجمالي (`1,484`) أو `CATALOG_SYNC_VERSION`: `t-tc-hdl-ratio` (`TC/HDL Risk Ratio (calculated)` / `نسبة خطورة الدهون (TC/HDL Risk)`)، `t-ldl-hdl-ratio` (`LDL/HDL Risk Ratio (calculated)` / `نسبة خطورة الضار إلى النافع (LDL/HDL Risk)`)، و`t-cholratio` (`Cholesterol/HDL Risk Ratio`).
  - توسيع `identifyAnalyteSlot` و`LIPID_CATALOG_CODES` للتعرّف والحساب التلقائي لأكواد وأسماء خطورة الدهون الشائعة (`RISK`, `RISK-RATIO`, `RISK-FACTOR`, `CRR`, `CRI-I`, `CRI-II`) مع منع التطابق الخاطئ مع لوحات غير حسابية (`Cardiac Risk Panel` / `Cardiac Risk Profile`).
  - إضافة دالة `matchesClinicalFormulaSearch` وربطها في شاشات البحث الأربع (`useUnifiedWorkspace`, `CatalogCartPanel`, `CatalogManagerView`, `AddSampleTestsModal`) بحيث يجد المستخدم فحوصات `TC/HDL` و`LDL/HDL` عند البحث بكلمة `risk` أو `خطورة` حتى في قواعد البيانات القديمة (`Append-Only`).
  - **التحقق:** اجتياز `clinicalCalculationsEngine` (`10/10`)، `catalogClinicalReferenceRanges` (`5/5`)، `calculatedTestsCatalogPanel` (`4/4`)، `typecheck` (`0`)، `lint:boundaries` (`448/0`)، `test:domain` (`4/4`)، و`test:upgrade` (`7/7`, `0` انحراف).

- **توافق محلّل `HL7 v2.3.1` الكامل مع الصيغ الحرفية لكتيبات أجهزة `Acculab` الرسمية (`ABA SERIES 120T/300T`، `CIA3000/CLIA 120`، `AHA5700`، و`FAC200`) (`apps/web/src/lib/deviceEngine.ts`, `apps/web/src/lib/repos/deviceRepo.ts`, `apps/web/src/lib/devicePresets.ts`, `apps/desktop/services/deviceBridgeService.js`, `tests/unit/acculabDevicesAndAliasMatching.test.ts`):**
  - **دعم صيغة `ABA SERIES` (`120T/300T`):** استخراج رمز الفحص تلقائياً من `OBX-4` عندما يكون `OBX-3` رقم قناة رقمياً (`OBX|1|NM|2|TBil|...`)، وإعطاء الأولوية للباركود/معرّف الـ `LIS` في `OBR-2` على التسلسل الداخلي للجهاز في `OBR-3` مع التراجع السلس لـ `OBR-3` عند إدخال `Sample ID` في `Sample No.` وتنظيف علامات التنصيص الفارغة `""` في `PID/OBR`.
  - **دعم صيغة `CIA3000 / CLIA 120` المزاحة:** الكشف التلقائي عن إزاحة أعمدة `OBX` (`OBX|NM|1|ALT^1|2.3|U/L|0-40|N||F|...`) لقراءة القيمة من `OBX-4` والوحدة من `OBX-5` والعلم من `OBX-7` والحالة من `OBX-9`، وحماية أكواد الفحوصات البادئة بأرقام (مثل `25-OH-VD^1` و`17-OHP^1`).
  - **عزل رسائل المعايرة والـ `QC` ودعم `FAC200`:** اكتشاف `MSH-16 = 1|2` و`FAC200 QC` (`OBR-3 = Q` + `OBR-20`) وتجاهلها بأمان (`status: 'IGNORED_QC'`) مع توثيقها في `DeviceRawLog` دون إنشاء صفوف `IncomingResult` وهمية، بالإضافة لدعم وحدات `^S`/`^g/L` ورقم العينة في `PID-2` عند `OBR||P|N` في `FAC200`، وتحديث خطوات الإعداد العربية في `devicePresets.ts` وإضافة توقيع `ACCULAB|ABA|CIA3000|AHA5700|FAC200` في `deviceBridgeService.js`.
  - **التحقق:** اجتياز حزمة اختبارات الأجهزة الستة (`27/27 PASS` بالرسائل الحرفية من الكتيبات)، `typecheck` (`0`)، `lint:boundaries` (`448/0`)، `test:domain` (`4/4`)، `test:security` (`12/12`)، وبناء `Next.js 15.5.29` (`40/40`).

- **الإصدار المستقر `v2.6.2` — إصلاح شامل لنظام تصميم فورمة المختبر، سجل `CBC` السابق الموحّد، وتقارير نسب الأطباء `2x Retina` + إصدار قناة `Windows 7/8/8.1 (64-bit)`:**
  - حزمة الإنتاج الرسمية `v2.6.2` (`Setup 2.6.2.exe` بحجم `131.81 MB` + باتش الترقية الخفيف `Labryo.LIMS.Patch.2.6.2.exe` بحجم `4.12 MB` متوافق مع `v2.6.0`/`v2.6.1` + مثبّت `Labryo.LIMS.Win7x64.Setup.2.6.2.exe` بحجم `112.42 MB` لحل خطأ `uv_os_gethostname ENOSYS` على Windows 7 SP1 64-bit عبر `safeHostname.ts` و`win7NodeCompat.js` و`LABRYO_WIN7_HOSTNAME_FIX`).
  - تحديث [tools/build-legacy-installer.js](tools/build-legacy-installer.js) لتعطيل/إعادة تسليح مشغّلات `AuditLog` (`audit_log_no_update`/`audit_log_no_delete`) مؤقتاً أثناء تنظيف قاعدة البناء وتمرير بوابة دخان `Win7 ENOSYS` عبر `TrustedSocketProxy` (شاملاً `POST /api/patients` و`PUT /api/settings`)، وتحديث [tools/deploy/publish_desktop_release.js](tools/deploy/publish_desktop_release.js) للحفاظ على `modern.patch` في `latest.json` عند النشر الجزئي بـ `--win7x64-only`.

- **إصلاح شامل لنظام تصميم فورمة المختبر (القوالب الحديثة الـ 39، `labNameColor`، عزل الوضع الليزري `BW_ARROWS`، وربط كافة العناصر المعطّلة) (`packages/domain/src/reportTemplates.ts`, `apps/web/src/app/api/samples/[id]/print/{ReportShellCss,ArchitecturalTemplates,PrintHeader,PrintBody,ReportFooterBuilder,route}.ts`, `apps/web/src/app/api/templates/{preview,blank/print}/route.ts`, `apps/web/src/lib/repos/settingsLicenseRepo.ts`, `apps/web/src/components/workspace/{PaperDesignerV2.tsx,designer/{Step1TemplateColors,Step2LabIdentityLogo,Step3PaperTable,FooterContactOwnerPanel,AdaptiveEmblemPicker,DesignerPrimitives,designerState}.tsx}`, `apps/web/src/components/LabOnboardingModal.tsx`, `tests/unit/designerFullSystemLiveDom.test.ts`, `tests/live/segments/05_printing_pdf_designer_and_verify.live.ts`):**
  - **استعادة ألوان وتفاصيل القوالب الحديثة الـ 39:** إضافة `recommendedPrimary`/`recommendedSecondary`/`recommendedTableHead` لجميع القوالب الـ 27 الحديثة/الكلاسيكية، وإعادة بناء `buildUnifiedTemplateThemeCss` لحفظ التدرجات اللونية وإطار `NAVY_GOLD_PRESTIGE` الذهبي (`4px`) وتفعيل `tableHeadStyle` و`borderColor` على كافة القوالب، مع إعادة ضبط `printColorMode: 'COLOR'` و`useLetterheadBackground: false` و`headerMode: 'DIGITAL'` تلقائياً عند الانتقال من النمط الليزري أو الورق المروّس، وتصحيح خرائط النمطين «رسمي» (`NAVY_GOLD_PRESTIGE`) و«اقتصادي» (`COMPACT_COLORFUL_A5`) والقائمة المنسدلة الـ 39 وإزالة التكرار المزدوج لمعرض القوالب.
  - **إصلاح `labNameColor` وعزل `BW_ARROWS` 100%:** تفعيل `labNameColor` فعلياً على جميع القوالب الـ 39 (شاملاً القوالب الحديثة الـ 13 ذات الترويسة الداكنة) مع حارس تباين `WCAG` تلقائي لمنع اختفاء النص وإضافة منتقيه كاللون السابع في لوحة الألوان اليدوية؛ وعزل `printColorMode: 'BW_ARROWS'` بالكامل في `ReportShellCss.ts` و`PrintHeader.ts` (تنظيف `!important` المضمنة + إزالة التدرجات + تحويل جميع تعبئات وخطوط `SVG` ورموز `QR` والباركود إلى `#000000` صريح) بصفر تسربات لونية في `DOM/SVG` وصفر مربعات لونية في صور `PNG`.
  - **ربط جميع العناصر غير المربوطة وإصلاحات الواجهة والتهيئة:** تفعيل عمود طريقة الفحص (`method`)، ومؤشر النطاق البصري (`showRangeBar`)، وحجم عناوين الأقسام (`reportTitleFontSize`)، وشارة الاعتماد (`accreditationBadge`)، وخط الترويسة المستقل (`headerFontFamily`)، وإخفاء الترخيص (`showLabLicense=false`)، والاسم الإنجليزي (`labNameEn`) والشعار الوصفي (`labTagline`)، ومصدر الشعار (`logoSource: 'none'|'library'|'upload'` مع الترقية التلقائية إلى `'upload'` عند رفع `logoUrl` جديد في `settingsLicenseRepo.ts` و`preview/route.ts`)، ومواضع الشارة (`emblemPlacement`)، وكثافة الجدول `tableStyle: 'compact'`، وتوقيع التذييل الحديث (`showFooterSignature`)، وتقليص صور الختم عبر `Canvas`، والطباعة التجريبية المباشرة للمسودة الحية، وإكمال جميع التسميات العربية الـ 46 في `SETTING_FIELD_LABELS_AR`، وحفظ القوالب الـ 39 في `LabOnboardingModal.tsx`، وتوحيد `blank/print/route.ts`.
  - **التحقق الحي الفعلي (صفر محاكاة):** اجتياز `designerFullSystemLiveDom.test.ts` (`6/6` بفحص `Chromium DOM/SVG` والبكسلات: `COLOR=576` مربعاً لونياً مقابل `BW_ARROWS=0` تسرب `DOM/SVG` و`0` مربع لوني)، واجتياز `reportDesignerFixes` (جميع القوالب الـ 39 على `A4`/`A5`) و`letterheadBlankFormExport` و`specialFormsAndPrint` و`session8WorkflowImprovements`، واجتياز **`npm run verify` كاملاً** (`typecheck` `0`، `lint:boundaries` `448/0`، `test:domain` `4/4`، **`test:unit` `84/84`**، `test:security` `12/12`، `test:acceptance` `1/1`، `test:upgrade` `7/7`، `test:golden` `6/6`، وبناء `Next.js 15.5.29`)، واجتياز الاختبار الحي على خادم الإنتاج الفعلي **`npm run test:live -- --only=05`** (`7/8 PASS`, `0 FAILED`: نقر فعلي في `/settings` + فحص `iframe` الحي + نافذة الاعتماد + توليد `PDF` و`PNG` الفعليين في `COLOR` و`BW_ARROWS`).

- **إضافة جدول النتائج السابقة الأفقي الموحّد (`Patient History In Our Lab`) والتصميم السريري الموحّد السادس (`CLINICAL_UNIFIED`) وتناغم الألوان لجميع قوالب صورة الدم (`CBC`) (`CbcPrintTemplates.ts`, `PrintBody.ts`, `print/route.ts`, `templates/preview/route.ts`, `designerState.ts`, `Step4SecurityReports.tsx`, `cbcDeviceConfig.ts`, `CbcModal.tsx`, `UnifiedActionBar.tsx`, `tests/unit/cbcPatientHistoryAndUnifiedLayout.test.ts`):**
  - إضافة مكوّن `buildCbcPatientHistoryHtml` الموحّد بعرض الورقة الكامل أسفل جميع تصاميم `CBC` الستة (`CLINICAL_UNIFIED`, `SWELAB_3PART`, `MINDRAY_3PART`, `MINDRAY_5PART`, `SYSMEX_3PART`, `CLASSIC_5PART`) لعرض آخر زيارتين سابقتين على `A4` (وآخر زيارة مضغوطة على `A5`) عبر الأعمدة السريرية الـ `13` (`WBCs`, `Neut`, `Lymp`, `Mono`, `Eosin`, `Baso`, `RBCs`, `Hgb`, `Hct`, `MCV`, `MCH`, `MCHC`, `PLT`) مع تمييز تلقائي لبيانات التفريق الثلاثي (`3-Part`) مقابل الخماسي (`5-Part`) وحماية `XSS` والاختفاء التام في الزيارة الأولى أو عند إيقاف `showPreviousResults`/`includePrevious`.
  - إضافة القالب السادس `CLINICAL_UNIFIED` (التصميم السريري الموحّد المتناغم مع لون وخط فورمة المختبر + المنحنيات الجانبية ومؤشر `Hemoglobin %` و`Mentzer Index` وجدول التفريق النسبي والمطلق مع تكيّف تلقائي بين `3-Part` و`5-Part` والالتزام الكامل بـ `AUD-38` ووضع الليزر `BW_ARROWS`)، مع حماية بقائه عند تبديل جهاز الإدخال في `CbcModal` أو وجود وسم `DEVICE:` في النص المحفوظ.
  - توحيد تناغم الألوان مع `primaryColor` وإلغاء عمود `PREVIOUS` العمودي الضيق في `CLASSIC_5PART` لصالح الشريط الأفقي السفلي مع موازنة المنحنيات في العمود الأيمن لضمان البقاء في **صفحة `A4` واحدة (`7/7` فحوص `Chromium PDF` ناجحة عند `1119px`)**، وربط المعاينة الحية في `/api/templates/preview` ومرادفات `CBC`/`FBC` في `print/route.ts` وإصلاح حفظ `includePrevious` الافتراضي في `UnifiedActionBar.tsx`.
  - التحقق: `cbcPatientHistoryAndUnifiedLayout` (`7/7`)، `cbcDiagramsAndLayoutSync` (`5/5`)، `specialFormLineSpacing`، `cbcGeneralRanges`، `typecheck` (`0`)، `lint:boundaries` (`448/0`)، `test:domain` (`4/4`)، `test:security` (`12/12`)، `test:acceptance` (`1/1`)، `test:golden` (`6/6`)، وبناء `Next.js 15.5.29` (`Middleware 37.4 kB`).

- **إصلاح جذري لتشوه صورة تقرير نسبة الطبيب ورفع جودة توليد الصور إلى `2x Retina` (`apps/desktop/services/electronPdfRenderer.js`, `apps/web/src/lib/doctorCommissionReport.ts`, `apps/web/src/lib/htmlToImageRenderer.ts`, `apps/web/src/lib/puppeteerImageGenerator.ts`, `apps/web/src/components/financials/DoctorCommissionsPanel.tsx`, `tests/unit/doctorCommissionsSystem.test.ts`):**
  - إصلاح الخلل الجذري في `ElectronPdfRenderer.renderImages` الذي كان يفرض `cards[k].style.display = 'flex'` على بطاقات `.report-card` بلا اتجاه عمودي، مما كان يضغط الترويسة وبيانات الطبيب والبطاقات والجدول أفقياً إلى شرائط متراكبة وغير مقروءة، مع إخفاء أشرطة التمرير تماماً أثناء الالتقاط وقص الإطار بدقة على حدود `.report-card` الفعلية.
  - تفعيل الالتقاط عالي الدقة `2x Retina` (`1588px` عرضاً بدلاً من `840px` على شاشات `100% DPI`) عبر معايرة `setZoomFactor` و`setContentSize` مع انتظار استقرار `window.innerWidth` وإعادة الضبط التلقائي لـ `zoom=1` وحجم النافذة بعد الالتقاط لضمان عدم تأثر `printToPDF` اللاحق.
  - إصلاح قواعد `@font-face` لخطَّي `Cairo` و`Tajawal` في `doctorCommissionReport.ts` بفصل نطاقات `unicode-range` العربية واللاتينية وتغطية الأوزان `400 500` و`600 900` (لإنهاء التسميك الاصطناعي وتضبّب الحروف)، وتصريح `display: flex; flex-direction: column;` صراحةً على `.report-card`، وتحسين التباين وتوزيع الأعمدة في جدولَي الحالات وسندات الصرف.
  - مواءمة مسارَي `htmlToImageRenderer.ts` و`puppeteerImageGenerator.ts` بتمرير `deviceScaleFactor: 2` وانتظار اكتمال الخطوط والصور وتوحيد `safeBaseUrl` في جدار `SSRF`، وتوسيع عرض المعاينة داخل نافذة إرسال واتساب في `DoctorCommissionsPanel.tsx`.
  - التحقق البصري الحي عبر `Electron` الفعلي (مفصّل، ملخص، ومتعدد الصفحات + `renderPdf` لاحق)، وإضافة اختبارات انحدار في `tests/unit/doctorCommissionsSystem.test.ts` (`10/10`) مع اجتياز `typecheck` (`0`)، `lint:boundaries` (`448/0`)، `test:domain` (`4/4`)، `test:unit` (`82/82`)، `test:security` (`12/12`)، `test:acceptance` (`1/1`)، `test:upgrade` (`7/7`)، `test:golden` (`6/6`)، وبناء `Next.js 15.5.29` (`40/40` + `Middleware 37.4 kB`).

- **الخطة الموحّدة لتصميم فورمة المختبر والأقسام والطباعة الليزرية ووصل الضمان والتدريب المعزول + توافق `PDF` الفعلي على `A5` (`PaperDesignerV2`, `designerState`, `Step1TemplateColors`, `Step3PaperTable`, `packages/domain/src/grouping.ts`, `ResultsGridPanel`, `CatalogManagerView`, `AddSampleTestsModal`, `PrintBody`, `ReportShellCss`, `CbcPrintTemplates`, `SfaPrintTemplate`, `print/route.ts`, `receipt/route.ts`, `templates/preview/route.ts`, `LabOnboardingModal`, `FirstRunGuidedTour`, `isolatedTraining.ts`, `tests/unit/{integratedPlanVerification,specialFormLineSpacing}.test.ts`):**
  - **المصمّم والمسودة والهاتف:** إعادة تنظيم `PaperDesignerV2` في 4 أقسام واضحة (`القوالب والمظهر`، `الهوية والترويسة`، `النتائج والفورمات`، `الورقة والطباعة`) بوضع سريع وخيارات متقدمة على المسودة ذاتها مع مدخل مستقل لإعدادات «الأمان والسلوك السريري»، وإزالة الحفظ التلقائي وحفظ حجم الورقة المباشر لصالح دورة مسودة صريحة تحفظ الحقول المعدّلة فقط (`computeDesignerSettingsDiff`) وتتحقق من حداثة `settingsRevision` قبل الاعتماد مع تحذير تعارض المحطات، وتجاوب كامل على شاشات الهاتف (`360px`–`390px`) وحراسة مغادرة المسودة المعدّلة.
  - **الأقسام والعناوين:** توحيد قسم `Hormones` مع بقاء البحث بالاسم القديم، وفصل `Renal Function` و`Electrolytes` بالرموز المراجَعة مع حفظ تخصيصات المختبر اليدوية (`categoryUserEdited`) وإبقاء الفحوص الخمسة غير المحسومة (`AG-CORR`, `TRP`, `DELTA-GAP`, `DELTA-RATIO`, `TONICITY`) ظاهرة بتصنيفها القائم للمراجعة دون تغيير أنابيب السحب؛ وإزالة الأيقونات والشارات ونص `(Continued)` الزائد من عناوين الأقسام في النتائج والمعاينة والطباعة.
  - **الطباعة الليزرية ووصل الضمان والخطوط وتوافق `A5`:** إضافة وضع `printColorMode: 'BW_ARROWS'` المستقل عن القالب (أسود صريح على أبيض مع `↑`/`↓` للارتفاع والانخفاض الاتجاهي فقط وإبراز نصي للنوعي غير الاتجاهي)، وإضافة وضع وصل الضمان `receiptDisplayMode: 'DETAILED' | 'TOTAL_ONLY'` بالصافي بعد الخصم مع إبقاء `QR` وصفحة التحقق كما هما، وتطبيق `specialFormFontSize` (`10–18px`) وتباعد الأسطر `specialFormLineSpacingPct` (`80–150%`) فعلياً على جميع الفورمات الجاهزة (`G.U.E`, `G.S.E`, `A.M.H`, `BHCG`, `Culture`, `BLOOD_FILM`, `BODY_FLUID`, `STONE_ANALYSIS`, `COAG_PROFILE`, `OGTT_CURVE`, `HVS_SWAB`, جميع قوالب `CBC` الـ `13`، وصفحات `S.F.A` الـ `3`) مع إصلاح مخرجات `PDF` الفعلية على `A5` لـ `CBC CLASSIC_5PART` و`S.F.A` و`BHCG` و`OGTT-CURVE` (`45/45` حالة `Puppeteer PDF` مطابقة بصفر فيضان أفقي) وإضافة سُمك خط مستقل لعمودَي الوحدة والمدى الطبيعي (`unitFontWeight`, `refRangeFontWeight`).
  - **التهيئة والإرشاد والتدريب المعزول:** فصل تأسيس المختبر لأول مرة بشاشة اختيار البداية عن تدريب الموظف، وبناء نظام تدريب معزول في الذاكرة حسب الدور (`isolatedTraining.ts`) مع عزل الحسابات وربط بطاقة الإنجاز `evaluateOnboardingChecklist` بالواجهة بصفر كتابات على قاعدة البيانات ومفاتيح تقدم خالية من `PHI`.

- **إضافة قوالب أجهزة `Acculab` الأربعة وكتالوج فحوصاتها والمطابقة الذكية للمرادفات وإصلاح `5-Part CBC` (`apps/web/src/lib/devicePresets.ts`, `apps/web/src/lib/repos/deviceRepo.ts`, `tests/unit/acculabDevicesAndAliasMatching.test.ts`):**
  - إضافة القوالب الجاهزة الأربعة رسمياً في `DEVICE_PRESETS` على المنفذ `5000` (`TCP_IP` + `HL7_V2`) مع خطوات الربط العربية وكامل خريطة الفحوصات المتحقّق منها مقابل `INITIAL_TESTS_CATALOG`: **`Biochemistry Acculab 120T`** (`acculab_120t`)، **`Biochemistry Acculab 300T`** (`acculab_300t`)، **`Acculab CLIA 120`** (`acculab_clia120` بـ `~85` ربطاً شاملاً الغدة والخصوبة والفيتامينات والأورام والقلب والفيروسات و`TORCH` مع ربط `TP → SYPH-EIA` و`PCT → PCT`)، و**`Acculab AHA5700 Hematology`** (`acculab_aha5700` خماسي الفئات بـ `33` ربطاً ومرادفاً لـ `5-Part CBC`).
  - إضافة محرك مطابقة المرادفات السريرية المعزول حسب التصنيف (`getClinicalAliasCandidates` / `resolveSampleTestByAlias` / `resolveCatalogIdByAlias` / `isBlockedCatalogTargetForCategory`) في `deviceRepo.ts` لحل الفروقات الشائعة تلقائياً (`GLU/GLUC → FBS/GLU-F/RBS`، `ALT ↔ GPT`، `AST ↔ GOT`، `TBIL ↔ TSB`، `FERR ↔ FER`، `PSA ↔ PSA-TOT`) دون تداخل بين الأقسام (`CLIA TP` لا يكتب فوق `Total Protein` و`CBC PCT`/`MONO` لا يكتب فوق `Procalcitonin`/`Monospot` حتى عند غياب الفحص الهدف)، مع منع السقوط الخاطئ لغير أجهزة `CBC` إلى كود `CBC` في `createDeviceSql`.
  - توسيع `buildCbcSummaryFromAnalyzerItems` لدعم صيغ التفريق الخماسي الكاملة (`NEUT%`/`NEUT#`/`MONO%`/`MONO#`/`BASO%`/`BASO#` وحساب `Eos#`/`Baso#` الاحتياطي) وإضافة `resolveCbcSummaryDeviceProfile` لاختيار قالب `MINDRAY_5PART` تلقائياً لأجهزة الـ `5-Part CBC` مثل `Acculab AHA5700`.
  - إضافة حزمة اختبارات الوحدة التكاملية المعزولة `tests/unit/acculabDevicesAndAliasMatching.test.ts` واجتياز `npm run verify` كاملاً (`typecheck` `0`، `lint:boundaries` `445/0`، `test:domain` `4/4`، `test:unit` `80/80`، `test:security` `12/12`، `test:acceptance` `1/1`، `test:upgrade` `7/7`، `test:golden` `6/6`، و`npm run build` `40/40`).

- **القاعدة الذكية المحمية لتقريب نتائج أجهزة التحليل الآلي بحد أقصى منزلتين عشريتين (`deviceEngine.ts`, `deviceRepo.ts`, `tests/unit/smartAnalyzerRounding.test.ts`):**
  - إضافة دالة `formatSmartAnalyzerResultValue` النقية لتقريب نتائج أجهزة الكيمياء التي تُرسل بـ `4` منازل عشرية إلى حد أقصى `2` مع حذف الأصفار الزائدة (`112.0000` → `112`، `34.6789` → `34.68`، `0.8421` → `0.84`، `0.1560` → `0.16`) وتقريب دقيق خالٍ من أخطاء `IEEE-754` (`1.005` → `1.01`).
  - حماية تلقائية للفحوصات ذات الأرقام الصغيرة (`0 < |n| < 0.1` مثل `TSH`/`Troponin`/`PSA`) بالمحافظة على رقمين معنويين على الأقل (`0.0048` → `0.0048`، `0.0184` → `0.018`، `0.0050` → `0.005`) لمنع تصفيرها سريرياً، مع الحفاظ التام على القيم التي تحوي `≤ 2` منازل (`65.0`, `3.10`, `8.0`, `4.90`) وعوامل المقارنة (`<0.005`, `>1000`) والنصوص النوعية، ومعالجة معامل التحويل `multiplier` بنفس الحماية.
  - ربطها في كافة مسارات الاستقبال والتطبيق اليدوي من صندوق الوارد في `deviceRepo.ts` مع إبقاء `DeviceRawLog.rawPayload` بالقيمة الخام الأصلية للتدقيق.

- شملت المحاكاة انقطاع النسخ والاستعادة وضياع رد حفظ الزيارة، وتحققت من السند والتقرير المعدّل بعد الاستعادة. نجحت الفحوص الحية الـ٨٧، وتجاوز زمن البحث الحد في جولتين من ثلاث عند خمسة عوامل متزامنة على جهاز الاختبار.

- عُزل تجهيز قواعد الاختبار والفحوص المرجعية ومسودات إدخال النتائج. أضيفت مصفوفة تهيئة، وتجربة استعادة محلية، وحالات ترقية وفحص تمهيدي للحمل. أصلح فاحص النطاق قراءة اسم أول ملف معدّل. راجع [نتائج التنفيذ والحدود](docs/TEST_AND_REPAIR_RESULTS.md).
- عند تعثر النسخ الثانوي المجدول يظهر تحذير وتُعاد محاولة نقل اللقطة المحلية نفسها. تتحقق الأرشفة من النسخة الثانوية المهيأة قبل إزالة الزيارات الأصلية، وتتحقق استعادة `.labbak` من ملفات السنوات المفهرسة قبل تبديل البيانات.

- وُثّق توزيع مهام الاختبار بين `Codex` و`Gemini` ونتائج ثماني محاولات معزولة لتشخيص `QA-01` في [سجل التجربة](docs/TEST_AND_REPAIR_PLAN.md).
- أُضيفت [خطة اختبار وإصلاح الاستقرار](docs/TEST_AND_REPAIR_PLAN.md) لتحديد معايير استعادة البيانات والأرشيف، واختبار العمل المتزامن والترقيات والضغط والتشغيل المستمر قبل الإصدار. التغيير توثيقي فقط.

## [2.6.1] - 2026-12-14

### إصلاح عاجل لمثبّت التحديث الخفيف (`Labryo.LIMS.Patch.2.6.1.exe`) — ترميز `UTF-8` واكتشاف مسار `@lab-managerdesktop` وتنظيف `_patch_staging`
- **`apps/desktop/installer-patch.nsi` & `tools/build-patch-installer.js`:**
  - حفظ `installer-patch.nsi` بترميز `UTF-8 with BOM` وتمرير `/INPUTCHARSET UTF8` صراحةً إلى `makensis.exe` لإصلاح تشوّه النصوص العربية (`Windows-1256` mojibake) في رسائل الخطأ واسم الملف التنفيذي `$InstalledExeName` وأوامر الإغلاق.
  - تصحيح مسار التثبيت الافتراضي `InstallDir` من `Labryo LIMS - ...` إلى المسار الفعلي لـ `electron-builder` وهو `$PROGRAMFILES64\@lab-managerdesktop`.
  - إعادة بناء دالة `DetectInstallDir` لقراءة `InstallLocation` مباشرةً من مفتاح `HKLM/HKCU\SOFTWARE\939165ad-9c45-5906-a12c-e4586bfaffee`، مع مسح احتياطي لقيمتي `UninstallString` و`DisplayIcon` عبر ملف مؤقت `UTF-16LE` بلا `BOM` (`FileReadUTF16LE`) لمنع تشوه المسارات العربية.
  - تمرير `$INSTDIR` عبر متغير البيئة `LABRYO_PATCH_INSTDIR`، إغلاق كافة العمليات الجارية من داخل مجلد التثبيت بالمسار الكامل، إعادة ضبط `SetOutPath "$INSTDIR\resources"` قبل حذف `_patch_staging` لمنع بقائه مقفلاً بـ CWD، إضافة تراجع آمن `rb8` لمجلد `packages`، واكتشاف احتياطي لاسم ملف `.exe` عند إعادة التشغيل.
- **`apps/desktop/services/updateService.js`:** إضافة `resolveInstalledAppDir()` وتمرير `/D=<installDir>` عند إطلاق الباتش للإصدارات القادمة مع احترام إلغاء `UAC` (`1223`) دون تكرار النافذة.
- **`tests/unit/lightweightPatchUpdater.test.ts`:** توسيع الاختبارات للتحقق من `UTF-8 BOM`، `/INPUTCHARSET UTF8`، سلامة النص العربي `UTF-16LE` داخل موارد `PE` للملف المبني، وتطبيق فعلي معزول للباتش (`/S /NORUN /TESTMODE`) على مسار عربي مع التحقق من استبدال `app.asar` وتنظيف `_patch_staging` وحفظ `data/lab.db` ورفض عدم تطابق `baseRuntimeHash` برمز خروج `10`.
- **تحديث أصول الباتش في `v2.6.1` (دون إعادة رفع المثبّت الكامل `131.77 MB`):** إعادة بناء ورفع `Labryo.LIMS.Patch.2.6.1.exe` (`4.09 MB`، `4293269` بايت، `SHA-256: 64e3dab9...`) و`.sha256` و`latest.json` على نفس إصدار `v2.6.1`.

### إصلاح جذري لثبات إرسال واتساب بعد السكون وإغلاق سباق الحفظ التلقائي وتسمّم `mediaConn` (`whatsappWebEngine` + `outboxWorker` + `UnifiedActionBar` + `Electron`)
- **`apps/web/src/lib/whatsappWebEngine.ts`:**
  - إضافة الحالة الدقيقة `'RECONNECTING'` (بجانب `'CONNECTED'`/`'PAIRING'`/`'DISCONNECTED'`) وحارس `isSocketTransportOpen` / `isTransportReady()` لإغلاق حالة «متصل كاذب» (`status === 'CONNECTED'` على مقبس ميت أو غير مفتوح بعد).
  - إضافة فحص الحيوية الفعلي بعد السكون (`probeSocketLiveness` بإرسال `w:p` بمهلة `2.5s` بعد خمول `> 45s`) لهدم المقابس الشبحية وإعادة الاتصال النظيف قبل الرفع، مع دالة الإيقاظ الفوري `wakeIfNeeded(reason)` التي تكسر مؤقت التهدئة `5m` وتعيد ضبط `reconnectAttempts` دون إطلاق جلسة `QR` جديدة وباحترام `conflictBlocked`.
  - تعميم التعافي الذاتي في `dispatchWithProtocolRecovery` (لمسارَي `primary_pn` و`fast_lid`) لإعادة الاتصال مرة واحدة وتجديد `mediaConn` المسمّمة عند أي خطأ نقل أو وسائط قابل للاسترداد (`408`/`428`/`5xx`/`Timed Out`/`Connection Closed`/`Media upload failed`)، مع تسخين مسبق متوازٍ لـ `prewarmMeUserDevices` وبث لحظي خالٍ من `PHI` عبر `SSE` (`SYSTEM/whatsapp_status`).
- **`apps/web/src/lib/outboxWorker.ts`, `apps/web/src/app/api/whatsapp/wake/route.ts` (جديد), `apps/web/src/lib/rbacPolicy.ts`, `apps/web/src/app/api/whatsapp/send-result/route.ts`:**
  - تحويل صندوق الصادر (`outboxWorker`) إلى عامل واعٍ بحالة الاتصال: انتظار ذكي `10s` في المسار السريع عند وجود جلسة محفوظة، وتأجيل المهمات إلى `PENDING` دون حرق عدّاد `attempts` خلال نافذة `24h` عند الانقطاع مع إيقاظ غير حاجب للمحرك وتفريغ تلقائي فور عودة الاتصال وبث `SSE` خالٍ من `PHI` (`SYSTEM/whatsapp_outbox`)، مقابل تحويل أخطاء الرقم غير المسجّل الدائمة إلى `DEAD_LETTER` فوراً.
  - إضافة المسار المحمي `POST /api/whatsapp/wake` (مسجّل في `rbacPolicy.ts` لـ `FRONT_DESK_AND_CLINICAL` مع دعم `loopback + x-labryo-bridge-secret` لـ `Electron` وحجب `authDir` دائماً)، وتمرير `waitForSocketMs: 10000` وإرجاع `lastError` في استجابة `HTTP 202` مع الحفاظ الصارم على قيد الأمان `Phase 2A` ضد تجاوز `whatsappAutoSendEnabled=false` من أجهزة `LAN` غير المسجّلة بجلسة موظف.
- **`apps/web/src/widgets/unified-workspace/ui/{UnifiedActionBar.tsx,ReceptionSidebar.tsx}`, `apps/web/src/lib/shareReportToWhatsApp.ts`, `apps/web/src/components/{NetworkSyncProvider.tsx,whatsapp/WhatsAppSettingsView.tsx}`:**
  - إغلاق سباق الحفظ التلقائي (`900ms`) مع زر واتساب عند تسجيل عينة جديدة: إلغاء `autoSaveTimerRef` وانتظار `inFlightSaveRef.current` وقراءة `latestRef.current.savedSample` مع قفل إعادة الدخول `isSendingWhatsAppRef` ومؤشر تحميل لمنع أخطاء `HTTP 409` والازدواجية.
  - إلغاء استدعاء `/api/whatsapp/status` المكرر (`skipStatusPrecheck`)، ودعم حالة `RECONNECTING` في الأولوية الصفرية، وتمييز النتيجة بـ `deliveryState` (`delivered`/`queued`/`opened_manual`/`failed`) لعرض `toast.warning` الصادق بدل إشعار نجاح أخضر كاذب ومنع وسم `DELIVERED` قبل الإرسال الفعلي.
  - بث حالة واتساب الحية عبر `NetworkSyncProvider` (`labryo:whatsapp-status`/`labryo:whatsapp-outbox`) وإيقاظ مؤجل `2.5s` عند `labryo:power-resume`/`online`، وتحديث نقطة الحالة ثلاثية الألوان في `ReceptionSidebar` (أخضر/كهرماني/رمادي) ومؤشر `RECONNECTING` في `WhatsAppSettingsView`.
- **`apps/desktop/{main.js,services/electronPdfRenderer.js,services/whatsappAutoPaste.ps1}`:**
  - استدعاء `POST /api/whatsapp/wake` مؤجلاً `2.5s` عبر `x-labryo-bridge-secret` من `handlePowerOrUnlockRecovery` عند استئناف ويندوز من السكون أو فتح القفل؛ وإطالة مهلة خمول نافذة `ElectronPdfRenderer` إلى `30m` للأجهزة بذاكرة `>= 6 GB` (`5m` للأقل)؛ ورفع مهلة استقرار اللصق التلقائي في `whatsappAutoPaste.ps1` (`4200ms`/`3500ms` مع `3` محاولات).
- **الاختبارات والتحقق الحقيقي (بصفر تخمين):**
  - إضافة حزمة المحاكاة الحقيقية **`tests/unit/whatsappIdleAndReliability.test.ts` (`9/9 PASS`)**: خادم `WebSocket` محلي حقيقي (`ws`) لإسقاط النقل الفعلي، محاكاة المقبس الشبحي بعد خمول `> 45s` واكتشافه خلال `~2.5s`، تعافي `mediaConn` المسمّمة (`408`/`428`/فشل غامض)، كسر تهدئة الـ `5` دقائق، صمود `Outbox` عبر `8` دورات انقطاع بصفر حرق محاولات والتفريغ التلقائي بـ `SSE` خالٍ من `PHI`، مصفوفة أمان `POST /api/whatsapp/wake`، حارس `Phase 2A` في `send-result`، مهلة `ElectronPdfRenderer`، وفحوصات العقود.
  - توسيع الاختبار الحي **`tests/live/segments/09_devices_lan_and_whatsapp.live.ts` (`8/8 PASS`)** على خادم الإنتاج الفعلي `next start` خلف `TrustedSocketProxy` + `Chromium` حي: التحقق الحي من `/api/whatsapp/wake`، توليد صور التقرير الفعلية وحفظ `OutboxJob` وعرضه في `/whatsapp`، تسجيل عينة جديدة في `/` والنقر الفوري على واتساب داخل نافذة `<900ms` (صفر `409`، عينة واحدة، فحص حالة واحد، صور حقيقية)، وتبدّل نقطة الحالة الحية في `ReceptionSidebar`.
  - اجتياز: `typecheck` (`0`)، `lint:boundaries` (`444/0`)، `test:domain` (`4/4`)، `test:security` (`12/12`)، `test:unit` (`78/78`)، `npm run build` (`40/40` + `Middleware 37.4 kB`)، و`npm run test:live -- --only=09` (**`8/8 PASS`**).

### توحيد توليد باركود الأنابيب (الافتراض الموحّد `Gel Tube` واحد لكل السيروم) وتطوير إعدادات الباركود
- **`packages/domain/src/tubeCatalog.ts`:**
  - اعتماد الوضع الموحّد (`tubeGroupingMode: 'UNIFIED_BY_TUBE'`) كافتراضي جديد لتوليد باركود الأنابيب: دمج الكيمياء السريرية والسكر (`FBS`/`RBS`/`2H-PP`/`OGTT`/`GCT`) والهرمونات والغدة والمناعة والأمصال والفيتامينات ودلالات الأورام في **`Gel Tube` أصفر واحد (`SST` — `Serum / Gel`)**، و`CBC`/`HbA1c`/فصيلة الدم/`ESR` في **`EDTA` واحد**، والتخثر (`PT/INR`/`APTT`/`D-Dimer`) في **`Citrate` واحد**، مع إلغاء التقسيم الخفي عند تعديل الأقسام (`splitByCustomDepartment: false`) وإلغاء التقسيم القسري عند `10` تحاليل (`maxTestsPerTube: 0` غير محدود افتراضياً).
  - إضافة خيارات التحكم الدقيقة `mergeSerumCompatibleIntoGel` (لدمج فحوصات `"Serum / Fluoride Plasma"` و`"Heparin / Serum"` داخل الـ `Gel Tube` مع حماية فحوصات `Lactate`/`ABG`/`VBG`/`Karyotype` الخالصة وحماية الكالسيوم المتأين `CA-ION` من السقوط على `EDTA`)، وجدول ربط الأقسام القياسية `STANDARD_TUBE_SECTIONS` مع تخصيص `tubeSectionRules` المحمي بحراسة سريرية تمنع خطأ وضع `HbA1c`/`CBC`/`PT-INR`/`Ferritin` على أنبوب غير صحيح، ودالة التوحيد المركزية `resolveTubeClassificationOptionsFromSettings`.
- **`apps/web/src/lib/repos/settingsLicenseRepo.ts`, `tubeRepo.ts`, `labStoreTypes.ts`, `LabContext.tsx`:**
  - حفظ الإعدادات الجديدة داخل `Settings.extendedJson` فقط (بصفر تعديل على `schema.prisma`) مع تفعيل سياسة **الخيار (أ)** الآمنة عند القراءة (`hydrateSettingsFromRow` بدون كتابة أو انحراف على قواعد المختبرات القديمة): المختبرات الجديدة أو القائمة التي لم تضبط إعدادات الباركود سابقاً تحصل تلقائياً على الافتراض الموحّد، بينما المختبرات القائمة التي خصّصت طابعة/إعدادات الباركود سابقاً مع فصل الهرمونات تحتفظ باختيارها دون مفاجأة.
  - تحديث `tubeRepo.ts` لاستخدام `resolveTubeClassificationOptionsFromSettings` وإصلاح حد الدمج (`maxTestsPerTube <= 0`) وتوافق الأنابيب المفتوحة `PENDING_DRAW` عند إضافة تحاليل جديدة.
- **`apps/web/src/features/barcode-labels/ui/BarcodeSettingsPanel.tsx`, `apps/web/src/app/api/samples/[id]/barcode/route.ts`, `apps/web/src/widgets/unified-workspace/{lib/tubeBadges.ts,model/useUnifiedWorkspace.ts}`, `apps/web/src/components/catalog/CatalogManagerView.tsx`:**
  - تقديم قسم **«توليد باركود الأنابيب (التيوبات) وتوحيد الأقسام»** في صدارة إعدادات الباركود ببطاقتي وضع جاهزتين («الوضع الموحّد — `Gel Tube` واحد للكل» و«الوضع المفصّل»)، وخريطة توزيع الأقسام التفاعلية، ومحاكي فوري حي يعرض عدد ومحتوى الباركودات قبل الحفظ.
  - ربط شارات الأنابيب في الشاشة الرئيسية `/` ودليل التحاليل `/catalog` بنفس إعدادات الباركود المركزية، وإضافة عدّاد `+N` نظيف لسطر رموز الفحوصات في الملصق الحراري عند تعدد الفحوصات المدمجة على أنبوب واحد.
- **`tests/unit/tubeBarcodeSystem.test.ts`:** توسيع الاختبارات إلى **`22/22`** تغطي الافتراض الموحّد، دمج السكر، عدم التقسيم بـ `categoryUserEdited`/`maxTestsPerTube=0`، الحماية السريرية لـ `tubeSectionRules`، دمج الفحوصات المضافة في نفس الأنبوب، وتوافق ترقية المختبرات القائمة (الخيار أ).

### إعادة تصميم طباعة ورقة الفحص المهبلي المباشر (`H.V.Swab`) بتصميم واسع وواضح وبخطوط كبيرة وعريضة (`Bold`) مع ضمان صارم لصفحة واحدة فقط
- **`apps/web/src/app/api/samples/[id]/print/PrintBody.ts` & `apps/web/src/app/api/samples/[id]/print/route.ts`:**
  - إضافة محرك التكيّف الذكي لميزانية الصفحة `computeHvsAdaptiveLayout` (`6` مستويات لـ `A4`: `XL`/`L`/`M`/`S`/`XS`/`MIN` و`4` مستويات لـ `A5`: `L`/`M`/`S`/`MIN`) الذي يحسب الارتفاع الفعلي المتاح لكل مختبر وفق الترويسة والهوامش والورق المروّس والخلفية الجاهزة والتذييل الحديث/الكلاسيكي وشريط التعديل والملاحظات ونوع الخط، ويختار أوسع وأكبر تخطيط ممكن داخل الصفحة الواحدة مع ضمان رياضي وبصري لعدم العبور إلى الصفحة الثانية نهائياً.
  - استعادة أناقة التصميم الكلاسيكي الواسع (بانر مزدوج السطر مع شارة `H.V.SWAB`، حواشي صفوف مريحة `4.2px–6.5px` على `A4` وارتفاع سطر `1.24–1.30` بدل الضغط المفرط `1.5px` في `v2.6.0`) مع تكبير وتغميق كافة الخطوط بجعلها **`Bold` وداكنة عالية التباين (`#0f172a`)**: أسماء الفحوصات `PARAMETER` (`13–14px`، سماكة `800`)، النتائج `RESULT` (`13–14px`، سماكة `800`/`900`)، عمود النورمال `IDEAL RANGES` (`12–12.8px`، سماكة `700` وعرض `48%` على `A4` و`51%` على `A5` لمنع الالتفاف)، وصندوق بيانات المريض ورقم العينة `Sample ID` (`13px` سماكة `800` محصور بـ `:has(.hvs-compact-sheet)` دون المساس ببقية التقارير)، مع إزالة التضارب الثابت لـ `line-height` من `route.ts` وإبقاء حماية `!important` ضد تجاوزات القوالب (`RELAXED`/`LARGE`/`COMPACT_COLORFUL_A5`/`BLACK_WHITE`).
- **`tests/unit/specialFormsAndPrint.test.ts`:** تحديث وتوسيع اختبارات القسم `8` للتحقق من `computeHvsAdaptiveLayout` والتدرج الرتيب والخطوط العريضة (`800`/`700`/`900`) واستعادة شارة `H.V.SWAB` وتغطية `A4`/`A5` والورق المروّس والحالات القصوى.
- **التحقق الحي بـ `Chromium` والـ `PDF` الفعلي:** اجتياز **`31/31`** سيناريو حياً عبر الخطوط المدمجة أوفلاين (`Tajawal`, `Cairo`, `Noto Kufi Arabic`, `Changa`, `Amiri`, `Inter`) والقوالب المتعددة والورق المروّس (`50/35mm` و`60/40mm`) وأسوأ حالات الترويسة والتذييل الحديث على `A4` و`A5` بنتيجة **صفحة `PDF` واحدة حصراً (`0` عبور للصفحة الثانية)** وفحص بصري للقطات `PNG`.

### إصلاح جذري ومعايرة بصرية (`Chromium`) لانقسام صفحات الفحوصات القليلة (`3` فحوصات على ورقتين) وصفحات العناوين اليتيمة
- **`apps/web/src/app/api/samples/[id]/print/PrintBody.ts`:**
  - استبدال أوزان الصفوف والعناوين التقديرية بنموذج ميزانية بكسل مُعاير فعلياً داخل `Chromium` (`@media print` على الخطوط الـ `14` المدمجة أوفلاين ومعايرة على أطول خط `Tajawal` عند `96 DPI`) عبر الدالتين النقيتين المصدّرتين `computeGeneralRowMetricsPx` و`computeGeneralSectionHeaderWeights`.
  - تصحيح `computeGeneralPageMaxWeight` لمنع الاحتساب المزدوج للترويسة المحذوفة عند استخدام الورق المروّس أو الخلفية الجاهزة (`isPreprinted` / `hasLetterheadBg`: استخدام ارتفاع الفاصل الفعلي `20px` أو شريط الأكواد `58–72px` وإسقاط خصومات الترويسة الرقمية `headerPaddingY`/`supervisors`/`logoWidthMm`)، مع الحفاظ التام على التوافق الخلفي للمعاملات الاختيارية.
  - معايرة `computeGeneralTestRowWeight` بدقة لنسبة ارتفاع السطر الإضافي في `Reference Range` وفق نمط التباعد (`COMPACT`/`COMFORTABLE`/`RELAXED`) وحدود الالتفاف الحقيقية لـ `A4`/`A5` مع/بدون عمود `PREVIOUS` وتاريخ النتيجة السابقة.
  - استبدال أوزان عناوين التخصصات والمجموعات المضخّمة (`1.5`/`1.0`/`1.25`/`0.8`) بنسب متناسبة مع ارتفاعها الفعلي (`~0.85`/`~0.71`/`~0.77`/`~0.64` في `RELAXED+LARGE`)، واستعادة ارتفاع `20px` لشارة `Page X of Y` تلقائياً عند اتساع التقرير في ورقة واحدة (`maxWeightSinglePage`).
  - تحصين حلقة التقسيم بحارس `currentPageHasTestRow` ونظرة استباقية كاملة عبر كل العناوين المتتالية + أول صف فحص (`orphanLookaheadWeight`) لإغلاق خلل توليد صفحة تحتوي على عنوان تخصص يتيم بصفر فحوصات (كما كان يحدث مع `HB + FBS + TSH` على الورق المروّس).
- **`tests/unit/printPaginationAndOverflow.test.ts` & `tests/unit/printPreviewParityAndPaperSize.test.ts`:**
  - توسيع اختبارات الانحدار لتغطي `17` سيناريو حقيقياً لـ `3` فحوصات على ورقة واحدة (`FBS+TSH+VITD`، `UREA+CRP+FT3`، `FSH+LH+PRG`، `HB+FBS+TSH`، `HB+TSB+ALP`، `TSH+FT4+FT3` على `A4`/`A5` مع `RELAXED`/`COMFORTABLE`، `specialty`/`category`/بدون تجميع، `ALL`/`APPLICABLE_ONLY`، و`Preprinted`/`Modern Footer`) وحماية صفر صفحات فارغة/يتيمة مع إبقاء حماية فيضان التقرير الطويل (`#2691` ذو `23` فحصاً).
- **التحقق الحي بـ `Chromium` والـ `PDF` الفعلي:** اجتياز **`47/47`** سيناريو حياً عبر المسار الإنتاجي `GET /api/samples/[id]/print` + `SQLite` معزول + الخطوط الحقيقية `/fonts/*.woff2` + `page.pdf()` (تطابق `1:1` بين عدد البطاقات وصفحات `PDF`، صفر فيضان، صفر صفحات يتيمة، وفحص بصري لـ `5` لقطات شاشة `PNG`).

## [2.6.0] - 2026-12-14

### ضغط أسطر وحواشي تقرير طباعة الفحص المهبلي المباشر (`H.V.Swab`) لتوفير المساحة على `A4` و`A5`
- **`apps/web/src/app/api/samples/[id]/print/PrintBody.ts` & `apps/web/src/app/api/samples/[id]/print/route.ts`:**
  - ضغط الكثافة العمودية لفورمة الطباعة (`HVS_SWAB`) بأقصى قدر ممكن مع الحفاظ على وضوح القراءة السريرية: تحويل البانر العلوي لسطر واحد مضغوط (`padding: 2px 7px` على `A5` و`3px 9px` على `A4`)، وخفض الحواشي العمودية للأسطر إلى `1px 5px !important` (`A5`) و`1.5px–1.8px 6px !important` (`A4`) وارتفاع السطر `1.05`/`1.12` لحمايتها من تجاوزات القوالب (`COMPACT_COLORFUL_A5` / `RELAXED`).
  - تثبيت تخطيط الجدول (`table-layout: fixed`) وإعادة توزيع عرض الأعمدة (`31%` / `22%` / `47%`) مع `<th scope="col">` لمنع التفاف نصوص `IDEAL RANGES` الطويلة إلى سطرين، وتوضيح عمود النورملات (`IDEAL RANGES`) وصندوق `Clinical Remarks` بلون داكن عالي التباين (`#0f172a` وسماكة `600` وحجم أوضح بدل الرمادي الباهت)، وتقليص الفراغ السفلي لصندوق المريض فوق `.hvs-compact-sheet`؛ التحقق الحي عبر `Chromium`/`Puppeteer`: انخفاض ارتفاع التقرير الكلي إلى `347px` على `A4` و`264px` على `A5` بصفحة `PDF` واحدة وصفر التفاف أسطر.
- **`tests/unit/specialFormsAndPrint.test.ts`:** توسيع اختبارات القسم `8` للتحقق من `.hvs-compact-sheet` و`table-layout: fixed` وحماية `!important` للحواشي وارتفاع السطر وعرض عمود `47%` على `A4` و`A5`.

### نظام التحديث الخفيف الذري (`NSIS Patch Installer ~4–8 MB`) وإصلاح إيميلات فشل `CI` على `GitHub Actions`
- **`tools/lib/runtime-fingerprint.js` & `tools/build-patch-installer.js` & `apps/desktop/installer-patch.nsi`:**
  - إضافة حساب بصمة البيئة الأساسية الحتمية (`baseRuntimeHash` لملفات `Electron` الثابتة و`node.exe` و`standalone/node_modules` شاملةً `.prisma/client` دون التأثر بـ `rcedit`) وحفظها في `resources/engine/base-runtime.json`.
  - بناء مثبّت ترقية خفيف رسمي بـ `NSIS LZMA` (`Labryo.LIMS.Patch.<ver>.exe` بحجم فعلي **`~4.08 MB`** بدل `131.74 MB` — توفير **`96.9%`**) يحدّث `app.asar` و`app.asar.unpacked` وطبقة الويب (`.next`, `public`, `prisma`, `server.js`) مع الاستبعاد الصارم لـ `node_modules` و`apps/web/data/` (`lab.db`/`lab_store.json`)، والاستبدال الذري المقاوم لانقطاع الكهرباء (`_patch_staging` → `_patch_prev` + `swapRollback`) وتحديث `DisplayVersion` بسجل ويندوز.
- **`apps/desktop/services/updateService.js` & `apps/desktop/main.js`:**
  - إضافة مقيّم الأهلية `resolveLightweightPatchPlan` وتنزيل `downloadFileWithSha256` مع التراجع التلقائي الصامت للمثبّت الكامل (`131 MB`) عند اختلاف البصمة أو عارض الشبكة أو تفعيل زر الطوارئ `rollout.patchEnabled: false`، وحماية `TOCTOU SHA-256` قبل إغلاق الخادم، مع قصر التحديث الخفيف على قناة `modern` فقط وإبقاء `win7x64`/`legacy` على المثبّت الكامل وتنظيف `_patch_prev` بعد الإقلاع السليم في `main.js`.
- **`tools/build-standalone-installer.js` & `tools/deploy/publish_desktop_release.js`:**
  - تضمين `base-runtime.json` وبناء `Labryo.LIMS.Patch.<ver>.exe` تلقائياً مع كل مثبّت كامل، ودعم `modern.patch` و`--disable-patch` في `latest.json` وخطة الرفع.
- **إصلاح إيميلات فشل `CI Quality & Security Gates` (`.github/workflows/ci.yml`, `tools/run_test_suite.mjs`, `tests/unit/{lanConnectAndPwa,phase3SmartInstaller}.test.ts`):**
  - عزل قاعدة SQLite مؤقتة لـ `cbcDiagramsAndLayoutSync.test.ts` في `needsTempSqliteDb`، تطبيع المسار القصير `8.3` (`RUNNER~1`) بـ `fs.realpathSync.native` في `lanConnectAndPwa.test.ts`، فحص أرشيف `Smart-Installer.zip` بالذاكرة عبر `.NET ZipFile` في `phase3SmartInstaller.test.ts`، وترقية `actions/checkout@v5` و`actions/setup-node@v5` لإزالة تحذير `Node 20`.
- **الاختبارات والتحقق:** إضافة `tests/unit/lightweightPatchUpdater.test.ts` (`8/8 PASS`، شاملاً ترجمة `makensis /WX` بـ `0` تحذيرات وحجم `4.08 MB`)، واجتياز `typecheck` (`0`)، `lint:boundaries` (`443/0`)، `test:domain` (`4/4`)، `test:security` (`12/12`)، `test:upgrade` (`5/5`، `0` انحراف)، `test:unit` (**`77/77 PASS`**)، وبناء الإنتاج `npm run build` (`Next.js 15.5.29`, `40/40` + `Middleware 37.4 kB`).

### ترقية المثبّت الذكي إلى `v2.1` (بديل التحميل عبر المتصفح لأجهزة Win7 القديمة + إصلاح قصّ النص والـ Bidi)
- **`tools/smart-installer/LabryoSmartInstaller.cpp`, `win32_minimal.h`, `build-smart-installer.js`:**
  - إضافة زر **«التحميل عبر المتصفح»** (`IDC_BTN_BROWSER`) يظهر تلقائياً عند فشل `WinHTTP` بخطأ `TLS 1.2` (`ERROR_WINHTTP_SECURE_FAILURE`/`12157`/`12030`/`12031`) أو خطأ الشبكة على أجهزة `Windows 7 SP1` التي لا تملك تحديث `KB3140245` (سواءً أثناء الفحص التلقائي عند الإقلاع أو عند محاولة التنزيل)، مع احترام مفتاح الإيقاف الإداري `rollout`/`blockedVersions` وعدم إظهاره عند الحجب.
  - حقن روابط التحميل المباشرة الموثوقة لكل قناة (`modern`/`win7x64`/`legacy`) تلقائياً وقت البناء من `apps/desktop/dist/latest.json` مع تفضيل الرابط الحي عند توفره، وفتح الرابط عبر `ShellExecuteExW` في متصفح الجهاز الافتراضي.
  - توسيع ارتفاع شاشة الحالة (`512px` إجمالي، و`44px` لسطر الحالة و`26px` للتفاصيل بدون `SS_ENDELLIPSIS`) لعرض رسائل الخطأ كاملة على سطرين دون قصّ (`...`)، وإصلاح تشوه Bidi في عنوان النسخة `(64-bit)` وتذييل الترويسة عبر علامات العزل `\x200E`/`\x200F`.
- **`tests/unit/phase3SmartInstaller.test.ts`:** توسيع الاختبارات (`6/6 PASS`) للتحقق من `browserFallbackUrl` الموثوق لكل قناة (`modern`/`win7x64`/`legacy`) وفحص PE صفري الاعتماديات (`134 KB`، أرشيف واتساب `ZIP` `52.07 KB`).

## [2.5.9] - 2026-12-13

### إصلاح جذري لتشوّه طباعة تقرير نسب الأطباء (`DoctorCommissionsPanel` & `doctorCommissionReport`)
- **`apps/web/src/components/financials/DoctorCommissionsPanel.tsx` & `PrintPreviewModal.tsx`:**
  - إزالة الـ `iframe` المخفي بأبعاد `0×0` (`hiddenPrintIframeRef` مع `visibility: hidden`) الذي كان يسبّب انهيار وتكدّس الأعمدة والنصوص عند استدعاء `iframe.contentWindow.print()` مباشرةً، وربط زر «طباعة» بنافذة المعاينة والطباعة الرسمية الموحّدة `PrintPreviewModal` عبر المسار الخادمي `/api/doctors/[id]/report?format=html&paperSize=A4` مع دعم اختيار الطابعة والقياس (`A4`/`A5`) والطباعة الصامتة أو بحوار الطابعة وحفظ/مشاركة `PDF`.
- **`apps/web/src/lib/doctorCommissionReport.ts` & `apps/web/src/app/api/doctors/[id]/report/route.ts`:**
  - تضمين الخطوط العربية المدمجة أوفلاين (`Cairo` و`Tajawal` من `/fonts/*.woff2`) لضمان سلامة رسم الحروف العربية في الطباعة و`PDF`.
  - إصلاح `@media print` بتحويل `.pages-container` من `display: flex` (الذي يكسر تقسيم الصفحات في Chromium) إلى `display: block !important` ومنع انقسام الصفوف والتواقيع وبطاقات الملخص (`break-inside: avoid`).
  - تثبيت أعمدة جدول الحالات (`table-layout: fixed` بنسب مئوية متوازنة مع `colgroup`) ومنع فيضان التحاليل الطويلة وعزل اتجاه الأرقام عن العملة العربية (`money-wrap`)، مع دعم قياس `A4` و`A5`.
- **`tests/unit/doctorCommissionsSystem.test.ts`:** توسيع الاختبارات (`9/9 PASS`) للتحقق من تضمين الخطوط العربية و`table-layout: fixed` و`display: block !important` في الطباعة ودعم `A5` وإزالة `hiddenPrintIframeRef`.

## [2.5.8] - 2026-12-13

### توحيد معاينة الفورمة مع الطباعة الفعلية وإصلاح قياس الأوراق وحماية التذييل (بصفر تأثير على المختبرات المثبّتة مسبقاً)
- **`apps/web/src/app/api/templates/preview/route.ts` & `apps/web/src/app/api/templates/blank/print/route.ts` & `apps/web/src/app/api/samples/[id]/print/route.ts`:**
  - إزالة النصوص الافتراضية الوهمية الخادعة (`بغداد - شارع الكندي`، `07700000000`، اسم المختبر الافتراضي، ونص التذييل الإنجليزي البديل) من معاينة المصمم وطباعة الفورمة الفارغة و`renderFooter` لتعرض المعاينة ما سيُطبع فعلياً 1:1 دون تضليل، وتوحيد شرط `isPreprinted` عند استخدام خلفية فورمة جاهزة (`hasLetterheadBg`).
  - إضافة هامش أمان ارتفاع داخل `@media print` (`295mm` لـ `A4` و`207mm` لـ `A5`) مع `break-inside: avoid` على `.report-footer-pinned` لمنع قصّ التذييل أو طرده لصفحة ثانية فارغة، وتسجيل `paperSize` الفعلي في سجل التدقيق و`markSamplePrintedSql`.
- **`apps/web/src/app/api/samples/[id]/print/PrintHeader.ts`:**
  - جعل القوالب الـ 27 الكلاسيكية والحديثة تحترم خيار `contactPlacement` و`ownerPlacement` عند ضبطه صراحةً على `footer` أو `none`، ومنع طباعة فواصل يتيمة عند فراغ العنوان والهاتف، مع الحفاظ على سلوك المختبرات القائمة 100% عند عدم تعيين هذه الحقول.
- **`apps/web/src/app/api/samples/[id]/print/PrintBody.ts`:**
  - توسيع `computeGeneralPageMaxWeight` بمعاملات اختيارية (`hasModernFooterOwner`, `hasModernFooterContact`, `headerPaddingY`, `supervisorsInHeaderCount`, `logoWidthMm`) لاحتساب المساحة العمودية الفعلية للتذييل الحديث والترويسات الطويلة ومنع فيضان التذييل خارج الورقة دون تغيير أي أرقام توافقية للمختبرات الكلاسيكية.
- **`apps/web/src/lib/printHelper.ts` & `apps/web/src/components/LabContext.tsx` & `apps/web/src/components/common/PrintPreviewModal.tsx`:**
  - إضافة `resolveSafeReportPaperSize` لضمان تمرير قياس ورق محدّد (`A4`/`A5`) دائماً إلى الطباعة الصامتة في Electron (مع مزامنة `labryo_default_paper_size` في `LabContext`)، لإغلاق ثغرة سقوط الطابعة على `US Letter` الأقصر بـ `17.6mm` والذي كان يقصّ التذييل.
  - إضافة زر «بحوار الطابعة» (`silent: false`) بجانب زر الطباعة الفورية الصامتة داخل `PrintPreviewModal` لتعريفات الطابعات التي تتطلب تأكيد درج `A5` يدوياً.
- **`apps/web/src/components/workspace/PaperDesignerV2.tsx` & `Step3PaperTable.tsx`:**
  - إضافة `flushPendingAutoSave` عبر `keepalive: true` عند `pagehide`/`beforeunload`/unmount حتى لا تضيع تعديلات المصمم قبل انتهاء نافذة الـ `800ms`.
  - إضافة تنبيه هادئ غير حاجب عند ضبط الهوامش دون الحد الآمن للطابعات الورقية (`<8mm` أعلى/أسفل أو `<6mm` جانبياً) مع زر «ضبط هوامش آمنة تلقائياً» دون تعديل إعدادات أي مختبر مثبّت مسبقاً.
- **`tests/unit/printPreviewParityAndPaperSize.test.ts`:** اختبار وحدة وتكامل جديد (`5/5 PASS`) يثبّت جميع النقاط مع التحقق من التوافق الخلفي الكامل.
- **التحقق:** اجتياز `typecheck` (`0`)، `lint:boundaries` (`443/0`)، `test:domain` (`4/4`)، `printPreviewParityAndPaperSize`، `printPaginationAndOverflow`، `designerPreviewPrintParity`، `previewHeaderSelection`، `letterheadBlankFormExport`، `tests/golden/pdf_render.test.ts`، `test:upgrade` (`5/5`، `0` انحراف)، وبناء الإنتاج `npm run build` (`Next.js 15.5.29`, `40/40` + `Middleware 37.4 kB`).

### إظهار جميع خيارات مصمم الفورمة (`PaperDesignerV2`) بشكل دائم ومباشر
- **`apps/web/src/components/workspace/designer/DesignerPrimitives.tsx`:**
  - تحويل مكوّن `DesignerDisclosure` من قائمة مطوية قابلة للفتح والإغلاق (`<details>`/`<summary>` + أيقونة السهم) إلى قسم فرعي مفتوح وظاهر دائماً، مما يُظهر كافة خيارات الضبط السريع، القائمة المنسدلة للقوالب، الألوان اليدوية، تنسيق اسم المختبر، الرمز الكلاسيكي، الهوامش، الخطوط الـ 14، أحجام الخطوط، أعمدة الجدول، وإعدادات التذييل والختم مباشرةً دون الحاجة للنقر على العنوان.
- **`apps/web/src/components/workspace/designer/Step4SecurityReports.tsx` & `apps/web/src/components/workspace/PaperDesignerV2.tsx`:**
  - إزالة غلاف الطيّ الزائد عن بطاقتَي «مفاتيح إظهار وإخفاء عناصر التقرير (8 عناصر)» و«العملة وتحويل أسعار الكتالوج» مع دمج كلمات البحث في البطاقة الأم، وتنظيف قواعد CSS المهملة الخاصة بـ `<details>`/`<summary>`.
- **`tests/unit/reportDesignerFixes.test.ts`:**
  - إضافة فحص انحدار (القسم 7) يضمن عدم استخدام `<details>` أو `<summary>` أو غلاف الطيّ داخل ملفات `PaperDesignerV2` وخطواته الأربع.
- **التحقق:** اجتياز `typecheck` (`0`)، `lint:boundaries` (`443/0`)، `test:domain` (`4/4`)، `reportDesignerFixes`، `designerPreviewPrintParity`، `cbcDiagramsAndLayoutSync` (`5/5`)، وبناء الإنتاج `npm run build` (`Next.js 15.5.29`, `40/40` + `Middleware 37.4 kB`).

### خيار دايكرام (منحنيات) صورة الدم للإدخال اليدوي + مزامنة تغيير الجهاز وإصلاح معاينة `CBC` الحية
- **`apps/web/src/app/api/samples/[id]/print/cbc/CbcPrintTemplates.ts`:**
  - إضافة المولّد النقي `buildIllustrativeCbcHistograms(parsed)` لتوليد منحنيات `WBC / RBC / PLT` توضيحية متكيّفة مع قيم المريض الفعلية (`MCV` و`RDW` و`MPV` و`PDW` ونسب التفريق الخلوي)، مع تفعيلها **فقط** عند تمكين خيار `settings.showManualCbcHistograms === true` وغياب منحنيات جهاز تحليل حقيقية في `SampleHistogram` (مما يحفظ قاعدة السلامة السريرية `AUD-38` مغلقة افتراضياً 100% وأولوية منحنيات الأجهزة الحقيقية دائماً).
- **`apps/web/src/lib/cbcDeviceConfig.ts`:**
  - مزامنة `cbcLayoutTemplate` تلقائياً عند تغيير **«نوع الجهاز»** في نافذة `CbcModal` (`saveLastSelectedCbcDevice`) للأجهزة الأربعة (`SWELAB_3PART` / `MINDRAY_3PART` / `MINDRAY_5PART` / `SYSMEX_3PART`) حتى ينعكس التغيير فوراً في المعاينة والطباعة دون تعارض مع اختيار القالب من `/settings`.
- **`apps/web/src/components/workspace/designer/{Step4SecurityReports.tsx,designerState.ts}` & `PaperDesignerV2.tsx` & `LabContext.tsx` & `labStoreTypes.ts` & `settingsLicenseRepo.ts`:**
  - إضافة مفتاح **«إظهار دايكرام (منحنيات) صورة الدم عند الإدخال اليدوي»** (`showManualCbcHistograms`، مغلق افتراضياً `false` ومحفوظ في `Settings.extendedJson`) داخل بطاقة «فورمات أجهزة صورة الدم الشامل (CBC)» في `/settings`.
  - إصلاح زر «طباعة تجريبية لتصميم CBC المختار» في `PaperDesignerV2.tsx` للبحث عن أول عينة تحتوي فعلياً على `CBC` ضمن آخر `25` عينة مع تراجع تلقائي إلى معاينة `CBC` الحية بالقالب المختار بدلاً من عرض صفحة فارغة.
- **`apps/web/src/app/api/templates/preview/route.ts`:**
  - إصلاح `buildSampleFixture('cbc')` لإرجاع فحص `CBC` مجمّع فعلي (`code: 'CBC'` وبنية `ERYTHROID`/`PLATELETS`/`LEUKOCYTES`/`DIFFERENTIAL`) بدلاً من `8` فحوصات منفردة، ودعم `?cbcLayout=` في `GET`، لتعمل معاينة `CBC` الحية والتبديل بين التصاميم الـ 5 ومفتاح المنحنيات لحظياً 1:1.
- **`tests/unit/cbcDiagramsAndLayoutSync.test.ts`:** حزمة اختبارات وحدة وتكامل جديدة (`5/5 PASS`) تغطي الحفاظ على `AUD-38` عند الإيقاف الافتراضي، التفعيل الاختياري عبر التصاميم الـ 5، تكيّف قمة `RBC` مع `MCV` وأولوية المنحنيات الحقيقية، معاينة `CBC` الحية (`ON/OFF`)، ومزامنة `CbcModal -> cbcLayoutTemplate`.
- **التحقق:** اجتياز `typecheck` (`0`)، `lint:boundaries` (`443/0`)، `test:domain` (`4/4`)، `cbcDiagramsAndLayoutSync` (`5/5`)، `batch1_clinicalSafety`، `designerPreviewPrintParity`، وبناء الإنتاج `npm run build` (`Next.js 15.5.29` + `Middleware 37.4 kB`).

### تفعيل حظر مستخدمي البرنامج عن بُعد عبر قائمة موقّعة (`Ed25519`) على GitHub (`Fail-Open`)
- **`apps/web/src/lib/licensing.ts` & `apps/web/src/lib/labStoreTypes.ts`:**
  - إضافة التحقق التشفيري لقائمة الحظر الموقّعة بـ `Ed25519` (`verifyRevocationManifest`, `buildCanonicalRevocationPayload`, `hashHardwareIdForRevocation`, `findRevocationEntryForMachine`) مع ختم محلي مستقل (`createRevocationSeal`/`verifyRevocationSeal`) وحقول اختيارية في `LicenseStore` بدون المساس مطلقاً بحساب `tamperSeal` أو تراخيص المختبرات المفعّلة مسبقاً (`LIC2-`/`LIC-`).
  - دعم فك الحظر أوفلاين عبر أي مفتاح `LIC2-` جديد صادر بعد تاريخ الحظر (`isLicenseSupersedingRevocation`).
- **`apps/web/src/lib/licenseRevocation.ts`:**
  - وحدة فحص ومزامنة خلفية غير حاجبة (`0ms` على زمن الإقلاع) تقرأ `https://raw.githubusercontent.com/hasden1999/lab-releases/HEAD/revoked.json` مع سياسة **Fail-Open صارمة 100%** (لا يتأثر أي مختبر مفعّل عند انقطاع الإنترنت أو `HTTP 404` أو توقيع غير صالح)، وتثبّت الحظر محلياً بشكل مختوم عند تطابق بصمة الجهاز لمنع الالتفاف بقطع الإنترنت، وتزيله تلقائياً عند فك الحظر أونلاين.
- **`apps/web/src/app/api/license/status/route.ts` & `apps/web/src/app/api/license/activate/route.ts` & `apps/web/src/components/TrialLockGuard.tsx`:**
  - إعادة حالة `REVOKED` عند تطابق الحظر مع دعم `?refreshRevocation=1` لزر إعادة الفحص الفوري، ومنع إعادة استخدام مفتاح قديم أثناء الحظر (`HTTP 403`) مع قبول المفتاح الجديد الصادر بعد تاريخ الإيقاف، وعرض شاشة قفل `REVOKED` على تطبيق سطح المكتب ومتصفحات `LAN` مع إبقاء سلوك المختبرات غير المحظورة دون أي تغيير.
- **`scripts/license-keygen.mjs`:**
  - إضافة أوامر إدارة الحظر والنشر المباشر إلى GitHub: `ban` و`unban` و`ban-list` و`ban-check` و`ban-publish` مع تشفير البصمات بـ `SHA-256` والتوقيع التلقائي بـ `Ed25519`.
- **`tests/unit/remoteLicenseRevocation.test.ts`:** اختبار وحدة وتكامل شامل (`6/6 PASS`) يغطي سلامة المختبرات المفعّلة (`404`/أوفلاين/تزوير/حظر مختبر آخر)، استمرارية الحظر أوفلاين، منع إعادة تشغيل المفتاح القديم، وفك الحظر أوفلاين وأونلاين.
- **التحقق:** اجتياز `typecheck` (`0`)، `lint:boundaries` (`443/0`)، `remoteLicenseRevocation.test.ts` (`6/6`)، `firstRunTrialAndOnboarding.test.ts` (`10/10`)، `test:security` (`12/12`)، وبناء الإنتاج `npm run build` (`Next.js 15.5.29`, `40/40` + `Middleware 37.4 kB`).

### إصلاح جذري لفيضان صفحات طباعة التقرير (`RELAXED` + `LARGE` + `ALL` + `AMENDED`) وكسر كلمة `Negative`
- **`apps/web/src/app/api/samples/[id]/print/PrintBody.ts`:**
  - استبدال فحص `paddingStr.includes('4px')` المعيب (الذي كان يطابق `11px 14px` لتباعد «واسع ورحب `RELAXED`» بالخطأ فيرفع سعة الصفحة إلى `22` بدل خفضها، مسبباً فيضان ورقة ثانية مبتورة بلا ترويسة ولا اسم مريض) بدوال نقية مصدّرة: `parseVerticalPaddingPx` و`computeGeneralPageMaxWeight` (بدعم تقليل السعة عند الخط الكبير `>= 13.5px` وعند وجود شريط التعديل `AMENDED / REVISED REPORT`).
  - إضافة `computeGeneralTestRowWeight` لاحتساب الوزن الفعلي للأسطر المتعددة في عمود `Reference Range` عند تفعيل «كافة المديات المرجعية `ALL`» (شاملاً الفحوصات ذات المديين و`TSH` والمديات النصية متعددة الأسطر وأسماء الفحوصات الطويلة) ومنع ترك عنوان قسم يتيم أسفل الصفحة.
  - استبدال `overflow-wrap: anywhere` في خلية النتيجة بـ `overflow-wrap: break-word; word-break: normal; min-width: 76px` لمنع انكسار الكلمات القصيرة مثل `Negative` إلى `Negativ / e` في الـ `PDF`.
  - تكييف حشوة جدول `G.U.E` بمقدار طفيف (`3px 10px`) عند وجود شريط `AMENDED` أو ملاحظات طويلة لمنع سقوط سطر التذييل الأخير على ورقة فارغة، مع إبقاء فورمة `G.U.E` القياسية دون أي تغيير.
- **`tests/unit/printPaginationAndOverflow.test.ts`:** حزمة اختبارات انحدار جديدة (`5/5 PASS`) تغطي تحليل الحشوة العمودية، سعات الصفحات، أوزان الأسطر المتعددة، إعادة تمثيل التقرير متعدد الأقسام (`23` فحصاً) بصفر عناوين يتيمة، وتوازن `G.U.E` مع `AMENDED`.
- **التحقق:** اجتياز `typecheck` (`0`)، `lint:boundaries` (`442/0`)، `test:domain` (`4/4`)، `test:unit` (`72/72`)، `test:security` (`12/12`)، `test:acceptance` (`1/1`)، `test:upgrade` (`5/5`)، `tests/golden/pdf_render.test.ts`، وبناء الإنتاج `npm run build` (`Next.js 15.5.29`, `40/40` + `Middleware 37.4 kB`).

### إضافة قسم «الفحوصات الحاسبية» داخل شاشة التحاليل والأسعار (`/catalog` و`/admin/catalog`)
- `apps/web/src/components/catalog/CatalogManagerView.tsx`: إضافة زر **«الفحوصات الحاسبية»** في الشريط العلوي بجانب زر «أدوات تحديث الدليل» مع عدّاد حي للفحوصات المفعّلة بالمعادلات، وتبديل عرض كامل داخل الصفحة مع تحميل كسول (`next/dynamic`, `ssr: false`) وزر عودة واضح لكل التحاليل.
- `apps/web/src/components/catalog/CalculatedTestsPanel.tsx` و`apps/web/src/components/catalog/calculatedTestsHelpers.ts`: مكوّن معزول للقراءة والاستعراض (بصفر تعديلات على DB أو API أو محرك المعادلات) يعرض كافة الفحوصات الحاسبية في الدليل (`168` فحصاً / `161` معادلة سريرية)، تصنيف التشغيل (`تلقائي بالكامل` / `تلقائي أو مباشر` / `بحاسبة مساعدة`)، البحث والفلترة حسب التخصص والنوع، المعادلة الرياضية معزولة بـ `dir="ltr"` مع النسخ السريع، المدخلات المطلوبة، بيانات السعر والوحدة والمعدل الطبيعي، اختصارات لتعديل الشرائح والانتقال لجدول الأسعار، ومحاكي تجريبي فوري بالذاكرة (`computeAllDerivedTests`) بدون أي حفظ في قاعدة البيانات.
- `tests/unit/calculatedTestsCatalogPanel.test.ts`: اختبار وحدة شامل للتحقق من استخراج وتصنيف الـ `168` فحصاً، الفلترة، المحاكي التجريبي (`eGFR` للبالغين والأطفال، `INR` بتفاوت `ISI`)، وربط الشريط العلوي والتحميل الكسول.

### تفعيل الحساب التلقائي لمعامل `HCT` في فورمة صورة الدم (`CBC`)
- `packages/domain/src/clinicalIntelligence.ts`: إضافة الدالة النقية `calculateHctFromRbcMcv(rbc, mcv)` لحساب الهيماتوكريت وفق معادلة أجهزة التحليل الآلية الدقيقة `HCT (%) = (RBC × MCV) / 10`.
- `apps/web/src/components/workstations/CbcModal.tsx`: إضافة الدالة المصدّرة `applyCbcErythroidChange` وربط حقول `RBC`/`HGB`/`HCT`/`MCV`/`MCH`/`MCHC` لحساب `HCT` تلقائياً عند إدخال `RBC` و`MCV` مع تتبّع الحقول المعبّأة تلقائياً (`Auto`) لمنع تعليق الكتابة الجزئية وحماية القيم اليدوية وقيم الأجهزة من الكتابة الفوقية، ودعم زر `Auto HCT/MCV` في الاتجاهين.
- `tests/unit/cbcAutoHct.test.ts`: إضافة اختبار وحدة شامل (8 سيناريوهات: المعادلة النقية، الكتابة التدريجية، حساب `MCH/MCHC` المتتابع، حماية التعديل اليدوي ونتائج الأجهزة، التصفير عند مسح المدخلات، الاتجاه الكلاسيكي، والأرقام العربية).

### إضافة واجهة الأرشفة السنوية الذكية وعرض الزيارات المؤرشفة في ملف المريض
- `apps/web/src/components/settings/AnnualArchivePanel.tsx` و`SystemSettingsView.tsx`: إضافة بطاقة **«الأرشفة السنوية الذكية»** محمّلة كسولاً (`dynamicImport`) داخل صفحة النظام (`/system` ← تبويب النسخ الاحتياطي والتحديثات) بحماية `OWNER-only` وتأكيد مزدوج عبر `ConfirmModal`، تعرض السنوات القديمة المؤهلة وعدد عيناتها المسدّدة وغير المسدّدة، اختيار مدة الاحتفاظ النشط (`2–5` سنوات)، تشغيل الأرشفة لسنة واحدة أو لكل السنوات المؤهلة (`POST /api/archive/run`)، قائمة ملفات `archive_YYYY.db` مع الحجم وشارة `SHA-256 ✓` ومسار مجلد الأرشيف.
- `apps/web/src/components/patients/PatientArchivedVisitsSection.tsx` و`apps/web/src/app/patients/page.tsx`: إضافة قسم **«الزيارات المؤرشفة في الأرشيف السنوي»** محمّلاً كسولاً داخل نافذة «ملف المريض» في `/patients` (`GET /api/patients/[id]/archived-samples`) مع زر «عرض النتائج» القابل للتوسيع وزر «طباعة تقرير هذه العينة» المرتبط مباشرة بـ `PrintPreviewModal` عبر `?archiveYear=YYYY`.
- `tests/unit/batch5b_smartArchivingAndScale.test.ts`: إضافة اختبار تحقق (`9/9 PASS`) لعقود ربط واجهتَي `AnnualArchivePanel` و`PatientArchivedVisitsSection` وتوليد رابط الطباعة المؤرشفة `buildArchivedVisitPrintUrl`.

### تسريع الإقلاع البارد عبر استثناءات Windows Defender التلقائية في المثبّتات
- **السبب الجذري المُثبت ميدانياً:** فحص Windows Defender الفوري لآلاف ملفات `resources/engine/standalone/node_modules` عند كل إقلاع بارد رفع زمن `Ready` لخادم `Next.js` إلى `22.7s` (وحتى `91.6s`) مع فشل فحوصات الـ Watchdog وإعادة تشغيل الخادم؛ بعد الاستثناء نزل إلى `0.6s` بلا أي فشل.
- `apps/desktop/installer.nsh`: إضافة `Add-MpPreference -ExclusionPath` لـ `$INSTDIR` و`%APPDATA%\@lab-manager` و`-ExclusionProcess` للملف التنفيذي في `customInstall`، وإزالتها (`Remove-MpPreference`) لمجلد التثبيت والملف التنفيذي في `customUnInstall` مع الإبقاء على بيانات المختبر.
- `apps/desktop/installer-legacy.nsh` (قناتا `win7x64`/`legacy`): نفس الاستثناءات بحارس `Get-Command Add-MpPreference` للتخطي الصامت على Windows 7.
- `apps/desktop/installer-lan-client.nsh`: استثناءات `LabryoClient.exe` و`%APPDATA%\Labryo LIMS Client`.
- كل الأوامر غير حاجبة (`-ErrorAction SilentlyContinue` + `try/catch`) فلا يفشل التثبيت عند إدارة Defender بسياسة مؤسسة أو وجود مضاد فيروسات آخر.
- `tests/unit/desktopResilienceAndUpdater.test.ts`: تحقق إلزامي من وجود الاستثناءات وتنظيفها في المثبّتات الثلاثة.

### Native Win32 x86 Smart Installer v2.0 (Zero `.NET`, Zero `VC++ Redistributable`, Zero `UCRT`)
- إعادة بناء المثبّت الذكي `Labryo-LIMS-Smart-Installer.exe` (`tools/smart-installer/LabryoSmartInstaller.cpp`, `win32_minimal.h`, `build-smart-installer.js`, `app.manifest`, `README.md`) كملف تنفيذي أصلي `Native Win32 x86` (`130 KB`, `/NODEFAULTLIB`, `Subsystem 6.0`) بدون أي اعتماد على `.NET Framework` (إلغاء رسالة `.NET Framework Initialization Error: v4.0.30319` على أجهزة `Windows 7` ورسالة `.NET 3.5` على `Windows 10/11` نهائياً) وبدون أي اعتماد على `VCRUNTIME140.dll` أو `UCRTBASE.dll` أو `api-ms-win-crt-*`، مع استيراد `8` مكتبات نظام أساسية لـ `Windows 7+` فقط (`kernel32`, `advapi32`, `shell32`, `version`, `winhttp`, `comctl32`, `user32`, `gdi32`)، وتوليد موارد `.res` (الأيقونة والمانيفست وبيانات الإصدار `2.0.0.0`) والمكتبات المستوردة برمجياً دون حاجة لـ `Windows SDK`.
- الحفاظ الكامل على كافة الميزات الأمنية والواجهات: واجهة `Win32` عربية أصلية (`WS_EX_LAYOUTRTL` + دعم `High-DPI`)، التوجيه ثلاثي القنوات (`modern`/`win7x64`/`legacy`)، كشف `USB` أوفلاين، `WinHTTP` مع تفاوض `TLS 1.3/1.2/1.1` ورسالة توجيه عربية واضحة لأجهزة `Windows 7` غير المحدّثة (`KB3140245`)، فرض `rollout`/`blockedVersions`، تقسية `NTFS ACL`، قفل `TOCTOU` (`FILE_SHARE_READ`)، النسخ الاحتياطي الذري `pre_update_*` وحارس `lab.db.lock`، وكافة أوضاع `CLI` الخمسة.
- إضافة بوابة فحص `PE Zero-Dependency Audit` تلقائية في `build-smart-installer.js` و`tests/unit/phase3SmartInstaller.test.ts` لمنع أي تراجع مستقبلي نحو `.NET` أو `CRT/VC++`.


## [2.5.7] - 2026-12-11

- **الإصدار المستقر v2.5.7: تسريع الإقلاع البارد، إلغاء الشاشة السوداء عند الفتح، منع التحميل المزدوج للتحديثات، فصل رفع العميل الفرعي، وتثبيت الشريط السفلي على سطر واحد**

### 1. تسريع الإقلاع البارد وإلغاء الشاشة السوداء عند فتح الواجهة (`apps/desktop/main.js`, `preload.js`, `windowsAutostartService.js`, `Providers.tsx`, `ThemeContext.tsx`)
- **إلغاء الشاشة السوداء عند فتح الواجهة:** استبدال خلفية `mainWindow` الداكنة `#090d16` بلون متطابق مع الثيم (`#f8fafc` افتراضياً للثيم الفاتح و`#0b1120` عند اختيار الثيم الداكن عبر `ui-theme.json` وIPC `window:theme-changed`)، واستبدال الإظهار المبكر (`dom-ready + 20ms` ومهلة `2000ms` القسرية) بمنسّق `createCoordinatedWindowRevealer` ينتظر إشارة الرسم الفعلي `window:ui-ready` من `<DesktopUiReadyBeacon />` (بعد `2x requestAnimationFrame`) مع `ready-to-show` وتكبير النافذة قبل إغلاق شاشة `Splash` بفارق `60ms`.
- **تسريع الإقلاع البارد:** تفعيل `NODE_COMPILE_CACHE` على `Electron 45` (`Node 24 >= 22`) عبر `supportsNodeCompileCache()` مع بقاء حماية الإلغاء التلقائي عند الفشل وعزل `Node < 22`؛ تحويل فحص `Task Scheduler` (`schtasks.exe`) في `applyPersistedAutoLaunchOnBoot()` إلى استدعاء غير متزامن مؤجل (`isWindowsStartupTaskInstalledAsync` / `installWindowsStartupTaskAsync`)؛ إظهار `Splash` فوراً قبل التري/الكاش؛ تأجيل تنظيف ملفات temp وتقسية `icacls` عن مسار الإقلاع الحرج (`2.5s`/`4s`)؛ وإنشاء `mainWindow` المخفية بالتوازي أثناء إقلاع خادم `Next.js`.

### 2. منع التحميل المزدوج للتحديثات وفصل رفع ملفات الأجهزة الفرعية (`updateService.js`, `publish_desktop_release.js`, `thinClientLocator.ts`)
- **منع التحميل المزدوج للتحديثات (`0→100%` ثم إعادة تنزيل `131 MB`):** تفعيل `autoUpdater.disableDifferentialDownload = true` و`autoUpdater.disableWebInstaller = true` في `updateService.js` لتجاوز مسار `.blockmap` الهش مع ضغط `NSIS LZMA` الصلب وإجراء تنزيل واحد مباشر وموثّق بـ `SHA-512`.
- **فصل رفع ملفات الأجهزة الفرعية (`Thin Client ~176 MB`) عن تحديثات الويب:** جعل بناء ورفع مثبّتَي العميل الفرعي في `publish_desktop_release.js` اختيارياً عبر `--with-thin-client` مع الحفاظ التلقائي على `thinClient` في `latest.json` وتنبيه تلقائي عند تغيّر `apps/desktop/` عبر `detectDesktopShellChangedSinceTag`؛ وتحديث `THIN_CLIENT_FALLBACK_STABLE_VERSION = '2.5.6'` مع سقف أمان ضد روابط `404` في `thinClientLocator.ts` و`/connect` و`NetworkSettingsPanel.tsx`.

### 3. تثبيت الشريط السفلي في شاشة تسجيل المرضى على سطر واحد (`UnifiedActionBar.tsx`, `globals.css`)
- إزالة العبارة غير الضرورية «تم حفظ بيانات المريض تلقائياً» وحالة `autoSavedPatientId` وعبارة «جاهز» من الشريط السفلي، مع الإبقاء على عمل الحفظ التلقائي بالخلفية وإظهار شارة مضغوطة (`#رقم_العينة`) فقط عند تعديل عينة محفوظة أو أيقونة تحميل صغيرة أثناء الحفظ الفعلي.
- تثبيت ارتفاع الشريط السفلي `.unified-action-bar` على سطر واحد صارم (`height: 50px`, `flex-wrap: nowrap`) مع ضغط المسافات وحقول «المستلم» و«بعد الخصم» والأزرار وتكييف شارات الاختصارات (`action-kbd-hint`) على الشاشات `<= 1360px` وإضافة تمرير أفقي صامت للحالات القصوى حتى لا ينكسر الشريط إلى سطرين أبداً.
- **الاختبارات والتحقق:** توسيع اختبارات `desktopResilienceAndUpdater` و`phase2DesktopPackagingAndPdf` و`lanThinClient` و`mainWorkspaceRedesign`؛ اجتياز `verify_build_version.js --strict` (`2.5.7 > 2.5.6`)، `typecheck` (`0`)، `lint:boundaries` (`438/0`)، `test:domain` (`4/4`)، `test:security` (`12/12`)، الحزم المستهدفة (`6/6 PASS`)، وبناء `Next.js 15.5.29` الإنتاجي (`0` أخطاء).

## [2.5.6] - 2026-12-10

- **الإصدار المستقر v2.5.6: الملصق التعريفي الإضافي المخصص للباركود، نظام التنبيهات الفورية للحاسبات المتصلة (`LAN`), الدردشة الداخلية السريعة بين الحاسبات، وميزة مراجعة المشرف المرنة مع المشاركة المباشرة عبر واتساب**

### 1. Extra Custom Patient / File Thermal Barcode Label (`features/barcode-labels`, `/api/samples/[id]/barcode`)
- إضافة خيار **«الملصق التعريفي الإضافي المخصص»** داخل إعدادات طابعة الباركود (`BarcodeSettingsPanel.tsx`) مع حفظه تلقائياً في `Settings.extendedJson` (محمي عبر `ConfigLock v2` ومعطّل افتراضياً `false` لضمان عدم تغيّر سلوك الطباعة لدى المختبرات الحالية عند الترقية).
- دعم قوالب جاهزة (`بطاقة تعريف المريض`، `ملصق الظرف / سجل العمل`، `مخصص`) وتخصيص كامل للعنوان والنص الإضافي الحر وعدد النسخ (`1–3`) والطباعة التلقائية مع الأنابيب أو اليدوية المنفردة عبر زر `ملصق المريض الإضافي` (`?extraOnly=1`) داخل `BarcodePrintModal.tsx`، مع معاينة حرارية حية ثنائية (`ملصق الأنبوب` | `الملصق الإضافي`) وتطابق كامل مع معايرة الرول الحراري (`offsetX/Y`, `scale`, `@page`).

### 2. Real-Time LAN Workstation Notifications (`features/lan-notifications`, `AppShell`, Zero-PHI SSE)
- إضافة شريحة FSD مستقلة للتنبيهات اللحظية بين الحاسبات المتصلة بالشبكة المحلية عبر قناة `SSE` القائمة مع الحفاظ الصارم على سياسة `Zero-PHI` في حمولة البث وإثراء اسم المريض عبر طلب مصادق.
- تغطية 6 فئات أحداث: تسجيل مريض جديد (مع تمييز `STAT` الطارئ)، اكتمال سحب العينات، اكتمال النتيجة وجاهزيتها للاستقبال، القيم الحرجة (`Panic`)، وصول نتائج الأجهزة (`ASTM/HL7`)، وإشارات مراجعة المشرف.
- دعم كتم التنبيه الذاتي لنفس الحاسبة (`x-workstation-id`)، سجل آخر `30` تنبيهاً مع الفتح المباشر للعينة بنقرة واحدة، نغمة هادئة محلية (`Web Audio API`)، إشعارات ويندوز الأصلية عند تصغير النافذة، وتخصيص الفئات والصوت لكل حاسبة بشكل مستقل.

### 3. Offline LAN Internal Workstation Chat & Quick Intercom (`features/lan-chat`, `/api/network/chat`)
- إضافة نظام دردشة وتواصل داخلي يعمل `100% Offline` على شبكة المختبر المحلية عبر مسار `/api/network/chat` المحمي بـ `RBAC` وأقفال الأجهزة المقترنة، مع تخزين مقلّم تلقائياً (`SystemKV` لآخر `7` أيام / `300` رسالة، معزول عن حزم التشخيص `Zero-PHI`).
- دعم الغرفة العامة (`الكل`) والمحادثة الخاصة مع حاسبة محددة بمؤشر اتصال حي، وتسمية الحاسبة محلياً، ورسائل سريعة جاهزة بنقرة واحدة (`المريض ينتظر`، `إعادة سحب`، `متبقٍّ مالي`، `تواصل للاستقبال`)، وإرفاق رقم العينة `#` لفتحها فوراً لدى الطرف الآخر.

### 4. Flexible Advisory Supervisor Review & Direct WhatsApp Share (`features/supervisor-review`, `/api/samples/[id]/review`, `/api/samples/reviews`)
- إضافة حقل `phone` (`رقم واتساب المشرف`) إلى قائمة المشرفين في `supervisors.ts` و`Step2LabIdentityLogo.tsx` مع الحفاظ التلقائي عليه عند تحديث الاسم.
- إضافة نافذة **«المشرف»** في `UnifiedActionBar.tsx` وقائمة **«مراجعات المشرف»** في الغلاف الرئيسي `AppShell.tsx` بتصميم استشاري مرن **بدون أي قيود تمنع الطباعة أو تسليم وإرسال النتيجة للمريض**.
- اعتماد **المشاركة المباشرة (`Direct Share`)** لواتساب المشرف (`bypassWhatsAppWeb: true` + `markDelivered: false` في `shareReportToWhatsApp.ts`) لإرسال صور التقرير وكليشة استشارة طبية مخصصة للمشرف دون لمس محرك `Baileys` (`whatsappWebEngine.ts`) ودون تسجيل العينة كمسلّمة للمريض.
- **الاختبارات والتحقق:** إضافة حزمة `tests/unit/v256LanCollabAndExtraBarcode.test.ts` (`5/5 PASS`)، واجتياز `typecheck` (`0`)، `lint:boundaries` (`438` ملفاً / `0` انتهاكات)، `test:domain` (`4/4`)، `test:unit` (`70/70`)، `test:security` (`12/12`)، `test:acceptance` (`1/1`)، `test:upgrade` (`5/5` بصفر انحراف)، وبناء `Next.js 15.5.29` الإنتاجي (`40/40` + `Middleware 37.4 kB`).

## [2.5.5] - 2026-12-08

- **الإصدار المستقر v2.5.5: إصلاح جذري لربط الأجهزة الفرعية (`/connect`)، وإعادة إرسال صور واتساب اليدوية، وصلاحيات NTFS للأسماء العربية، والإغلاق الكامل عند زر `X`، وتنزيل العميل النحيف، وتدقيق 83 فحصاً مع تسريع الأداء الشامل**

### Fix LAN Thin Client & Browser Redirect Leak (`localhost:<internalPort>`) and False Connected State on `/connect`

- **إصلاح جذري لتعطل ربط الأجهزة الفرعية (`Labryo Thin Client` ومتصفحات الشبكة المحلية) وظهور «اتصال كاذب» على `/connect` (`apps/web/src/middleware.ts`, `apps/desktop/services/trustedSocketProxy.js`, `apps/web/src/app/connect/page.tsx`):**
  - تشخيص السبب الجذري: عند فتح جهاز فرعي لعنوان السيرفر المركزي (`http://<LAN_IP>:8080/`) قبل الاقتران، كان `TrustedSocketProxy` يمرّر الطلب إلى `Next.js standalone` على منفذ `loopback` داخلي عشوائي (`127.0.0.1:<INTERNAL_PORT>`) مع حذف `x-forwarded-host` للأمان، فكان `NextResponse.redirect(new URL('/connect', request.url))` في `middleware.ts` يُعيد توجيهاً خاطئاً إلى `http://localhost:<INTERNAL_PORT>/connect` بدلاً من عنوان الشبكة الفعلي. هذا كان يدفع `Labryo Thin Client` لفتح الرابط في المتصفح الخارجي، حيث كانت صفحة `/connect` تعتبر `localhost` مقترناً تلقائياً (`isLocalHostBrowser()`) وتعرض «متصل ومقترن بالسيرفر» كذباً دون إرسال أي طلب اقتران، بينما يفشل زر «الانتقال لشاشة المختبر» في حلقة صامتة لتجاوز `TrustedSocketProxy` وغياب توقيع `HMAC`.
  - إضافة `buildPublicRedirectUrl()` في `apps/web/src/middleware.ts` لبناء عنوان إعادة التوجيه إلى `/connect` من ترويسة `Host` الفعليّة للعميل (بعد فحصها بنمط صارم `SAFE_HOST_HEADER_PATTERN` يمنع حقن الـ `Host` وإعادة التوجيه المفتوحة).
  - إضافة طبقة حماية ثانية (`rewriteInternalRedirectLocation`) في `apps/desktop/services/trustedSocketProxy.js` تعيد كتابة أي ترويسة `Location` لردود `3xx` تسرّب `http://(localhost|127.0.0.1):<targetPort>/...` إلى `Host` العميل أو مسار نسبي مع إبقاء التحويلات الخارجية الشرعية (مثل GitHub `302`) دون مساس.
  - تحديث `apps/web/src/app/connect/page.tsx` للتحقق الفعلي من حالة الـ `loopback` والتوكن (`localStorage` أو كوكي `HttpOnly`) عبر `POST /api/network/pair` (`action: 'verify'`) قبل عرض حالة `APPROVED`، لمنع أي «اتصال كاذب» نهائياً.
- **الاختبارات والتحقق:** توسيع `tests/unit/lanConnectAndPwa.test.ts` (شاملاً اختبار `TrustedSocketProxy` حي) و`tests/security/batch2_perimeterHardening.test.ts`؛ واجتياز `typecheck` (`0`)، `lint:boundaries` (`419/0`)، `test:domain` (`4/4`)، `test:security` (`12/12`)، `lanThinClient` (`10/10`)، `desktopResilienceAndUpdater` (`6/6`)، `step4_stateAndLanHandshake` (`8/8`)، بناء `Next.js 15.5.29` الإنتاجي (`40/40` + Edge Middleware `37.4 kB`)، والتحقق الحي على `standalone` + `TrustedSocketProxy` (`307 -> http://<LAN_IP>:<PORT>/connect` ثم اقتران كامل و`200 OK` على `/` و`SSE`).

### Fix WhatsApp Manual Image Resends Silently Swallowed by Outbox `SENT` Deduplication

- **إصلاح جذري لتوقف إرسال صور التقارير يدوياً عبر واتساب ويب بينما يستمر إرسال ملفات `PDF` (`apps/web/src/lib/outboxWorker.ts`, `apps/web/src/app/api/whatsapp/send-result/route.ts`):**
  - تشخيص السبب الجذري: كانت صور التقارير المولّدة متطابقة بايت ببايت لنفس العينة، فكان `computeOutboxIdempotencyKey` يُنتج نفس بصمة `SHA-256` بشكل دائم ويطابق مهمة `SENT` سابقة في `OutboxJob`، فيتخطّى `enqueueAndTryDispatchOutbox` الإرسال الفعلي (`deduplicated: true`) مع إرجاع `delivered: true` ورسالة نجاح وهمية وتسجيل `REPORT_DELIVERED`، بينما كانت ملفات `PDF` تتجاوز القفل بالصدفة لتغيّر طابع `/CreationDate` الزمني كل ثانية.
  - إضافة خيار `allowResend?: boolean` إلى `enqueueOutboxJob` و`enqueueAndTryDispatchOutbox`: عند `allowResend: true` (الإرسال اليدوي عبر `forceSend: true` بدون `idempotencyKey` صريح)، يُنشئ مهمة `OutboxJob` جديدة بمفتاح `:resend:` ويُرسل الصور فعلياً لواتساب مع الإبقاء على منع تكرار الضغطات المتزامنة (`PENDING`/`PROCESSING`) وحفظ سجل `SENT` التاريخي، مع بقاء منع التكرار الكامل للإرسال التلقائي (`autoSend` بدون `forceSend`) والمفاتيح الصريحة.
  - منع تسجيل `REPORT_DELIVERED` وهمي عند التخطي التلقائي (`outcome.deduplicated`) وإظهار رسالة واضحة، وإضافة مؤشر `fellBackToPdf` للإفصاح الصريح إذا تراجع النظام طارئاً إلى `PDF` عند تعذّر توليد الصور.
  - **الاختبارات والتحقق:** توسيع `tests/unit/phase3WhatsappOutbox.test.ts` (`10/10`)، اجتياز `whatsappEsmAndDirectShare` (`12/12`)، `typecheck` (`0`)، `lint:boundaries` (`419/0`)، `test:domain` (`4/4`)، `test:security` (`12/12`)، وبناء `Next.js 15.5.29` الإنتاجي (`40/40` + Edge Middleware `37.4 kB`).

### Fix Windows NTFS ACL Self-Lockout (`EPERM`) for Arabic/Unicode Windows Usernames & Stale Auto-Backup Alert

- **إصلاح جذري لخطأ `EPERM: operation not permitted, mkdir '...\data\backups'` على حسابات ويندوز ذات الأسماء العربية واليونيكود (`apps/desktop/services/windowsAclHelper.js`):**
  - تشخيص السبب الجذري: كان التعبير النمطي `SAFE_USERNAME_RE` يقبل الأحرف اللاتينية فقط (`A-Za-z0-9`) ويرفض الأسماء العربية (مثل `البرق`) فيعيد `null`، ومع ذلك يستمر `buildIcaclsArgs()` بتنفيذ `/inheritance:r` بدون منح المستخدم الحالي الصلاحية، ما كان يقفل المستخدم خارج مجلده (`data`, `secrets`, `backups`) عند تشغيل البرنامج بدون رفع صلاحيات `UAC`.
  - اعتماد معرّف الأمان الفريد للمستخدم الحالي (`resolveCurrentUserSid` عبر `whoami /user /fo csv /nh` بصيغة `*S-1-5-21-...` مخبّأ بالذاكرة) كخيار أول محايد للغة والترميز (ويصلح تلقائياً المجلدات المقفلة على الأجهزة المتأثرة فور التحديث)، مع دعم أسماء ويندوز العربية واليونيكود في التحقق الاحتياطي (`isValidWindowsUsername`) والإبقاء الصارم على منع محارف الحقن والأعلام.
  - إضافة حارس أمان صارم (`Fail-Safe`) يمنع توليد أو تنفيذ `icacls /inheritance:r` نهائياً (`unresolved_current_principal`) إذا تعذّر تحديد هوية المستخدم الحالي.
- **تصحيح سطري `icacls` في مثبّت سطح المكتب (`apps/desktop/installer.nsh`):**
  - استبدال `%USERNAME%` غير المُوسَّع داخل `nsExec::Exec` بحل `SID` المستخدم الحالي (ومالك المجلد عند الاختلاف) عبر `WindowsIdentity::GetCurrent().User.Value` على المجلدات الحساسة الموجودة مع حارس التحقق من صيغة الـ `SID`.
- **إخفاء تنبيه فشل النسخ التلقائي القديم فور نجاح نسخة احتياطية أحدث (`apps/web/src/lib/backupScheduler.ts`):**
  - إضافة `isFailureSupersededByNewerBackup` في `getAutoBackupHealthSummary` و`runAutoBackupIfDue` لإزالة تنبيه الفشل السابق (`FAILED`) تلقائياً عند وجود نسخة `.labbak` سليمة أحدث من وقت المحاولة الفاشلة.
- **الاختبارات والتحقق:** توسيع `tests/security/batch8_hardeningAndSsrf.test.ts` (شاملاً اسم مستخدم عربي `البرق`، `SID` عبر `whoami`، حارس منع `/inheritance:r`، واختبار `Windows NTFS` حي على مسار عربي) و`tests/security/batch4_resilienceAndRecovery.test.ts`؛ واجتياز `typecheck` (`0`)، `lint:boundaries` (`419/0`)، `test:security` (`12/12`)، `test:domain` (`4/4`)، اختبارات سطح المكتب والمثبّت الخمسة (`desktopResilienceAndUpdater`, `batch6_reliabilityAndChromium`, `lanThinClient`, `phase2DesktopPackagingAndPdf`, `golden/updater`)، وبناء `Next.js 15.5.29` الإنتاجي (`40/40` + Edge Middleware `37.2 kB`).

### Desktop Close Button (`X`) Performs Full Clean Shutdown

- **تحويل زر الإغلاق `X` في تطبيق سطح المكتب إلى إغلاق كامل ونظيف (`apps/desktop/main.js`, `tests/unit/batch6_reliabilityAndChromium.test.ts`):**
  - تعديل `mainWindow.on('close')` و`app.on('window-all-closed')` و`triggerGracefulQuit()` لإيقاف الخادم والخدمات (مع `WAL checkpoint` وحفظ `ConfigLock`) وإزالة أيقونة شريط النظام (`tray.destroy()`) والخروج الكامل من التطبيق فور الضغط على زر الإغلاق `X` بدلاً من التصغير إلى الخلفية (`System Tray`).
  - تحديث `tests/unit/batch6_reliabilityAndChromium.test.ts` (`10/10`) واجتياز `desktopResilienceAndUpdater` (`6/6`) و`typecheck` (`0`) و`lint:boundaries` (`419/0`).

### Fix Thin Client Download `404` & Electron Main Window External-Navigation Trap

- **إصلاح جذري لخطأ `404` على GitHub عند تحميل تطبيق الأجهزة الفرعية (`apps/web/src/app/api/network/shortcut/{thinClientLocator,route}.ts`):**
  - تشخيص السبب الجذري: كان مولّد الروابط يبني رابط التحميل أعمىً على `APP_RUNTIME_VERSION` (`2.5.5-beta.1`)، بينما سياسة النشر لا ترفع ملفات `Thin Client` على إصدارات `beta` (Prerelease)، ما يؤدي لرجوع GitHub بصفحة `404 Not Found`.
  - إضافة تراجع مستقر مضمون `THIN_CLIENT_FALLBACK_STABLE_VERSION = '2.5.4'` للنسخ التجريبية (`isPrereleaseSemver`)، مع محلّل حي مخبّأ بالذاكرة (`resolvePublishedOnlineThinClientInfo` و`selectBestPublishedThinClientFromReleases` بمهلة `3.5s` وكاش `15m`/`2m` وفحص صارم للأصل `https://github.com/hasden1999/lab-releases/releases/download/`) لاختيار أحدث إصدار منشور فعلياً يحتوي على أصول `Labryo.LIMS.Client.Setup.*.exe` و`Win7-x64` مع أحجامها الحقيقية، وربطه في `/api/network/shortcut?format=thin_client_status` و`format=thin_client`.
- **فتح روابط التنزيل الخارجية في متصفح النظام بدلاً من داخل نافذة التطبيق (`apps/web/src/components/network/NetworkSettingsPanel.tsx`, `apps/web/src/app/connect/page.tsx`):**
  - استدعاء `window.electronDesktop.openExternal(href)` تلقائياً داخل `Electron` وإضافة `target="_blank"` و`rel="noopener noreferrer"` في المتصفح العادي، مع تراجع فوري للنسخة المستقرة `fallbackThinClientVersion` قبل اكتمال استجابة الـ API.
- **تحصين نافذة `Electron` الرئيسية ضد خطف الروابط الخارجية وتعليقها في شريط النظام (`apps/desktop/main.js`):**
  - إضافة دالة حدود التنقل `isAllowedMainWindowUrl` (تقصر `mainWindow` على أصل السيرفر المحلي أو خادم الـ `LAN` المقترن وصفحة إعداد العميل المدمجة فقط)، وربطها في `will-navigate` و`will-redirect` (لمنع تحويلات `302` الخارجية) و`did-navigate` لتحويل أي رابط خارجي إلى `shell.openExternal` وإبقاء نافذة البرنامج سليمة؛ مع استعادة تلقائية في `showMainWindow()` تعيد تحميل `getTargetBaseUrl()` إذا كانت النافذة المخفية في `System Tray` عالقة على رابط خارجي.
- **الاختبارات والتحقق:** توسيع `tests/unit/lanThinClient.test.ts` (`10/10`) و`tests/unit/desktopResilienceAndUpdater.test.ts` (`6/6`)، التحقق الحي من `HTTP 302` لرابطَي `v2.5.4` على GitHub، واجتياز `typecheck` (`0`)، `lint:boundaries` (`419/0`)، `test:domain` (`4/4`)، `test:unit` (`69/69`)، `test:security` (`12/12`)، `test:acceptance` (`1/1`)، `test:upgrade` (`5/5` بصفر انحراف)، وبناء `Next.js 15.5.29` الإنتاجي (`40/40` + Edge Middleware `37.2 kB`).

### Canonical Catalog Clinical Reference Ranges Audit & Alignment (83 Tests, Zero Impact on Existing Users)

- **تصحيح ومواءمة المديات المرجعية لـ `83` فحصاً في الكتالوج الرسمي لـ Labryo (`packages/data/src/catalog/catalogData.ts`) مع الهيئات الصحية الدولية والعراقية (`WHO 2024/2021/2020`, `ACC/AHA`, `AAP 2022`, `IFCC C-RIDL`, `CLSI EP28-A3c`, `KDIGO 2024`, `ATA`, `Endocrine Society`, `AUA/EAU`, `ISTH`, `ICSH`, `Dacie & Lewis`, و`CPHL Iraq`):**
  - **المجموعة 1 (30 فحصاً — الدقة السريرية، معايير حديثة، وإغلاق فجوات وتداخلات الأعمار):** تحديث `HB` وفق معايير `WHO` (آذار 2024) بـ `6-23m: 10.5` و`2-4y: 11.0` وفصل الحمل (`T1&3: 11.0`, `T2: 10.5`) ومواءمة `ageMin: 15` لشرائح الحمل، وتحديث `SFA` وفق `WHO 6th Ed. 2021` (`>= 1.4 mL`, `>= 16 M/mL`, `>= 42%`, `PR >= 30%`, `>= 54%`)، و`FER` وفق `WHO 2020` (`<5y: 12`, `5-14y: 15`)، وتصنيف `HDL` حسب الجنس والعمر (`ACC/AHA` + `NHLBI`)، وتصحيح شرائح اليرقان الوليدي `TSB` (`AAP 2022`)، وتوحيد `CL` (`98-107 mmol/L`) و`CA125` (`< 35.0 U/mL`) وفق `CLSI EP28-A3c`، وإضافة التفريق الجنسي لـ `GPT`/`GOT`/`URIC` والفصل قبل/بعد انقطاع الطمث لـ `PRL` مع مواءمة `ageMin/ageMax` لشريحة الحمل، وإضافة شريحة `>= 70` لـ `PSA-TOT` (`AUA/EAU`)، وإغلاق كافة فجوات وتداخلات الأعمار عبر السنوات الكبيسة والعادية لـ `HCT`، `RBC`، `WBC`، `TSH`، `FT4`، `PTH`، `CORT-AM`، `UREA`، `BUN`، `FT3`، `IGF-1`، `CALC`، `MG`، `AFP`، `E2`، `GGT`، `TESTO`، و`DHEA-S`.
  - **المجموعة 2 (27 فحصاً — إزالة نصوص `"Not detected"` / `"Negative"` الخاطئة عن الفحوصات الكمية واللوحات):** استبدال النصوص الوصفية المضلّلة بالمديات الكمية المعتمدة لـ `21` فحصاً كمياً (`INR`، `PS-F`، `SEM-DFI`، `IGA`، `IGG`، `IGM`، `IGD`، `IGG4`، `CALPROT`، `IGG-IDX`، `SWEAT-CL`، `TRYPT`، `BIOTESTO`، `VIP`، `ECP`، `NEOP`، `IL2R`، `TNFA`، `PAI1`، `SCC`، `TPA`) وتحسين النصوص الوصفية لـ `6` لوحات مركّبة (`URINE-RE`، `STOOL-RE`، `CHECKUP-K`، `CHECKUP-L`، `CHECKUP-HEPAT`، `CHECKUP-ONCO-G`).
  - **المجموعة 3 (26 فحصاً روتينياً أساسياً كانت بلا مدى مرجعي):** استكمال المديات المرجعية والوحدات لـ `MCV`، `MCH`، `MCHC`، `RDW`، `RETIC`، `APTT`، `UA`، `UACR` (`KDIGO 2024`)، `CYSC`، `HCO3`، `PH`، `TBIL`، `GLOB`، `AMM`، `NH3`، `CA-CORR`، `TSAT`، `UIBC`، `FOL`، `BNP`، `PCT`، `TG-AB`، `DHEA`، `DHEAS`، وتصحيح وحدة `APOA1` و`APOB` من `g/dL` إلى `mg/dL` للتوافق مع محرك الحسابات السريرية.
- **ضمان عدم تأثر نورملات المستخدمين الحاليين بنسبة `0%`:** الحفاظ التام على عدد الفحوصات (`1,484`) والمعرّفات والأكواد و`CATALOG_SYNC_VERSION` وبقاء مزامنة SQLite إلحاقية صارمة (`Append-Only`) بحيث تسري التصحيحات تلقائياً على التثبيتات الجديدة فقط، وتُحفظ 100% من نورملات المستخدمين الحاليين دون أي كتابة فوقية عند الترقية.
- **الاختبارات والتحقق:** إضافة اختبار الوحدة [`tests/unit/catalogClinicalReferenceRanges.test.ts`](tests/unit/catalogClinicalReferenceRanges.test.ts) (`5/5`: فحص العتبات السريرية المعتمدة، نظافة الفحوصات الكمية، محاكاة شاملة لاستمرارية الأعمار من اليوم `0` حتى `95` سنة عبر السنوات الكبيسة والعادية بصفر فجوات/تداخلات، وإثبات عدم تعديل نورملات المستخدمين الحاليين)، واجتياز `typecheck` (`0`)، `lint:boundaries` (`419/0`)، `test:domain` (`4/4`)، `test:unit` (`69/69`)، `test:security` (`12/12`)، `test:acceptance` (`1/1`)، `test:upgrade` (`5/5` بصفر انحراف)، وبناء `Next.js 15.5.29` الإنتاجي (`40/40` + Edge Middleware `37.2 kB`).

### WhatsApp End-to-End Reliability Overhaul: E2EE Decryption (`ADV [6,1]`), Auto-Send on Save/Print & Live-Verified Desktop Auto-Paste (`v9.0`)

- **إصلاح جذري لمشكلة تعليق الرسائل عند المريض على «في انتظار هذه الرسالة، قد يستغرق ذلك بعض الوقت» (`apps/web/src/lib/whatsappWebEngine.ts`):**
  - تشخيص السبب الجذري التشفيري: في حسابات واتساب للأعمال المفعّل فيها التعايش مع سحابة ميتا (`ADVDeviceIdentity`: `accountType = 1 HOSTED` مع `deviceType = 0 E2EE`) كان محرك `Baileys 6.7.24` (`Utils/validate-connection.js:131`) يوقّع `account.deviceSignature` بالبادئة `[6, 6]` بدلاً من `[6, 1]` (التي أُصلحت في `Baileys 7.1.1`)، مما كان يجعل هاتف المريض يرفض فك تشفير `<device-identity>` ويبقى عالقاً على «في انتظار هذه الرسالة».
  - إضافة دالة الإصلاح التشفيري الصارم `repairAdvDeviceSignatureIfNeeded` (التحقق عبر `libsignal.curve.verifySignature` وإعادة التوقيع بـ `[6, 1]` وتطبيع حقول `Buffer`) وربطها في 3 مواضع: (1) عند تحميل `creds.json` الحالي مع تطهير ملفات `session-*.json` المسمّمة تلقائياً (دون المساس بـ `creds.json`/`pre-key-*`/`app-state-sync-*`)، (2) اعتراض `CB:iq,,pair-success` لإرسال `<device-identity>` موقّع بـ `[6, 1]` ونسخ `deviceNode.attrs.lid` إلى `creds.me.lid` أثناء الاقتران بالباركود، (3) داخل حدث `creds.update` قبل الحفظ.
  - إضافة `sanitizeUSyncDeviceQueryResult` وتغليف `sock.executeUSyncQuery` لحذف الأجهزة المستضافة (`id = 99` / `isHosted = true`) حتى عند استعلامات إعادة المحاولة (`useUserDevicesCache = false`)، وتفعيل المسار السريع `preferLidForAccount` لتجنب إعادة رفع الصور والفشل المتكرر عبر `PN` بعد إثبات فرض `@lid` للحساب.
  - إثبات تشفيري مباشر على نسخة قراءة فقط من `creds.json` الفعلي: قبل الإصلاح `verify([6,1]) = false` و`verify([6,6]) = true`، وبعد الإصلاح `repaired = true` (`replaced_buggy_6_6_with_6_1`) و`wireVerify61 = true`.
- **إصلاح عدم عمل الإرسال التلقائي عبر واتساب ويب عند الحفظ (`F9`) أو الطباعة (`F10`) (`apps/web/src/widgets/unified-workspace/ui/UnifiedActionBar.tsx`, `apps/web/src/app/patients/page.tsx`):**
  - تشخيص السبب الجذري: كان الحفظ التلقائي المؤقت أثناء الكتابة (`900ms`) ينشئ `savedSample` مسبقاً، فعند ضغط المستخدم على **حفظ (`F9`)** أو **طباعة (`F10`)** كان المسار يدخل إلى `syncIntoExistingSample` الخالي تماماً من استدعاء `autoSendReportViaWhatsAppWeb`.
  - إضافة دالة `triggerAutoWhatsAppIfEligible` مع منع التكرار (`autoSentSampleKeyRef` بمفتاح `${sampleId}::${currentResultsFp}`) وتمرير لقطة الحالة قبل التصفير التلقائي عبر جميع مسارات الإكمال الصريحة: `handleSave` (`F9`)، `handleMergeIntoSameDayVisit`، `handlePrint` (`F10`)، و`executeCreateNewSample` (عند `!silent && !skipAutoWhatsApp` فقط، مع تمرير `skipAutoWhatsApp: true` في الإرسال اليدوي `F8` والباركود والوصل لمنع الازدواجية)، وإضافة الإرسال التلقائي أيضاً إلى `syncUnsavedActiveResults` في `/patients` عند الطباعة/التصدير (مع `skipAutoWhatsApp: true` للإرسال اليدوي).
- **إصلاح الإرسال اليدوي عبر واتساب سطح المكتب ليرسل الصور + الكليشة العربية فعلياً وإثباته حياً (`apps/desktop/services/whatsappAutoPaste.ps1`, `apps/desktop/main.js`, `apps/web/src/lib/shareReportToWhatsApp.ts`):**
  - ترقية `whatsappAutoPaste.ps1` إلى الإصدار `v9.0`: إضافة كشف تلقائي لتخطيط الواجهة العربية `RTL` مقابل الإنجليزية `LTR` (`DetectWhatsAppRtlLayout`) لتوجيه النقر لمنتصف حقل «اكتب رسالة» (`winW * 0.27` في `RTL` لتجنب أزرار الإيموجي/المرفق في المنتصف، و`winW * 0.68` في `LTR`)، والتحقق البصري الحقيقي من فتح نافذة معاينة الوسائط (`CaptureChatPaneVisualGrid` + `CountVisualGridChanges >= 18` داخل لوحة الدردشة فقط بعد النقر وقبل اللصق، مع محاولة استعادة واحدة عند الحاجة).
  - تعديل `whatsapp:share-direct` في `apps/desktop/main.js` لإطلاق رابط `whatsapp://send?phone=...` بدون `&text=` عند إرفاق صور، ثم لصق كافة صفحات التقرير عبر الحافظة بالذاكرة الخالصة (`SetImage` + `"PNG"`)، ولصق الكليشة العربية كاملة عبر `PutUnicodeTextOnClipboard` مباشرة داخل حقل «إضافة شرح توضيحي» (`effectiveBottom - 145`)، ثم إرسال مفتاح `Enter` المُتحقَّق منه (`SendVerifiedReturnKey` عبر `SendInput` برمز المسح العتادي `0x1C`) **حصراً** عند تحقق `previewVerified == true` (ومع خيار `-NoAutoSend` للاختبار)، مع تحديث رسالة التأكيد في `shareReportToWhatsApp.ts`.
  - إثبات حي بالصورة على تطبيق `WhatsApp.Root` (`v2.2646.104.0` عربي `RTL`) المثبّت على الجهاز: إرسال صفحتين + كليشة عربية كاملة إلى الدردشة الذاتية (`أنت`) وظهور علامتَي الاستلام `✓✓` لكلتا الصورتين مع الكليشة بلا نص يتيم.
- **الاختبارات والتحقق وإعادة بناء المثبّت المحلي (`2.5.5-beta.1` بدون نشر):**
  - توسيع `tests/unit/whatsappEsmAndDirectShare.test.ts` إلى **`12/12`** (إضافة اختبارات إصلاح `ADV [6,6]->[6,1]` وتنقية `USync` وربط الإرسال التلقائي في `UnifiedActionBar` و`/patients`)، واجتياز `phase3WhatsappOutbox` (`9/9`)، `desktopResilienceAndUpdater` (`6/6`)، `autoResetAndPrintDateOverride`، `test:domain` (`4/4`)، `test:security` (`12/12`)، `verify_build_version --strict`، `typecheck` (`0`)، `lint:boundaries` (`419/0`)، بناء `Next.js 15.5.29` النظيف (`40/40` + `158` مساراً في `app-paths-manifest.json` + Edge Middleware `37.2 kB`)، وإعادة بناء المثبّت المحلي `Setup 2.5.5-beta.1.exe` (`131.65 MB`, `SHA-256: 4be55ca0ffa36d978041efbf09fa4c182ee22703bf1d7ec6f7caf0774b01bbee`) باجتياز بوابة فحص الدخان `Smoke Test Gate 100%` والتحقق الفيزيائي من وجود الإصلاحات الثلاثة و`libsignal` داخل `win-unpacked`.

### WhatsApp Web `bad-request` Protocol Recovery & Desktop Direct-Share Image Attachment Fix (`v8.0`)

- **إصلاح خطأ `400 bad-request` والرسالة المضلّلة «رقم الهاتف غير صالح أو غير مسجل في واتساب» للأرقام الصحيحة (`apps/web/src/lib/whatsappWebEngine.ts`, `apps/web/src/components/whatsapp/WhatsAppOutboxPanel.tsx`):**
  - استبدال ترجمة `bad-request` المضلّلة في `translateOutboxErrorToArabic` برسالة عربية دقيقة توضح رفض خادم واتساب المؤقت دون اتهام الرقم الصحيح، وحصر رسالة «رقم الهاتف غير صالح أو غير مسجل» بحالات عدم التسجيل المؤكدة فعلياً فقط.
  - إضافة كاش أجهزة مُنقّى (`SanitizedUserDevicesCache` و`sanitizeBaileysDeviceList`) وتمريره عبر `userDevicesCache` إلى `makeWASocket` مع تسخين مسبق (`prewarmCleanUserDevices`) لتصفية الأجهزة المستضافة (`device: 99` / `isHosted: true`) التي كان محرك `Baileys 6.7.24` يرمّزها خطأً على `@s.whatsapp.net` مسبّباً رفض `400 bad-request` في `assertSessions`.
  - إضافة مسار التعافي ثلاثي المراحل `dispatchWithProtocolRecovery` في `sendMedia` و`sendTextMessage` مع حفظ `pnJid` و`lidJid` وحالة التسجيل (`VERIFIED`/`UNREGISTERED`/`UNKNOWN`) في `resolveRecipientTargetFromLookup`: (أ) اكتشاف تسمّم وعد `mediaConn` في `Baileys 6.7.24` وإعادة تهيئة الجلسة لمرة واحدة نظيفة، (ب) العزل التلقائي للجهاز الأساسي فقط (`setPrimaryOnlyDevicesInCache`) لتجاوز الأجهزة المرافقة الرافضة لمفاتيح التشفير، (ج) التراجع التلقائي إلى العنونة عبر `@lid` عند توفر `target.lidJid` و`creds.me.lid` متوافق (`canUseBaileys6LidAddressing`)، مع تسجيل تشخيصي منظم خالٍ من `PHI`.
- **إصلاح ظهور الكتابة فقط بدون صور التقرير في الإرسال العادي / المشاركة المباشرة على واتساب سطح المكتب (`apps/desktop/services/whatsappAutoPaste.ps1`, `apps/desktop/main.js`, `apps/web/src/components/whatsapp/WhatsAppOutboxPanel.tsx`, `apps/web/src/lib/shareReportToWhatsApp.ts`):**
  - ترقية `whatsappAutoPaste.ps1` إلى الإصدار `v8.0`: إزالة `SetFileDropList` (`CF_HDROP`) نهائياً واستبداله بكتابة صورة بالذاكرة الخالصة (`PutSingleImageOnClipboard`: `SetImage` مع `LoadDetachedBitmap` + صيغة `"PNG"` صالحة ومُعاد ترميزها تلقائياً عبر `EnsureValidPngBytes` حتى عند ورود صور `JPEG`) لتجاوز عزل مجلد `%TEMP%` داخل تطبيق واتساب الحديث من متجر مايكروسوفت (`5319275A.WhatsAppDesktop` / `WhatsApp.Root` `MSIX AppContainer` `WebView2`)، مع لصق الصفحات المتعددة بالتتابع داخل نافذة معاينة الوسائط.
  - استبدال `keybd_event` برمز مسح صفري (`bScan = 0`) بـ `SendInput` مع رموز المسح العتادية عبر `MapVirtualKey` (`Ctrl = 0x1D`, `V = 0x2F`) ليعمل `Ctrl+V` بثبات مع لوحة المفاتيح العربية (`ar-IQ`) والإنجليزية، وتفعيل وعي `DPI` لكل شاشة (`SetProcessDpiAwarenessContext` مع تراجع `SetProcessDPIAware` لويندوز 7) وضبط مهلة التهيئة التكيّفية (`3800ms` عند الإيقاظ من شريط المهام مقابل `2500ms`).
  - منع `whatsapp:share-direct` في `apps/desktop/main.js` من استدعاء `restoreMainWindowFocus()` بعد نجاح فتح واتساب (حصره بحالة `!opened` فقط) كي لا يسحب برنامج المختبر التركيز من نافذة واتساب، وترقية زر «مشاركة مباشرة» في `WhatsAppOutboxPanel.tsx` لاستخدام `shareReportToWhatsApp(..., { bypassWhatsAppWeb: true })` بالصور عند وجود `sampleId`، وإضافة نسخ الصورة لحافظة المتصفح عبر `ClipboardItem` كخيار بديل في `shareReportToWhatsApp.ts`.
- **الاختبارات والتحقق:** توسيع `tests/unit/whatsappEsmAndDirectShare.test.ts` (`10/10` تشمل محاكاة كاملة لمراحل تعافي `Baileys`، ترجمة الأخطاء، تجميع C# وبنية `INPUT = 40 bytes` و`SCAN_V = 0x2F` وفحص الحافظة الخالصة `HAS_IMG=True, HAS_PNG=True, HAS_DROP=False`)، واجتياز `typecheck` (`0`)، `lint:boundaries` (`419/0`)، `test:domain` (`4/4`)، `test:unit` (`68/68`)، `test:security` (`12/12`)، `test:acceptance` (`1/1`)، `test:upgrade` (`5/5`)، وبناء `Next.js 15.5.29` الإنتاجي (`40/40` + Edge Middleware `37.2 kB`).

### Live QA Clinical Safety & RBAC Alignment Fixes (Pregnancy Reference Range Exclusion & Accountant `/financials` Access)

- **منع مطابقة شرائح الحمل/الثلث الحملي افتراضياً للإناث غير الحوامل (`packages/domain/src/rangeClassification.ts`, `tests/unit/rangeClassification.test.ts`):**
  - إضافة دالة `isPregnancyOnlyRangeLabel` واستبعاد شرائح الحمل الشرطية (`Pregnant`/`Pregnancy`/`Gestational`/`Trimester`/`حامل`/`حوامل`/`للحوامل` دون المساس بشرائح `Non-pregnant`/`غير حامل`) من المطابقة الافتراضية في `matchPatientReferenceRange` و`resolveDynamicReferenceRange` (شاملاً النصوص القديمة `parseMultiBracketLegacyText`) متى توفرت شرائح مرجعية أساسية لغير الحوامل ولم يُطلب تصنيف حمل صراحةً عبر `selectedCategoryLabel`.
  - معالجة التمييز الخاطئ لقيم السكر الصائم `FBS` الطبيعية (`93–99 mg/dL`) كـ `High ↑` وفق عتبة سكر الحمل (`< 92`) وبالمثل لـ `D-Dimer` و`TSH` و`HGB` عبر الشاشة والباكند والطباعة، مع الحفاظ على سقوط آمن للفحوصات الحصرية بالحمل وإضافة اختبار الوحدة رقم `10` في `rangeClassification.test.ts` (`10/10`).
- **مواءمة واجهة الصندوق والحسابات (`/financials`) مع صلاحيات `ACCOUNTANT` و`RECEPTION` (`apps/web/src/app/financials/page.tsx`):**
  - ربط الواجهة بجلسة المصادقة `fetchCurrentAuthSession` وتحييد طلبات `OWNER`-only (`/api/financials/summary`، `/api/financials/ledger`، `/api/financials/test-profitability`) وعناصر الأرباح الصافية وحذف المصروفات عن دوري `ACCOUNTANT` و`RECEPTION`، مع توجيه جدول المصاريف تلقائياً إلى `/api/expenses` المصرح به (`PETTY_CASH_STAFF`) وإخفاء التبويبات غير المصرح بها وعزل `_financialsViewSnapshot` حسب نطاق الدور لمنع أي أخطاء `HTTP 403`.
- **تحصين وتوسيع حزمة الاختبار الحي (`tests/live/harness.ts`, `tests/live/segments/{02,03,08,10}_*.live.ts`):**
  - عزل مجلد ملف تعريف `Chromium` (`userDataDir`) داخل مجلد الاختبار المؤقت، استبدال الانتظار الزمني الثابت بـ `waitForText`/`waitForAnyText` في `/inventory` ومودال `CBC` والبحث عن `FBS`، وإضافة فحصَي منع الانحدار الحيَين لـ `FBS = 99` للإناث وفتح `/financials` بدور `ACCOUNTANT` بصفر أخطاء `403`.
  - الاجتياز الحي الشامل بدون أي تجاوزات على خادم الإنتاج المستقل الجديد: **`83/83` (`100% PASS`)** عبر جميع الوحدات الـ `11`، إضافة إلى اجتياز `typecheck` (`0`)، `lint:boundaries` (`419/0`)، `test:domain` (`4/4`)، و`batch3_rbacAndAudit` (`6/6`).

### Fix Empty Patients Log & Missing Tests/Prices Catalog (Next.js 15.5.x `Content-Encoding` Stripping)

- **إصلاح اختفاء سجل المرضى (`/patients`) ودليل التحاليل والأسعار (`/catalog` و`/`) في خادم الإنتاج (`apps/web/src/lib/httpCompression.ts`, `apps/web/src/app/api/{tests,samples,doctors}/route.ts`):**
  - في `Next.js 15.5.29` تحذف دالة `sendResponse` ترويسات `content-encoding` و`content-length` و`transfer-encoding` (`FORBIDDEN_HEADERS`) تلقائياً من كل `NextResponse` يعيده أي مسار `App Router`، مما كان يتسبب في تسليم بايتات `gzip` خام (`0x1f 0x8b`) بدون ترويسة `Content-Encoding: gzip` عند إرسال المتصفح لـ `Accept-Encoding: gzip`، فتفشل `JSON.parse` ويعود `/api/tests` و`/api/samples` و`/api/doctors` بـ `null` بينما يبقى `/api/patients/search` (اقتراحات المرضى) سليماً.
  - تعديل `buildCachedJsonResponse` لإرسال جسم `UTF-8 JSON` غير مضغوط دائماً دون تعيين `Content-Encoding`/`Content-Length` على `NextResponse` مع الإبقاء على الكاش المسبق في الذاكرة و`ETag`/`HTTP 304 Not Modified`، وإزالة توليد وتخزين `gzipBody` غير المستخدم وإضافة حماية سباق الإصدار في كاش مسارات `/api/tests` و`/api/samples` و`/api/doctors`.
- **حماية دفاعية للواجهة (`apps/web/src/lib/catalogCache.ts`, `apps/web/src/components/catalog/CatalogManagerView.tsx`, `apps/web/src/app/patients/page.tsx`):**
  - منع اعتماد استجابة `null`/غير صالحة كجلب ناجح في `catalogCache.refresh`، ومنع مسح قائمة التحاليل أو سجل المرضى بصمت دون إظهار تنبيه خطأ واضح في `CatalogManagerView` وصفحة `/patients`.
- **الاختبارات والتحقق:** تحديث اختبار الانحدار `tests/unit/performanceAndStabilityHardening.test.ts` للتحقق الصريح من غياب `Content-Encoding`/`Content-Length` والبايت `0x1f` في `buildCachedJsonResponse`، واجتياز `typecheck` (`0`)، `lint:boundaries` (`419/0`)، `test:domain` (`4/4`)، `test:unit` (`68/68`)، `test:security` (`12/12`)، بناء `Next.js` الإنتاجي (`40/40`)، والتحقق الحي المباشر على `standalone/apps/web/server.js` خلف `TrustedSocketProxy` وداخل متصفح `Chromium` (`/patients`: `22` بطاقة مريض، `/catalog`: `50` صفاً في الصفحة الأولى من `1,487` تحليلاً، `/`: قائمة الفحوصات سليمة، وصفر تحذيرات `Invalid JSON`).

### Electron Silent Print & Report Image Rendering Fix (`ERR_BLOCKED_BY_CLIENT -20`)

- **إصلاح حظر الطباعة الصامتة وتوليد صور التقارير محلياً (`apps/desktop/services/electronPdfRenderer.js`, `apps/desktop/main.js`):**
  - تثبيت أصل الهدف المُتحقق منه لكل مهمة (`_activeJobLoopbackOrigin` / `_activeJobAllowOrigin`) داخل `ElectronPdfRenderer._loadTargetIntoWindow` مع تصفيره الإلزامي في `finally` داخل `_drainQueue`، بحيث يسمح جدار حماية `SSRF` (`onBeforeRequest`) بطلبات الخادم المحلي (مثل `http://127.0.0.1:8080`) أو خادم `LAN` المصرح به في `printUrl` و`renderImages` و`renderPdf` دون المساس بحظر المنافذ المحلية الأخرى أو عناوين الشبكة العشوائية أو الموارد الخارجية أو `file:///`.
  - إضافة `buildRenderDocCsp` لوثائق `/__doc/:id` عند تمرير `baseUrl` محلي مُتحقق منه للحفاظ على `script-src 'none'` مع السماح بالموارد المحلية النسبية.
  - تمرير `resolveRendererAllowOrigin(...)` وترويسة الكوكيز المصادق عليها للجلسة الحالية (`resolveSessionCookieHeader` مع تنقية `CR/LF`) من `executeSilentPrint` و`report:generate-image` لدعم الطباعة الصامتة في وضعَي `SINGLE_USER` و`MULTI_USER` و`LAN Client`.
- **الاختبارات والتحقق:** توسيع اختبارات `tests/security/batch8_hardeningAndSsrf.test.ts` (حالة `onBeforeRequest` الحية على المنفذ العشوائي ضد `127.0.0.1:8080` ومجسات `SSRF`) و`tests/unit/desktopResilienceAndUpdater.test.ts`، مع تحقق حي داخل نافذة `Electron 45.6.1` الفعلية (`4/4` نجاح) واجتياز `typecheck` (`0`)، `lint:boundaries` (`419/0`)، `test:domain` (`4/4`)، `test:security` (`12/12`)، و`test:unit` (`68/68`).

## [2.5.5-beta.1] - 2026-12-07

- **إصدار تجريبي (Pilot Beta): تخصيص النورملات لجميع الفحوصات المتخصصة، التصفير التلقائي وتاريخ الطباعة اللحظي، وتسريع الأداء الشامل**

### CBC-Style Customizable Reference Ranges for All Specialized Forms & Multi-Range Catalog Editor Fix

- **نظام تخصيص النورملات للنماذج السريرية المتخصصة بالكامل (بنفس أسلوب `CBC`) (`apps/web/src/lib/specializedFormRanges.ts`, `apps/web/src/components/workstations/SpecializedRangeCustomizerModal.tsx`, `apps/web/src/lib/{labStoreTypes,configLockSnapshot}.ts`, `apps/web/src/lib/repos/settingsLicenseRepo.ts`, `apps/web/src/components/LabContext.tsx`):**
  - توفير زر **«تخصيص النورملات»** ونافذة معايرة موحّدة (إضافة/تعديل/حذف/ترتيب الشرائح، استعادة الافتراضي، وحفظ دائم) في كافة الفحوصات المتخصصة ذات القيم المرجعية الثابتة سابقاً: **`AMH`** (مع خيار التبديل بين الشرائح العمرية ووضع **المدى العام الموحّد `GENERAL`** والتحويل التلقائي للوحدة `ng/mL` ↔ `pmol/L`)، **`Total β-HCG`**، **`G.U.E`** (القيم النصية وحدود التقييم الرقمية لـ `Sp.Gr`/`pH`/`Pus`/`RBCs`)، **`S.F.A`** (حدود منظمة الصحة العالمية `WHO 6th Ed.`)، **`Coagulation Profile`** (`PT`/`INR`/`aPTT`/`Fibrinogen`/`D-Dimer`/`BT`/`CT`/`PLT`)، **`OGTT Curve`**، و**`H.V.Swab`**.
  - حفظ التخصيصات بأمان داخل `Settings.extendedJson.specializedFormRanges` بدون أي تعديل على مخطط `Prisma`/`SQLite`، مع دمج جزئي لكل فحص مستقل (`mergeSpecializedFormRangesPatch`) ومزامنة فورية عبر الشبكة المحلية (`LAN SSE`) وحماية ضد الترقية في `ConfigLock`.
  - تفعيل أولوية تلقائية ذكية لـ `AMH` و`Total β-HCG`: تخصيص نافذة الفحص أولاً ← ثم شرائح دليل الفحوصات المعدّلة يدوياً (`isUserEdited`) ← ثم الجدول الطبي الافتراضي، لضمان تطابق كامل بين ما يعدّله المختبر وما يُطبع في التقرير والـ `PDF` والواتساب.
- **ربط التخصيصات بمحركات التقييم والطباعة والمعاينة الحية (`apps/web/src/lib/{gueEvaluation,semenReportModel}.ts`, `apps/web/src/app/api/samples/[id]/print/{PrintBody,sfa/SfaPrintTemplate}.ts`, `apps/web/src/components/UrineFormModal.tsx`, `apps/web/src/components/workstations/{AmhFormModal,BhcgFormModal,SemenFormModal,ClinicalFormWorkstationModal,HvsSwabFormSection}.tsx`):**
  - توحيد المعاينة الحية والتلوين التلقائي وتقارير الطباعة مع `specializedFormRanges` في جميع النماذج السبعة مع الحفاظ الكامل `100%` على المخرجات الافتراضية عند عدم وجود تخصيص.
- **إصلاح محرر الشرائح المتعددة وإضافة الإرشاد المباشر في دليل الفحوصات (`apps/web/src/lib/refRangeTextParser.ts`, `apps/web/src/components/catalog/CatalogManagerView.tsx`):**
  - تحليل نصوص `refRangeText` متعددة المقاطع (`|` / `;` / أسطر) إلى صفوف فردية قابلة للتعديل بدلاً من دمجها في صف عام واحد عند فتح الفحوصات العامة التي لا تملك `referenceRanges` مهيكلة بعد.
  - إظهار شريط تنبيه إرشادي في نافذة تعديل النورملات عند فتح أي فحص متخصص (`CBC`، `AMH`، `β-HCG`، `G.U.E`، `S.F.A`، `Coagulation`، `OGTT`، `H.V.Swab`) مع زر فتح مباشر لنافذة «تخصيص النورملات» من داخل `/catalog`.
- **الاختبارات والتحقق:** إضافة `tests/unit/specializedFormRanges.test.ts` (`7/7`) واجتياز `typecheck` (`0`)، `lint:boundaries` (`419/0`)، `test:domain` (`4/4`)، `test:unit` (`68/68`)، `test:security` (`12/12`)، وبناء `Next.js` الإنتاجي (`40/40` + Edge Middleware `37.2 kB`).

### Auto-Reset Reception Workspace After Save/Print & Ephemeral Print-Time Date Override

- **التصفير التلقائي للشاشة الرئيسية بعد الحفظ أو الطباعة (`apps/web/src/widgets/unified-workspace/ui/UnifiedActionBar.tsx`, `apps/web/src/components/common/PrintPreviewModal.tsx`):**
  - عند الضغط على **حفظ (`F9`)** (سواء لمريض جديد أو تحديث عينة حالية أو دمج/فتح زيارة اليوم)، يقوم النظام بحفظ البيانات ثم تصفير الشاشة الرئيسية تلقائياً ونقل المؤشر فوراً إلى حقل اسم المريض لاستقبال المريض التالي دون المساس بالمهام الخلفية (الطباعة التلقائية للباركود أو الإرسال التلقائي عبر واتساب).
  - إضافة خطاف `onAfterPrint` في `PrintPreviewModal`: عند الضغط على **طباعة التقرير (`F10`)** وتأكيد الطباعة، تُغلق المعاينة وتُصفّر الشاشة تلقائياً للمريض التالي؛ بينما عند إغلاق المعاينة دون طباعة تبقى بيانات المريض على الشاشة للتعديل.
- **تعديل تاريخ الطباعة اللحظي للنتائج السابقة مع ثبات التاريخ الرسمي (`apps/web/src/components/common/PrintPreviewModal.tsx`, `apps/web/src/lib/{formatters,printHelper,shareReportToWhatsApp,puppeteerPdfGenerator,puppeteerImageGenerator}.ts`, `apps/web/src/lib/repos/sampleRepo.ts`, `apps/web/src/app/api/samples/[id]/{print/route,print/PrintBody,print/cbc/CbcPrintTemplates,receipt/route,pdf/route,images/route,mark-printed/route}.ts`):**
  - إضافة منتقي **«تاريخ الطباعة»** المؤقت في الشريط العلوي لـ `PrintPreviewModal` لتقارير النتائج ووصل الضمان، مع زر **«اليوم»** بضغطة واحدة وزر **«الأصلي»** وشارة `مؤقت للطباعة فقط` وتأخير `debounce 350ms`، ويُقرأ التاريخ الرسمي تلقائياً من `<meta name="labryo-original-sample-date">` بصفر طلبات إضافية وتُمسح القيمة المؤقتة فور إغلاق المعاينة.
  - دعم معامل الاستعلام الاختياري `?reportDate=YYYY-MM-DDTHH:mm` (مُتحقّق منه صارماً عبر `parseReportDateOverride` ضد التواريخ غير الصالحة وXSS وانزياح `UTC`) في مسارات الطباعة و`PDF` والصور ووصل الضمان وترويسة `Swelab CBC`، مع إبقاء `Sample.createdAt` و`Sample.collectionTime` ورمز التحقق `QR` (`verifyToken`) و`Delta Check` والنسب المرجعية العمرية والمحاسبة ثابتة `100%`، وتوثيق `customReportDate` في `AuditLog`.
- **الاختبارات والتحقق:** إضافة `tests/unit/autoResetAndPrintDateOverride.test.ts` (ضمن `tools/run_test_suite.mjs`) واجتياز `typecheck` (`0`)، `lint:boundaries` (`416/0`)، `test:domain` (`4/4`)، `test:unit` (`67/67`)، و`test:security` (`12/12`).

### Desktop & Web Performance, GPU Recovery, Zero-Zombie Backend & Pre-Compressed Caching

- **إعادة تفعيل تسريع كرت الشاشة تلقائياً عند الترقية (`apps/desktop/main.js`):**
  - ربط علم `gpu-safe-mode.flag` برقم الإصدار وإصدار `Electron` (`flagSchema: 2`) بحيث يُمسح العلم القديم الموروث من إصدارات سابقة تلقائياً عند التحديث لاستعادة تسريع العتاد (`GPU`) وإنهاء الرسم البرمجي البطيء (`CPU WARP`)، مع إبقاء الحماية التلقائية عند حدوث 3 انهيارات حقيقية على الإصدار نفسه.
- **القضاء على عمليات `server.js` اليتيمة وضبط الـ `Watchdog` والذاكرة (`apps/desktop/main.js`, `apps/desktop/services/electronPdfRenderer.js`):**
  - تتبّع كافة معرّفات `spawnedBackendPids` والمنفذ الداخلي `activeBackendInternalPort` مع إضافة `forceTerminatePidGuaranteed` (`taskkill /T /F` ثم `process.kill(pid, 'SIGKILL')` إلزامياً على ويندوز) لمنع بقاء أي نسخة `server.js` يتيمة تستهلك الذاكرة بعد إعادة التشغيل.
  - إضافة مهلة سماح إقلاع (`BACKEND_STARTUP_GRACE_MS = 28000`) في حلقة التعافي والـ `Watchdog` ورفع فاصل الفحص إلى `20s × 4` ومهلة فحص القاعدة إلى `9s` لمنع قتل السيرفر الوليد أثناء الإقلاع على أجهزة المختبرات المتوسطة (`4 GB RAM`).
  - تفعيل التحرير التلقائي لنافذة `ElectronPdfRenderer` المخفية بعد `5 دقائق` خمول (`idleDestroyMs`) وتخطي تسخينها المسبق عند الإقلاع على الأجهزة ذات الذاكرة `<= 4.5 GB RAM` لتقليل استهلاك الذاكرة والتبديل للقرص.
- **تسريع `listSamplesSql` وضغط استجابات JSON الكبيرة وإطالة كاش الكتالوج (`apps/web/src/lib/httpCompression.ts`, `apps/web/src/lib/repos/{catalogRepo,sampleRepo}.ts`, `apps/web/src/app/api/{tests,samples,doctors}/route.ts`, `apps/web/src/widgets/unified-workspace/ui/ReceptionHeader.tsx`):**
  - استبدال تضمين `Prisma` الثلاثي الثقيل في `listSamplesSql` بربط فوري `O(1)` من خريطة كاش الكتالوج بالذاكرة (`getCatalogTestMapSql`) دون تغيير أي حقل في عقد الـ API، وإضافة وضع `summaryTests=1` الخفيف لقائمة «مرضى اليوم» في `ReceptionHeader` (هبوط زمن `listSamplesSql` على قاعدة `21,003` عينة من `1.2s–3.7s` إلى **`89.1 ms`**، و`summaryTests` إلى **`48.5 ms`**).
  - ضغط `gzip` مسبق ومخبّأ (`httpCompression.ts`) لاستجابات `/api/tests` و`/api/samples` و`/api/doctors` (`Vary: Accept-Encoding`): تقليص `/api/tests` من `1,656.8 KB` إلى **`143.9 KB` (`-91.3%`)** و`/api/samples?limit=50` من `2,329.2 KB` إلى **`198.9 KB` (`-91.5%`)**؛ مع رفع عمر كاش الكتالوج الخادمي إلى `30 دقيقة` (محمي بالإبطال الفوري عبر `catalogVersion`).
- **تخفيف الواجهة الأمامية ومنع التجميد والإبطال الخاطئ (`apps/web/src/components/{NetworkSyncProvider,AppShell}.tsx`, `apps/web/src/lib/{catalogCache,adminAuth}.ts`):**
  - استثناء تحديثات `recordId === 'lab_settings'` (المفضلة وألوان المصمم) في `NetworkSyncProvider` من مسح وإعادة تنزيل الكتالوج الكامل (`1.7 MB`).
  - تأجيل كتابة كاش الكتالوج إلى `localStorage` داخل `requestIdleCallback` في `catalogCache.ts` لمنع تجميد الخيط الرئيسي في المتصفح/Electron (مع الإبقاء على التفريغ الفوري في بيئات الاختبار غير المتصفحية).
  - تخزين نتيجة `fetchCurrentAuthSession()` مؤقتاً في الذاكرة لوضع `SINGLE_USER` لمنع طلب `/api/auth/me` عند كل انتقال صفحة في `AppShell` (مع بقاء `verifyAdminSession()` والأحداث `auth-changed`/`setting` تتحقق فورياً من الخادم).
- **الاختبارات والتحقق:** إضافة `tests/unit/performanceAndStabilityHardening.test.ts` (`6/6`) واجتياز `typecheck` (`0`)، `lint:boundaries` (`416/0`)، `test:domain` (`4/4`)، `test:unit` (`66/66`)، `test:security` (`12/12`)، وبناء `Next.js` الإنتاجي (`40/40` + Edge Middleware `37.2 kB`).

### Local Version Bump (`2.5.5`, Unpublished), 11-Module Segmented Live QA Suite & SSE Unload Connection-Leak Fix

- **رفع رقم الإصدار محلياً إلى `2.5.5` (دون نشر على GitHub):** توحيد الإصدار عبر جميع ملفات الإصدار الخمسة الإلزامية (`package.json`, `apps/web/package.json`, `apps/desktop/package.json`, `packages/core/src/version.ts`, `apps/web/src/lib/appVersion.ts`) بالإضافة إلى `clientLauncherBuilder.ts` و`tools/build-legacy-installer.js` واجتياز `tools/verify_build_version.js --strict` (`2.5.5 > 2.5.4`).
- **إصلاح خلل تجمّد التنقل (~55 ثانية) الناتج عن تسرب اتصالات `EventSource` (`apps/web/src/components/NetworkSyncProvider.tsx`):** إضافة مستمعي `pagehide`/`beforeunload` لإغلاق `EventSource` وإلغاء مؤقتات إعادة الاتصال ومنع `es.onerror` أثناء مغادرة أو تحديث الصفحة، مع إعادة الفتح النظيف عند `pageshow`، مما ألغى استنفاد حد الاتصالات الـ `6` في Chromium وخفّض زمن التحميل المتكرر للمسارات من `56.8s` إلى `< 1.8s`.
- **بناء حزمة الفحوصات الحية المقسّمة (`tests/live/` — `npm run test:live`):**
  - إنشاء مشغّل حي معزول (`tests/live/run.ts`, `tests/live/harness.ts`, `tests/live/README.md`) يشغّل نسخة الإنتاج الفعلية (`next start`) خلف بروكسي سطح المكتب الفعلي (`TrustedSocketProxy` + `HMAC-SHA256`) مقابل قاعدة بيانات `SQLite v153` مؤقتة داخل `os.tmpdir()` مع متصفح Chromium حقيقي وتقارير Markdown/JSON ولقطات شاشة عند الفشل، مع دعم تشغيل كل وحدة منفردة عبر `--only=<id|slug>`.
  - تقسيم الفحص إلى **`11` وحدة مستقلة تغطي كامل البرنامج** (`01_boot_and_routes` لـ 24 صفحة، `02_intake_and_calculations`، `03_specialized_workstations`، `04_patients_lock_and_amendments`، `05_printing_pdf_designer_and_verify`، `06_phlebotomy_and_barcodes`، `07_financials_debts_doctors`، `08_catalog_and_inventory`، `09_devices_lan_and_whatsapp`، `10_security_rbac_backup_and_system`، `11_desktop_proxy_and_release_guard`).
- **الاختبارات والتحقق الحي:** اجتياز **`81/81` (`100%`)** في `npm run test:live` عبر جميع الوحدات الـ `11` (`0` فشل، `0` تخطي)، واجتياز `typecheck` (`0`)، `lint:boundaries` (`415/0`)، `test:domain` (`4/4`)، `test:security` (`12/12`)، `test:acceptance` (`1/1`)، `test:upgrade` (`5/5`)، `lanConnectAndPwa` (`PASS`)، و`build:next` (`40/40`).

### Independent Thin Client Distribution via GitHub Releases (`Win 10/11` + `Win 7/8 x64`)

- **عزل ملفات الأجهزة الفرعية (`Thin Client`) عن مثبّت السيرفر الرئيسي والربط المباشر بالتحميل من الإنترنت (`apps/web/src/app/api/network/shortcut/{thinClientLocator.ts,route.ts}`, `apps/web/src/app/connect/page.tsx`, `apps/web/src/components/network/NetworkSettingsPanel.tsx`, `apps/desktop/package.json`, `tools/build-standalone-installer.js`, `tools/deploy/{publish_desktop_release.js,publish_thin_clients.js}`):**
  - إزالة تضمين `client-installers` (`108.78 MB`) من `apps/desktop/package.json` و`tools/build-standalone-installer.js` ليعود حجم مثبّت السيرفر الرئيسي `Modern x64` إلى **`~131.55 MB`** بدلاً من `240.26 MB` (توفير `45%` في كل تنزيل وتحديث).
  - تحديث `thinClientLocator.ts` و`/api/network/shortcut` لتوفير روابط التحميل المباشرة من `GitHub Releases` (`hasden1999/lab-releases`) مع دعم التحويل التلقائي `302` ودعم التجاوز عبر `LABRYO_THIN_CLIENT_BASE_URL` والإبقاء على النسخة المحلية الأوفلاين كخيار ثانوي إذا وُضعت يدوياً في `client-installers/`.
  - تحديث `/connect` و`NetworkSettingsPanel.tsx` لبدء التحميل المباشر من الإنترنت فور الضغط على زر «تثبيت أيقونة البرنامج على الجهاز» أو «تحميل وتثبيت أيقونة سطح المكتب الآن» من متصفح ويندوز (مع اكتشاف تلقائي لـ `Win 10/11` مقابل `Win 7/8/8.1` وأزرار مباشرة للنسختين).
  - بناء ورفع نسختَي الأجهزة الفرعية (`Labryo.LIMS.Client.Setup.2.5.4.exe` بحجم `108.78 MB` و`Labryo.LIMS.Client.Win7-x64.Setup.2.5.4.exe` بحجم `67.03 MB` مع بصمات `SHA-256`) إلى `GitHub Releases v2.5.4` عبر الأداة المستقلة `tools/deploy/publish_thin_clients.js`، وتحديث `publish_desktop_release.js` لدعم قسم `thinClient` في الإصدارات القادمة.
- **الاختبارات والتحقق:** توسيع `tests/unit/lanThinClient.test.ts` (`9/9`) واجتياز `lanConnectAndPwa` و`phase3SmartInstaller` (`6/6`) و`releaseGuard` (`4/4`) و`typecheck` (`0`) و`lint:boundaries` (`415/0`) و`npm run build` (`40/40`) والتحقق الحي من روابط GitHub العامة (`HTTP 302 -> CDN`).

### Seminal Fluid Analysis (`S.F.A`) — Final-Page Placement for Comment & Diagnostic Report

- **نقل قسم `Comment:` والتقرير التشخيصي (`Diagnostic Interpretation`) إلى نهاية التقرير (`apps/web/src/app/api/samples/[id]/print/sfa/SfaPrintTemplate.ts`, `apps/web/src/components/workstations/SemenFormModal.tsx`, `apps/web/src/lib/semenSvgIllustrations.ts`):**
  - في وضع التقرير ذي **3 صفحات** (`ADVANCED_3PAGE` / التكيّفي عند وجود صفحة ثالثة)، ينتقل كلٌّ من قسم `Comment:` (بما فيه ملاحظات الفاحص) ومربع التقرير التشخيصي (`Diagnostic Interpretation (WHO 6th Ed. 2021)`) تلقائياً إلى نهاية **الورقة الثالثة** (نهاية التقرير) بدلاً من الورقة الثانية، مع بقائهما في نهاية الورقة الثانية في وضع الصفحتين (`CLASSIC_2PAGE`).
  - تحسين تخطيط الورقة الثالثة (`Detailed Sperm Morphology & Illustrations`) بتوزيع جداول التشوهات على `4` أعمدة متوازنة الارتفاع (`Head` / `Neck + Micro` / `Tail` / الرسم البياني) وشريط أفقي من `4` لوحات تشريحية مع دعم `maxHeight` في `semenSvgIllustrations.ts` لضمان بقاء التقرير ضمن `3` صفحات بالضبط بدون انكسار إلى صفحة رابعة على `A4` و`A5` حتى مع التقرير التشخيصي الكامل وملاحظات الفاحص.
  - مطابقة المعاينة الحية في `SemenFormModal.tsx` مع مخرجات الطباعة والـ `PDF` بنسبة 100%.
- **الاختبارات والتحقق:** تحديث `tests/unit/patientSelectionAndDiagnosticReports.test.ts` و`tests/unit/specialFormsAndPrint.test.ts` واجتياز `semenReportRedesign` و`specialFormsAndPrint` و`patientSelectionAndDiagnosticReports` و`typecheck` (`0`) و`lint:boundaries` (`415/0`) وفحص `Chromium PDF` الفعلي (`3` صفحات على `A4` بمساحة أمان `137px`، والورقة الثالثة على `A5` أقصر من الأولى والثانية).

### Desktop Startup & Proxy Resilience (`BACKEND_STARTING` Auto-Recovery + Re-entrant Startup Guard)

- **إصلاح شاشة `{"ok":false,"error":"BACKEND_STARTING"}` الجامدة (`apps/desktop/services/trustedSocketProxy.js`):**
  - تمييز طلبات التصفح `HTML` (`Accept: text/html` خارج `/api/*` و`/ready` و`/health`) وإرجاع صفحة انتظار عربية RTL (`503 text/html`, `data-labryo-proxy-starting="1"`) تستطلع `/ready` تلقائياً كل `800ms` وتعيد تحميل الواجهة فور جاهزية المحرك المحلي، مع إبقاء استجابة JSON القياسية لمسارات الـ API والفحص.
- **إغلاق سباق الإقلاع المتداخل والتعافي الذاتي للنافذة (`apps/desktop/main.js`):**
  - تفعيل حارس `isStartingUp` في `startAndLoadApp()` و`showMainWindow()` وحماية `ensureServerStarted()` من إطلاق نسخة ثانية على المنفذ الاحتياطي (`8085`) عند فتح التطبيق مرتين أثناء الإقلاع، وترقية `recoverMainWindowSafely()` و`did-finish-load` لاكتشاف صفحات `BACKEND_STARTING` وإعادة تحميلها تلقائياً دون التأثير على صفحات الإدخال السريرية الحيّة.
- **الاختبارات والتحقق:** توسيع `tests/unit/batch6_reliabilityAndChromium.test.ts` (`10/10`) واجتياز `tests/security/batch2_perimeterHardening.test.ts` (`8/8`) و`typecheck` (`0`) و`lint:boundaries` (`415/0`).

### Staff, Admin Registration & Multi-User Role Control Center (`OWNER` Bootstrap + Anti-Lockout + RBAC UI Gate)

- **لوحة إدارة الموظفين وتسجيل المدير العام (`apps/web/src/lib/staffRoles.ts`, `apps/web/src/components/settings/StaffManagementPanel.tsx`, `apps/web/src/components/settings/SystemSettingsView.tsx`, `apps/web/src/app/admin/staff/page.tsx`):**
  - إضافة مسار مخصص لتسجيل حساب **المدير العام (`OWNER`)** لأول مرة مع تسجيل دخول فوري بجلسة خادمية `HttpOnly` (`POST /api/auth/login`) وحراسة ضد إغلاق النظام على النفس عند تفعيل وضع «متعدد الموظفين» (`MULTI_USER`) قبل وجود مدير نشط، وحماية منع تعطيل أو حذف أو تخفيض صلاحية آخر مدير نشط أو الحساب الجاري استخدامه.
  - استبدال النموذج البسيط السابق في تبويب «الكادر والصلاحيات والترخيص» (`/system?tab=staff` و`/staff`) وتوحيده مع `/admin/staff` بلوحة متكاملة تدعم الأدوار الخمسة (`OWNER`، `PATHOLOGIST`، `TECHNICIAN`، `RECEPTION`، `ACCOUNTANT`)، مع مولدات تلقائية لاسم المستخدم وكلمة المرور القوية ورمز `PIN` (`4–6` أرقام)، وبطاقة تسليم بيانات الدخول لمرة واحدة مع زر النسخ، وتعديل الدور والبيانات، وتغيير/توليد كلمة المرور و`PIN` مع إبطال الجلسات النشطة فوراً، والتعطيل/التفعيل، والأرشفة الناعمة، ومصفوفة الصلاحيات المرجعية (`RBAC`).
- **تفعيل بوابة الدخول وفلترة القوائم حسب الدور في الواجهة (`apps/web/src/components/AppShell.tsx`, `apps/web/src/widgets/unified-workspace/ui/ReceptionSidebar.tsx`, `apps/web/src/components/LabContext.tsx`, `apps/web/src/components/admin/AdminGuard.tsx`):**
  - فرض التوجيه التلقائي إلى `/login` في `AppShell` عند تفعيل وضع `MULTI_USER` دون جلسة مصادق عليها (بصفر أثر على وضع المختبر الفردي `SINGLE_USER`)، وفلترة روابط الشريط الجانبي في `ReceptionSidebar` حسب صلاحية الدور المسجّل، وإعادة مزامنة الإعدادات في `LabContext` فور تغير الجلسة، وترقية `AdminGuard` للتحقق الفعلي من جلسة الخادم عبر `verifyAdminSession()`.
- **الاختبارات والتحقق:** إضافة `tests/unit/staffAndRolesManagement.test.ts` (`6/6`) واجتياز `typecheck` (`0`) و`lint:boundaries` (`415/0`) و`test:domain` (`4/4`) و`test:unit` (`65/65`) و`test:security` (`12/12`) و`build` (`40/40`).

### Smart Installer Security & Pre-Upgrade Safety Hardening (`v1.1` — `AUD-114`, `AUD-72`, `AUD-08` USB)

- **تحصين المثبّت الذكي الأصلي فقط (`tools/smart-installer/LabryoSmartInstaller.cs`, `tools/smart-installer/app.manifest`, `tools/smart-installer/README.md`, `apps/desktop/dist/Labryo-LIMS-Smart-Installer.exe`):**
  - **فرض مفتاح الإيقاف الفوري `rollout` (`AUD-114`):** قراءة قسم `rollout` من `latest.json` (`globalPaused`، `paused`، و`blockedVersions` لقنوات `stable`/`modern` و`win7x64` و`legacy`) لإيقاف التحميل والتثبيت فوراً برسالة عربية واضحة، ومنع التبديل من المحلي لإصدار محجوب أو تثبيت نسخة محلية أُدرجت في `blockedVersions`.
  - **إغلاق فجوة `TOCTOU` وتحصين مجلد التحميل (`AUD-114`):** نقل التنزيلات الافتراضية إلى مجلد خاص بالمستخدم (`%LOCALAPPDATA%\LabryoSmartInstaller\Verified`) محصّن بقائمة `NTFS ACL` (`SYSTEM` + `Administrators` + المستخدم الحالي فقط) مع رفض الروابط الرمزية (`ReparsePoint`)، وإعادة فحص `SHA-256` مباشرةً عبر مقبض `FileShare.Read` مقفول يبقى مفتوحاً طوال `Process.Start` لمنع استبدال أو حذف الملف قبل `UAC`.
  - **الإغلاق النظيف ونسخة الأمان التلقائية لقاعدة البيانات قبل الترقية (`AUD-72`):** إضافة `PreUpgradeSafetyManager` لكشف تشغيل `Labryo LIMS` وفحص قفل `lab.db.lock` الحي وطلب الإغلاق النظيف (`CloseMainWindow` + تنبيه تفاعلي) ورفض النسخ الممزق عند بقاء القفل حياً، ثم أخذ نسخة أمان ذرّية `pre_update_<timestamp>_*` مع بيان `SHA-256` (`schemaVersion: 1`, `source: "smart-installer"`) متوافق مع `recoveryService.js` قبل إطلاق `NSIS`.
  - **تشديد وضع `USB` الأوفلاين واستثناء العميل النحيف (`AUD-08` USB):** التحقق عبر `.sha256` أو البصمة الرسمية المطابقة من `latest.json`، ومنع التخطي الصامت عند غياب البصمة (فشل صارم في `CLI` وتحذير أمني صريح بالواجهة خياره الافتراضي الرفض)، واستثناء `Labryo.LIMS.Client.Setup.*.exe` في `OfflineInstallerScanner.MatchPriority` عبر جميع القنوات.
  - **إعادة البناء والتحقق:** بناء `Labryo-LIMS-Smart-Installer.exe` (`111.5 KB`، `.NET 4.0 x86`، `v1.1.0.0`) وتوسيع `tests/unit/phase3SmartInstaller.test.ts` (`6/6` شاملاً `--test-toctou-lock` و`--test-pre-backup` و`rollout` و`Client` وغياب `.sha256`) واجتياز دورة `npm run verify` الكاملة (`typecheck` `0`، `lint:boundaries` `413/0`، `test:domain` `4/4`، `test:unit` `64/64`، `test:security` `12/12`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `40/40`).

### Specialized Clinical Form — High Vaginal Swab (`H.V.Swab`) Direct Examination

- **إضافة فورمة فحص المسحة المهبلية المباشر `H.V.Swab` (`apps/web/src/lib/hvsEvaluation.ts`, `apps/web/src/lib/testClassifier.ts`, `apps/web/src/components/workstations/HvsSwabFormSection.tsx`, `apps/web/src/components/workstations/ClinicalFormWorkstationModal.tsx`):**
  - إنشاء محرك التقييم الموحد `hvsEvaluation.ts` (`evaluateHvsSwabParameter`, `HVS_IDEAL_RANGES`) وتصنيف `HVS_SWAB` داخل `SpecializedClinicalFormType` و`isHvsSwabTest` مع عزل صارم يمنع التداخل مع فحوصات زرع المسحة المهبلية (`HVS` / `CULT-HVS`).
  - بناء واجهة إدخال سريعة من 3 أقسام مطابقة لنماذج المختبرات (`Macroscopic Examination`، `Microscopic Examination (Wet Mount) H.P.F`، و`Gram Stain Examination`) مع أزرار خيارات سريعة لكل حقل وتلوين تلقائي للنتائج غير الطبيعية وزر تجاوز التلوين اليدوي الثلاثي (`_fieldFlags`) وزر التعبئة الطبيعية السريعة، وربطها في الشاشة الرئيسية (`/`) وسجل المرضى (`/patients`).
- **الكتالوج والطباعة (`packages/data/src/catalog/catalogData.ts`, `packages/domain/src/catalogVersion.ts`, `apps/web/src/app/api/samples/[id]/print/PrintBody.ts`):**
  - إضافة فحص `H.V.Swab (High Vaginal Swab Examination)` (`t-hvs-swab` / `HVS-SWAB`) للكتالوج القياسي (`1,484` فحصاً) وترقية `CATALOG_SYNC_VERSION` إلى `'2026-12-06-v256-hvs-swab'` (إلحاقي آمن بدون تعديل الصفوف القائمة).
  - إضافة قالب طباعة متكامل ومتوافق مع `A4`/`A5` ولون الفورمة الرسمي `primaryCol` بجدول موحد من 3 أعمدة (`PARAMETER`، `RESULT`، `IDEAL RANGES`) وحماية `XSS` وعدم تلفيق نتائج للحقول الفارغة (`AUD-39`) مع دعم فلتر `?section=hvs`.
- **الاختبارات والتحقق:** توسيع `tests/unit/specialFormsAndPrint.test.ts` (الفقرة `8`) وتحديث `tests/unit/catalogSync.test.ts` (`1,484` فحصاً)، واجتياز دورة `npm run verify` الكاملة (`typecheck` `0`، `lint:boundaries` `413/0`، `test:domain` `4/4`، `test:unit` `64/64`، `test:security` `12/12`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `40/40`).

### Batch 8 (Protected Dependency & Config Upgrades — Complete): Next.js 15.5.29, Electron 45.6.1, Puppeteer 26.0.0, `images.unoptimized` & Clean Lockfile (`AUD-09, 51, 52, 128`)

- **ترقية `Next.js` إلى `15.5.29` وإغلاق `Image Optimizer` (`package.json`, `apps/web/package.json`, `apps/web/next.config.js`, `apps/web/src/app/api/**/route.ts`, `apps/web/src/app/verify/[id]/page.tsx`, `apps/web/src/lib/{puppeteerImageGenerator,puppeteerPdfGenerator}.ts`, `AUD-09, 128`):**
  - ترقية `Next.js` من `14.2.35` إلى `15.5.29` (إغلاق كافة ثغرات `Critical RCE` على Windows مع الحفاظ على توافق 100% مع `Node.js v18.20.7` لقناة `win7x64` و`React 18.2.0`).
  - ترحيل جميع المسارات الديناميكية الـ `45` (`71` معالج API + صفحة `/verify/[id]` باستخدام `useParams()` + استدعاءَي `getPrintReport` الداخليين) إلى `params: Promise<...>`.
  - إضافة `images: { unoptimized: true }` في `apps/web/next.config.js` لإغلاق سطح `Next.js Image Optimization API` بالكامل، ونقل `serverExternalPackages` و`outputFileTracingRoot` و`outputFileTracingExcludes` إلى المستوى الأعلى وفق معيار Next 15 دون أي تحذيرات بناء.
- **ترقية قناة `modern` إلى `Electron 45.6.1` و`electron-builder 26.18.0` و`Puppeteer 26.0.0` وتطهير `package-lock.json` (`package.json`, `apps/desktop/package.json`, `apps/desktop/electron-builder-lan-client.json`, `package-lock.json`, `AUD-51, 52`):**
  - ترقية `electron` إلى `45.6.1` و`electron-builder` إلى `^26.18.0` مع تفعيل `"asar": true` صراحةً لقناة `modern` وعميل الشبكة النحيف الحديث (مع إبقاء قنوات `win7x64`/`legacy` على `Electron 22.3.27` دون مساس)، وترقية `puppeteer` إلى `^26.0.0` وإضافة `overrides.postcss: ^8.5.34` (المتوافق مع `Node 18.20.7`) مع `npm audit fix` لتصفير ثغرات الإنتاج في `npm audit --omit=dev --json` نهائياً من `18` (`1 critical, 16 high, 1 moderate`) إلى **`0` ثغرات (`0 critical, 0 high, 0 moderate, 0 low`)**، وإضافة `async headers()` الدفاعية للمسارات الساكنة في `apps/web/next.config.js`.
  - إزالة كافة مدخلات `apps/server` الميتة/الزائدة من `package-lock.json` (`0` مدخل متبقٍ).
- **الاختبارات والتحقق:** توسيع `tests/security/batch8_hardeningAndSsrf.test.ts` (`9/9`) للتحقق الدائم من `AUD-09/51/52/128` وتحديث `tests/security/phase1_security.test.ts` (`outputFileTracingExcludes`) و`tests/golden/pdf_arabic_and_flags.test.ts` (`Buffer.from` لـ Puppeteer 26)، واجتياز دورة `npm run verify` الختامية الموحّدة بالكامل (`typecheck` `0`، `lint:boundaries` `411/0`، `test:domain` `4/4`، `test:unit` `64/64`، `test:security` `12/12`، `test:acceptance` `1/1`، `test:upgrade` `5/5` بـ `0` انحراف، `test:golden` `6/6`، `build` `40/40` + Edge Middleware `37.2 kB`).

### Desktop Firewall Block-Rule Self-Healing & Persistent Analyzer Keep-Alive (`TCP 5000`)

- **إزالة قواعد الحظر (`Inbound Public Block`) وتوسيع منفذ الأجهزة `5000` (`apps/desktop/installer.nsh`, `apps/desktop/installer-legacy.nsh`, `apps/desktop/installer-lan-client.nsh`, `apps/desktop/services/windowsFirewallService.js`):**
  - إضافة تنظيف صريح لقواعد الحظر التلقائية (`Action=Block`) التي ينشئها جدار حماية ويندوز ضد ملف `Labryo LIMS` عند رفض/إغلاق نافذة الأمان على الشبكات العامة (`Public` / كابل `LAN` مباشر لأجهزة التحليل)، لأن قواعد `Block` تتفوق على قواعد `Allow`.
  - إضافة قاعدة `Labryo LIMS Multi-Router Analyzers (5000-RFC1918)` المقيدة بشبكات `RFC1918` (`192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet`) عبر `private,public,domain` في المثبّتات وفي خدمة التشافي الذاتي `windowsFirewallService.js` (مع كاشف `hasActiveBlockRuleInNetshOutput` وتفعيل `chcp 65001` لأسماء القواعد العربية أثناء الإصلاح المرتفع بالصلاحيات).
- **الإبقاء على اتصالات أجهزة التحليل الدائمة أثناء الخمول (`apps/desktop/services/deviceBridgeService.js`):**
  - تعديل معالج `socket.on('timeout')` في وضعَي الخادم (`TCP 5000`) والعميل (`TCP Client`) لحفظ المقابس السليمة الخاملة لأجهزة التحليل المسجّلة (`isRegisteredAnalyzerIp`) عبر `OS TCP Keep-Alive` دون فصلها كل `60` ثانية (مما يمنع تعطّل زر `Comm.` ومؤشر `LIS` في أجهزة مثل `GENEX` و`Dymind` بين المرضى)، مع الإبقاء الصارم على إنهاء أي مقبس غير مسجّل أو حزمة ناقصة معلّقة (`hasPendingSessionData`) وسقف `MAX_SOCKETS_PER_ANALYZER = 4` لمنع تراكم المقابس بعد انقطاع الكهرباء.
- **الاختبارات والتحقق:** توسيع `tests/unit/lanThinClient.test.ts` (`8/8`) و`tests/unit/deviceBridgeAndAstmSafety.test.ts` للتحقق من حذف قواعد `Block` وقاعدة `5000-RFC1918` وبقاء مقبس الجهاز المسجّل الخامل مفتوحاً مع إغلاق المقابس غير المسجّلة أو المعلّقة، واجتياز `typecheck` (`0`) و`lint:boundaries` (`411/0`) وحزم `batch2`/`batch8`/`batch6`/`desktopResilienceAndUpdater`/`lanConnectAndPwa`/`phase2DesktopPackagingAndPdf`.

### Microbiology Antibiogram — Expanded CLSI Built-In Agents (63) & Persistent Manual Antibiotic Addition

- **توسيع قائمة المضادات الحيوية القياسية في فورمة الزرع (`apps/web/src/components/workstations/MicrobiologyModal.tsx`):**
  - توسيع `DEFAULT_ANTIBIOTICS` من `22` إلى **`63` مضاداً** وفق معايير `CLSI` والمضادات الشائعة في المختبرات العراقية، تشمل السيفالوسبورينات (`Cefixime`, `Cefuroxime`, `Cefazolin`, `Cefoxitin`, `Cephalexin`, `Cefpodoxime`, `Cefaclor`, `Cefoperazone`, `Cefoperazone-Sulbactam`, `Ceftazidime-Avibactam`) والبيتا-لاكتام والكاربابينيمات (`Amoxicillin`, `Ampicillin-Sulbactam`, `Piperacillin`, `Oxacillin`, `Penicillin G`, `Aztreonam`, `Doripenem`, `Ertapenem`) والفلوروكينولونات والأمينوغليكوسيدات (`Norfloxacin`, `Ofloxacin`, `Moxifloxacin`, `Nalidixic Acid`, `Tobramycin`, `Netilmicin`, `Streptomycin`) ومضادات إضافية (`Fosfomycin`, `Tigecycline`, `Tetracycline`, `Minocycline`, `Chloramphenicol`, `Clarithromycin`, `Teicoplanin`, `Rifampin`, `Fusidic Acid`, `Trimethoprim`, `Metronidazole`)، إضافة إلى `5` مضادات فطريات (`Fluconazole`, `Voriconazole`, `Amphotericin B`, `Nystatin`, `Caspofungin`) مع فلتر `فطريات` مستقل.
- **إضافة المضادات يدوياً مع الحفظ الدائم في قاعدة البيانات (`apps/web/src/lib/labStoreTypes.ts`, `apps/web/src/lib/repos/settingsLicenseRepo.ts`, `apps/web/src/components/LabContext.tsx`, `apps/web/src/components/workstations/MicrobiologyModal.tsx`):**
  - إضافة حقل `customAntibiotics` الاختياري في `Settings.extendedJson` مع عملية ذرّية `customAntibioticOp` (`add`/`remove`) عبر `PATCH /api/settings` وتطبيع وتعقيم `normalizeCustomAntibiotics` دون أي تعديل على `schema.prisma` أو عقود الـ API.
  - إضافة لوحة «`+ إضافة مضاد يدوي`» داخل `MicrobiologyModal` (واختصار إضافة مباشرة عند عدم وجود نتائج بحث) لإدخال اسم المضاد، تركيز القرص اختيارياً، التصنيف، والنتيجة الأولية مع خيار «حفظ دائم في قائمة المختبر» مفعّلاً افتراضياً (ومزامنة عبر `SSE` لكافة أجهزة `LAN` + احتياطي محلي عند عدم صلاحية التعديل أو انقطاع الاتصال)، مع فلتر `المخصّصة` وإمكانية حذف المضاد المخصّص.
  - دعم تسلسل وفك تسلسل وطباعة المضادات المخصّصة بدون تركيز قرص (`Name: S [22.5mm]`) دون أقواس فارغة `()`.
- **الاختبارات والتحقق:** توسيع `tests/unit/specialFormsAndPrint.test.ts` (الفقرة `6e`) للتحقق من القائمة الموسّعة وتعقيم وتكرار المضادات المخصّصة وجولة الحفظ والطباعة، واجتياز `typecheck` (`0`) و`lint:boundaries` (`411/0`) و`test:domain` (`4/4`) و`test:unit` (`64/64`) و`build` (`40/40`).

### Batch 8 — Platform & Security Hardening: Windows NTFS ACLs/DPAPI, Print SSRF Firewall & Windows Sandbox, Signed UDP 41234 Discovery, Security Headers, Bounded Outbox PHI TTL & Signed `/api/verify` (`AUD-42, 44, 48, 88, 90, 91, 96, 127, 129`)

- **تقسية صلاحيات نظام الملفات NTFS وتشفير الأسرار بـ DPAPI (`apps/desktop/services/windowsAclHelper.js`, `apps/desktop/main.js`, `apps/desktop/installer.nsh`, `AUD-42`):**
  - إنشاء `windowsAclHelper.js` لتطبيق قوائم `icacls` بمعرّفات `SID` مستقلة عن لغة النظام (`*S-1-5-18` لـ `SYSTEM` و`*S-1-5-32-544` لـ `Administrators` مع المستخدم الحالي بعد تعقيمه) وإلغاء التوريث (`/inheritance:r`) على مجلد البيانات ومجلد `secrets` وملفات الأسرار عند إقلاع المضيف وداخل مثبّت `installer.nsh`، مع غلاف `DPAPI safeStorage` (`protectSecretWithDpapi` / `unprotectSecretWithDpapi` / `readOrMigrateDpapiSecretFile`) لتشفير الأسرار على القرص بمرونة كاملة.
- **جدار حماية SSRF للطباعة وصندوق رمل Windows في Chromium (`apps/desktop/services/electronPdfRenderer.js`, `apps/web/src/lib/{puppeteerLauncher,puppeteerPdfGenerator,puppeteerImageGenerator,htmlToImageRenderer}.ts`, `AUD-44`):**
  - تقييد `ElectronPdfRenderer` بقسم جلسة مؤقت معزول (`partition: 'temp:labryo-pdf-render'`) واعتراض كافة الطلبات عبر `webRequest.onBeforeRequest` و`will-navigate` و`will-redirect` باستخدام `isAllowedRenderRequestUrl` (السماح بـ `loopback`/`data:`/`blob:` وأصل المهمة الصامتة فقط وحظر `file://` وأي نطاق خارجي أو شبكي) مع ترويسة `Content-Security-Policy` صارمة (`script-src 'none'`) و`X-Content-Type-Options: nosniff`.
  - إزالة علمَي `--no-sandbox` و`--disable-setuid-sandbox` على `win32` في `puppeteerLauncher.ts` (إبقاؤهما فقط للبيئات غير الويندوز أو عند `LABRYO_PUPPETEER_NO_SANDBOX=1`)، وتعميم حارس `attachStrictPrintSsrfGuard` عبر كافة مسارات توليد PDF والصور (`puppeteerLauncher`, `puppeteerPdfGenerator`, `puppeteerImageGenerator`, `htmlToImageRenderer`).
- **توقيع اكتشاف الشبكة `UDP 41234` ومنع اختطاف العميل النحيف (`apps/desktop/services/udpBeaconAuth.js`, `apps/desktop/main.js`, `apps/desktop/services/lanClientSetupService.js`, `apps/web/src/lib/networkDeviceManager.ts`, `AUD-48`):**
  - إنشاء `udpBeaconAuth.js` لتوقيع استجابات الاكتشاف `UDP 41234` (بروتوكول `V2` بتحدي عشوائي `LABRYO_DISCOVER_V2:<challenge>` و`nonce` وطابع زمني وتوقيع `HMAC-SHA256` وبصمة `serverFingerprint` المشتقة من مفتاح الخادم)، مع كشف بصمة الخادم في `getServerStatus()` (`/api/network/status`) وحارس `canUpdateLanClientConfig` الذي يمنع التبديل الصامت لـ `serverId`/`serverFingerprint` في `lan-client.json` ما لم يصرح المستخدم بالتبديل اليدوي (`allowServerSwitch: true`).
- **ترويسات الأمان الخادمية، كوكي HTTPS الآمن، وتقييد جدار الحماية (`apps/web/src/middleware.ts`, `apps/web/src/lib/authSession.ts`, `apps/desktop/installer*.nsh`, `apps/desktop/services/windowsFirewallService.js`, `apps/web/src/app/api/network/shortcut/route.ts`, `AUD-88, 90`):**
  - إضافة الترويسات الأمنية الأربع في `middleware.ts` (`X-Content-Type-Options: nosniff`، `X-Frame-Options: SAMEORIGIN`، `Referrer-Policy: no-referrer`، `Permissions-Policy: camera=(), microphone=(), geolocation=()`).
  - تحديث `attachSessionCookie` و`clearSessionCookie` في `authSession.ts` لتفعيل علم `Secure` تلقائياً عند `HTTPS` أو `x-forwarded-proto: https` أو `LABRYO_COOKIE_SECURE=1`.
  - تعميم قيد `remoteip=localsubnet` على كافة أوامر `netsh advfirewall firewall add rule` المتبقية في المثبّتات وخدمة الجدار وواجهة الاختصارات.
- **احتفاظ محدود بوسائط PHI في صندوق الصادر (`apps/web/src/lib/outboxWorker.ts`, `AUD-91`):**
  - تقليص مهلة تنظيف الملفات اليتيمة `OUTBOX_MEDIA_ORPHAN_MAX_AGE_DAYS` من `30` يوماً إلى `2` يوم (`48` ساعة)، وإضافة `OUTBOX_FAILED_MEDIA_TTL_DAYS = 7` لحذف وسائط مهام `FAILED`/`DEAD_LETTER` الأقدم من 7 أيام مع الحفاظ على المهام الحديثة (`< 7d`) والمهام النشطة (`PENDING`/`PROCESSING`).
- **توقيع التحقق العام `/api/verify/[id]?t=` وحجب الفحوصات الحساسة (`apps/web/src/lib/{verifyToken,barcodeQr}.ts`, `apps/web/src/app/api/samples/[id]/print/route.ts`, `apps/web/src/app/api/verify/[id]/route.ts`, `apps/web/src/app/verify/[id]/page.tsx`, `AUD-127`):**
  - إنشاء `verifyToken.ts` لتوليد والتحقق الزمني الثابت من توقيع `HMAC-SHA256` (`24` خانة سداسية عشوائية من سر الخادم بلا تغيير على المخطط) وإدراجه تلقائياً في باركود `QR` (`?t=<sig>`).
  - إلزام كافة الاستعلامات الرقمية على `/api/verify/[id]` بتوقيع `?t=` صالح (منع تعداد أرقام العينات) ورفض أي توقيع مزوّر بـ `404`، وإخفاء أسماء الفحوصات الحساسة (`HIV`/`HCV`/`HBsAg`/`Syphilis`/`VDRL`/`bHCG`/`SFA`/فحوصات المخدرات) إلى `'Confidential Clinical Test'` مع حذف حقل `gender` وإرجاع `verified: true` و`signatureVerified` و`reportVersion`.
- **مواءمة `dbMode.ts` وإصلاح `packages/core/src/db/prisma.ts` (`AUD-96, 129`):**
  - توحيد `isSqlitePrimaryEnabled()` في `apps/web/src/lib/repos/dbMode.ts` مع `!isBuildPhase() && !isLegacyOrLanMode()`.
  - استبدال `$executeRawUnsafe` بـ `$queryRawUnsafe` في `packages/core/src/db/prisma.ts` وتوحيد `synchronous = FULL` و`foreign_keys = ON` و`busy_timeout = 10000` و`mmap_size = 0` على `win32`.
- **التحقق:** إضافة حزمة `tests/security/batch8_hardeningAndSsrf.test.ts` (`8/8`) واجتياز جميع المراحل التسع في `npm run verify` (`typecheck` `0`، `lint:boundaries` `411/0`، `test:domain` `4/4`، `test:unit` `64/64`، `test:security` `12/12`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `40/40` + Edge Middleware `29.4 kB`) دون أي مساس بمنطقة الترخيص أو أمان التحديثات أو ملفات `package.json`/`package-lock.json`/`next.config.js` المحمية.

### Batch 7B — Post-Print Immutability Lock, Formal Report Amendments (`SampleAmendment`), Frozen Demographic Snapshots & Schema `v153` FK Integrity (`AUD-31, 102, 123`)

- **ترقية المخطط إلى `v153` وإصلاح قيود المفاتيح الأجنبية (`apps/web/prisma/schema.prisma`, `apps/web/src/lib/{dbMigration,prisma,backupEngine,archiveEngine}.ts`, `tools/anonymize-db.mjs`, `AUD-31, 102`):**
  - إضافة الحقول الثمانية الاختيارية المتوافقة خلفياً إلى `Sample` (`printedAt`، `printCount`، `verifiedAt`، `verifiedById`، `reportVersion`، `lastAmendmentReason`، `patientAgeSnapshot`، `patientGenderSnapshot`)، وإضافة جدول `SampleAmendment` (`version`, `reason`, `previousSnapshotJson`, `changesJson`, `amendedById`, `amendedByName`, `createdAt`) مع فهرس `SampleAmendment_sampleId_version_idx`.
  - إصلاح `AUD-102`: إضافة قيود `FOREIGN KEY ... ON DELETE CASCADE` الفعلية على جدولَي `TestGroup` (`specialtyId -> Specialty.id`) و`ReferenceRange` (`testId -> TestCatalog.id`) في `prisma.ts` وبناء ترحيل `ensureV153FkConstraints` في `dbMigration.ts` لتنظيف أي صفوف يتيمة وإعادة بناء الجدولَين تلقائياً في القواعد القديمة عند الترقية إلى `v153`.
  - إدراج `SampleAmendment` في ترتيب النسخ والاستعادة الذرية (`backupEngine.ts`)، ودعم الأرشفة السنوية وقراءة التقارير المنقّحة المؤرشفة في `archiveEngine.ts`، وتعقيم `SampleAmendment` و`Sample.lastAmendmentReason`/`verifiedById` في `tools/anonymize-db.mjs`.
  - ترقية قاعدتَي البيانات المحليتَين (`apps/web/prisma/lab.db` و`apps/web/data/lab.db`) إلى `user_version = 153` مع `PRAGMA quick_check = ok` و`0` انتهاكات `foreign_key_check`.
- **قفل ما بعد الطباعة/الاعتماد ونظام المراجعة الرسمية (`apps/web/src/lib/repos/sampleRepo.ts`, `apps/web/src/lib/{safeApiError,rbacPolicy}.ts`, `apps/web/src/app/api/samples/[id]/{amend,mark-printed,mark-delivered}/route.ts`, `AUD-31, 123`):**
  - إضافة `SampleLockedError` (`HTTP 409 LOCKED_AFTER_PRINT`) و`isSampleClinicallyLocked` و`buildPatientDemographicsSnapshot` في `sampleRepo.ts` وربطها موحداً في `safeApiErrorResponse` لحظر أي تعديل سريري مباشر بعد الطباعة أو الاعتماد أو التسليم (حفظ نتائج، إضافة/حذف فحوصات، حذف/رفض العينة، خفض الحالة، أو تعديل ملاحظات العينة) مع الإبقاء التام على جواز تحصيل الديون/التسديدات المالية والانتقال للأمام نحو `VERIFIED`/`DELIVERED`.
  - إضافة 3 مسارات API محمية بـ `Default-Deny RBAC` في `rbacPolicy.ts` (ليرتفع الإجمالي إلى `124` مساراً): `POST /api/samples/[id]/amend` (حصري لـ `OWNER`/`PATHOLOGIST`، يفرض سبباً `>= 5` أحرف، يحفظ لقطة `previousSnapshotJson` الكاملة وفروقات `changesJson` في `SampleAmendment`، يزيد `reportVersion` ويكتب `AMEND` في `AuditLog`)، و`POST /api/samples/[id]/mark-printed` (يزيد `printCount` ويختم `printedAt` ويجمّد `patientAgeSnapshot`/`patientGenderSnapshot` عند أول طباعة)، و`POST /api/samples/[id]/mark-delivered` (يسجّل `DELIVERED`/`deliveredAt` و`REPORT_DELIVERED`).
- **شريط التقرير المنقّح واللقطات المجمدة وخطافات الطباعة وواتساب (`apps/web/src/app/api/samples/[id]/print/{PrintHeader,route}.ts`, `apps/web/src/lib/{printHelper,shareReportToWhatsApp}.ts`, `apps/web/src/app/api/whatsapp/send-result/route.ts`):**
  - عرض شريط بارز محمي من `XSS` (`AMENDED / REVISED REPORT (Rev #N) — Reason: ...`) تلقائياً على كل صفحة في كافة قوالب الطباعة الخمسة عند `reportVersion > 1` دون أي تغيير بايت واحد على التقارير الأصلية (`Rev #1`).
  - تجميد العمر والجنس المطبوعَين من `patientAgeSnapshot`/`patientGenderSnapshot` بحيث لا تتأثر التقارير التاريخية بأي تعديل لاحق على سجل المريض.
  - ربط الطباعة المباشرة (`printHelper.ts` مع `skipMarkPrinted=1` لمنع ازدواج العدّ) وإرسال واتساب (`shareReportToWhatsApp.ts` و`whatsapp/send-result/route.ts`) بمسارَي `/mark-printed` و`/mark-delivered` تلقائياً.
- **التحقق:** إضافة `tests/unit/batch7b_postPrintLockAndAmendments.test.ts` (`7/7`) وتحديث `batch1_clinicalSafety.test.ts` و`batch5b_smartArchivingAndScale.test.ts`، واجتياز كافة المراحل التسع (`typecheck` `0`، `lint:boundaries` `410/0`، `test:domain` `4/4`، `test:unit` `64/64`، `test:security` `11/11`، `test:acceptance` `1/1`، `test:upgrade` `5/5` بـ `0` انحراف عبر `v2.1.8..v2.5.3 -> v153`، `test:golden` `6/6`، `build` `40/40`).

### محرك الحسابات السريرية الموحد الشامل (`120+` معادلة عبر `12` تخصصاً طبياً + `112` فحصاً حسابياً جديداً)

- **محرك الحسابات السريرية النقي متعدد التمريرات (`packages/domain/src/{clinicalCalculations.ts,clinicalIntelligence.ts,catalogVersion.ts,index.ts}`):**
  - بناء المحرك التصريحي الموحد `computeAllDerivedTests` متعدّد التمريرات (حتى 3 تمريرات لحل السلاسل المتداخلة مثل `TP+ALB → Globulin → A/G` و`Iron+UIBC → TIBC → TSAT` و`Urea ↔ BUN → Osmolality → Osmolal Gap` و`AG → Albumin-Corrected AG → Delta Gap / Delta Ratio`) بـ `120+` معادلة معتمدة عبر `12` تخصصاً طبياً (الدهون والقلب، الكبد والتليّف، الكلى والإدرار، الشوارد والتوازن الحمضي والغازات، السكري والأيض، الدم والأنيميا والالتهاب، التخثر، الغدد والهرمونات والخصوبة، دلالات الأورام، المناعة وسوائل الجسم، السموم والأدوية والقياسات الجسدية).
  - دعم التحويل التلقائي للوحدات (`mg/dL ↔ mmol/L`، `µmol/L`، `g/dL ↔ g/L`، `µIU/mL ↔ pmol/L`، `PLT /µL → 10^9/L`)، وحماية القيم الأساسية ثنائية الاتجاه (`isBidirectionalProtected`) والتجاوز اليدوي (`isDirectOverride`)، ومنع المطابقات الخاطئة (عزل `Urine Creatinine` عن `eGFR` وعزل `t-mono` `Monospot` عن `MONO_PCT`)، وإضافة `'CHOLRATIO'` إلى `LIPID_CATALOG_CODES.TC_HDL_RATIO` وترقية `CATALOG_SYNC_VERSION` إلى `'2026-12-06-v255-calculated-tests'`.
- **توسيع كتالوج الفحوصات (`packages/data/src/catalog/{calculatedTestsCatalog.ts,catalogData.ts}`, `apps/web/src/lib/orderHelpers.ts`):**
  - إضافة `112` فحصاً حسابياً جديداً معتمداً ليصل إجمالي الدليل القياسي إلى `1,483` فحصاً (منها `168` فحصاً مفعّلاً بالمعادلات) بأقسام إنكليزية نظيفة وأسماء عربية ومديات مرجعية سريرية كاملة وسعر افتراضي `0` ومزامنة إلحاقية (`Append-Only`) دون المساس بصفوف المختبرات القائمة.
- **الربط الحي الموحّد في الشاشة الرئيسية `/` وسجل المرضى `/patients` والخادم والطباعة (`apps/web/src/components/common/FormulaHelperPopover.tsx`, `apps/web/src/widgets/unified-workspace/{model/types.ts,model/useUnifiedWorkspace.ts,ui/ResultsGridPanel.tsx,ui/UnifiedActionBar.tsx}`, `apps/web/src/app/patients/page.tsx`, `apps/web/src/lib/repos/sampleRepo.ts`, `apps/web/src/app/api/samples/[id]/print/{route.ts,PrintBody.ts}`):**
  - إنشاء المكوّن المشترك `FormulaHelperPopover.tsx` للحاسبة الفورية المدمجة في كلٍّ من الشاشة الرئيسية `/` وشاشة سجل المرضى `/patients` (و`/results`) لإدخال المعاملات المساعدة غير المخبرية (الطول، الوزن، `FiO2`، حالة انقطاع الطمث، `PT Control/ISI`، حجم البروستات...) أو عند غياب بعض المدخلات المخبرية، مع شارات `تلقائي`/`يدوي` وتصفير `formulaExtraInputs` عند تبديل المريض وإصلاح قفل `isDirectOverride` عند إعادة تحميل العينة.
  - توسيع `applyDerivedClinicalCalculations` و`applyResultsToInMemorySample` في `sampleRepo.ts` وإصلاح خطأ مطابقة السلسلة الفرعية `'indirect bilirubin'.includes('direct bilirubin')` مع تفعيل الاحتساب التلقائي الخادمي لجميع المعادلات والاحتياط الحي في `print/route.ts` و`PrintBody.ts`.
- **التحقق:** إضافة حزمة الاختبارات الشاملة `tests/unit/clinicalCalculationsEngine.test.ts` (`10/10` تشمل جميع التخصصات الـ `12` وسلاسل الاعتماد المتعددة والحفظ الحقيقي في SQLite وطباعة `PrintBody`) وتحديث `tests/unit/catalogSync.test.ts` و`tools/run_test_suite.mjs`، واجتياز كافة بوابات التحقق (`typecheck` `0`، `lint:boundaries` `410/0`، `test:domain` `4/4`، `test:unit` `64/64`، `test:security` `11/11`، `test:acceptance` `1/1`، `test:upgrade` `5/5` بـ `0` انحراف، `test:golden` `6/6`، `build` `40/40`).

### إعادة تصميم مصمم فورمة المختبر بنظام 50/50 الهادي مع التراجع والإعادة (`Simplified 50/50 Form Designer + Undo/Redo`)

- **واجهة 50/50 منظّمة ومبسّطة دون حذف أي خيار (`apps/web/src/components/workspace/PaperDesignerV2.tsx`, `apps/web/src/components/workspace/designer/{designerState,DesignerPrimitives,Step1TemplateColors,Step2LabIdentityLogo,Step3PaperTable,Step4SecurityReports}.tsx`, `apps/web/src/app/settings/page.tsx`):**
  - تحويل مصمم الفورمة إلى تخطيط مقسوم بالتساوي `50/50` (نصف أيمن للإعدادات + نصف أيسر لمعاينة حية مطابقة للطباعة 1:1 عبر `/api/templates/preview` مع وضع «الصفحة كاملة» الافتراضي و`ملء العرض` و`75%` و`100%` وأوضاع المحاكاة الستة شاملاً `CBC` والفورمة الجاهزة `letterhead` وتصدير `PDF` وأدلة الهوامش والليزر أبيض وأسود).
  - إعادة تنظيم 100% من الخيارات السابقة في 4 تبويبات أفقية مرقّمة (`1. القالب والألوان`، `2. المختبر والشعار`، `3. الورقة والجدول`، `4. الأمان والتقارير`) مع شريط بحث فوري عبر جميع الأقسام وإفصاح تدريجي عبر `<details>` للقسم المتقدم وإزالة التكرار السابق في لوحات الشعار والعلامة المائية والألوان، ودمج الخيارات السريرية الأربعة (`showPreviousResults`، `enableCbcDiagnosticReport`، `enableSfaDiagnosticReport`، `sfaReportTemplate`) من ترويسة `/settings` داخل الخطوة 4.
  - إضافة محرك تراجع وتقدم خطوة (`Undo` / `Redo` حتى `50` خطوة مع دمج السحب والكتابة المتقاربة واختصارات `Ctrl+Z` و`Ctrl+Y`/`Ctrl+Shift+Z`) وأزرار تصدير واستيراد التصميم كـ `JSON` وإعادة الضبط الآمنة.
- **التحقق:** اجتياز `typecheck` (`0`) و`lint:boundaries` (`410/0`) و`test:domain` (`4/4`) واختبارات المصمم والطباعة (`mainWorkspaceRedesign`, `phase2FrontendPerf` `7/7`, `step4_stateAndLanHandshake` `8/8`, `session7Modifications`, `reportDesignerFixes` عبر كافة القوالب الـ 39 في Chromium، `letterheadBlankFormExport`, `designerPreviewPrintParity`) وفحص عقود `designerState` وتجميع `next build` بنجاح (`✓ Compiled successfully`).

### محرك تلوين الفحوصات الكتابية والفورمات الجاهزة الموحّد (`Unified Qualitative & Ready-Made Forms Coloring`)

- **محرك التقييم النوعي الموحّد في طبقة المجال (`packages/domain/src/qualitativeEvaluation.ts`, `packages/domain/src/index.ts`):**
  - إنشاء مصدر حقيقة وحيد (`Single Source of Truth`) لتقييم الفحوصات الكتابية/النوعية بـ 5 سياسات تلوين لكل فحص (`AUTO`، `NEGATIVE_IS_NORMAL`، `POSITIVE_IS_NORMAL`، `NEUTRAL`، `CUSTOM` بثلاث قوائم: طبيعي/حدّي/غير طبيعي) تُحفظ دون أي تعديل على `schema.prisma` داخل `ReferenceRange.note` بوسم `[QUAL_RULE:{...}]` (محمي تلقائياً داخل `catalogRepo.ts` و`configLockSnapshot.ts`).
  - دعم الاستنتاج الذكي من نص `Normal Range` (بما فيه فحوصات التتر مثل `< 1:160` و`<= 1:80`)، والتمييز الدقيق على مستوى الحقول الفرعية (`IgG` مقابل `IgM`/`NS1 Ag` في فحوصات مثل `Rubella IgG/IgM`)، والتجاوز اليدوي الثلاثي للفني (`AUTO` / `ABNORMAL` / `NORMAL`) المحفوظ في `SampleTest.technicianNotes` بوسم `[FLAG:ABNORMAL]`/`[FLAG:NORMAL]` دون إظهاره على ورقة المريض.
- **توحيد الشاشة والطباعة وواتساب والحفظ الخادمي (`apps/web/src/lib/{qualitativeResultOptions,formatters}.ts`, `apps/web/src/components/common/QualitativeResultInput.tsx`, `apps/web/src/lib/repos/sampleRepo.ts`, `apps/web/src/app/api/samples/[id]/print/PrintBody.ts`):**
  - ربط `qualitativeResultOptions.ts` و`formatters.ts` (`evaluateClinicalResult` المستخدمة في `PrintBody.ts` و`/api/whatsapp/send-result`) و`executeSaveOrAmendResultsSql` في `sampleRepo.ts` بالمحرك الموحّد لضمان تطابق 100% بين الشاشة والطباعة وواتساب وعمود `isAbnormal` في قاعدة البيانات، مع دعم اللون الكهرماني الحدّي (`BORDERLINE`) وتقييم النتائج السابقة في عمود `Previous`.
- **إعدادات سياسات التلوين والتجاوز اليدوي (`apps/web/src/components/catalog/ReferenceRangesEditor.tsx`, `apps/web/src/widgets/unified-workspace/{model/types,model/useUnifiedWorkspace,lib/intakeAutoSave,ui/UnifiedActionBar,ui/ResultsGridPanel}.ts*`, `apps/web/src/app/patients/page.tsx`):**
  - إضافة منتقي سياسة تلوين الفحوصات الكتابية وحقول القيم المخصّصة (`CUSTOM`) وتحديث القوالب السريعة والمحاكي الحي في `ReferenceRangesEditor.tsx`.
  - إضافة زر التجاوز اليدوي الثلاثي (`⚐/⚑/●`) ومزامنة `technicianNotes` في شاشة الاستقبال الموحّدة `/` (شاملة الحفظ التلقائي `intakeAutoSave`) وفي شاشة `/patients`.
- **توحيد محركات التقييم والتجاوز اليدوي للفورمات الجاهزة (`apps/web/src/lib/{gueEvaluation,gseEvaluation,bodyFluidEvaluation}.ts`, `apps/web/src/components/UrineFormModal.tsx`, `apps/web/src/components/workstations/{GseModal,ClinicalFormWorkstationModal}.tsx`, `PrintBody.ts`):**
  - توسيع `gueEvaluation.ts` بدعم تجاوزات الحقول (`FLAGS:` داخل قيمة العينة بدون طباعتها) وإضافة أزرار التجاوز اليدوي في معاينة `UrineFormModal.tsx`.
  - إنشاء `gseEvaluation.ts` لحل الفجوة بين المعاينة والطباعة في فحص الخروج العام (`G.S.E`) وربطه في `GseModal.tsx` و`PrintBody.ts` مع دعم `FLAGS:` والتجاوز اليدوي لكل حقل.
  - إنشاء `bodyFluidEvaluation.ts` للتقييم السياقي لسوائل الجسم (`CSF` مقابل `Pleural`/`Ascitic`/`Synovial`) وقسم الطفيليات في `Blood Film` مع دعم `_fieldFlags` في `ClinicalFormWorkstationModal.tsx` و`PrintBody.ts`.
- **التحقق:** إضافة حزمة اختبارات `tests/unit/qualitativeAndFormsColoring.test.ts` (`5/5`) واجتياز `qualitativeResultOptions` (`6/6`) و`specialFormsAndPrint` (`7/7`) و`rangeClassification` (`9/9`) و`intakeAutoSave` و`test:domain` (`4/4`) و`test:golden` (`6/6`) بـ `0` أخطاء أنواع و`0` انتهاكات حدود في كافة ملفات النطاق.

### Batch 7A — Atomic Transactions, TOCTOU Serialization, Immutable Accounting Reversals, Soft-Disable & Deleted Archive Recycle Bin (`AUD-20, 56, 57, 58, 59, 60, 62, 97, 98, 99, 103`)

- **ذرية المعاملات وإدخال الملخصات و`AuditLog` وتقييد المهل (`apps/web/src/lib/{dbMigration,configLockSnapshot,authSession}.ts`, `apps/web/src/lib/repos/{catalogRepo,financialRepo,doctorCommissionRepo,inventoryRepo,inventoryStaffRepo,deviceRepo,patientRepo,sampleRepo,tubeRepo}.ts`, `apps/web/src/app/api/samples/[id]/{results,tests}/route.ts`, `AUD-56, 57, 58, 59, 60, 97, 98, 99`):**
  - استخراج `recomputeDailyFinancialSummariesInTx` و`recomputeDailyTestUsageSummariesInTx` في `dbMigration.ts` وتعميم `SQLITE_TX_OPTIONS` (`maxWait: 10000, timeout: 15000`) و`BULK_CATALOG_TX_OPTIONS` (`60000ms`) على 100% من استدعاءات `client.$transaction` في جميع المستودعات مع إدخال تحديثات الملخصات و`AuditLog` داخل نفس المعاملة الذرية.
  - تحويل `convertAllTestPricesSql` و`resetAllTestPricesToDefaultSql` في `catalogRepo.ts` لتنفيذ تحديث الأسعار الجماعي وتحديث `Settings.currency` وسجل التدقيق في معاملة ذرية واحدة بمهلة `60s`، ولف إصلاح `ReferenceRange` في `configLockSnapshot.ts` بـ `$transaction`.
  - إنهاء سباق `TOCTOU` في `settleAllDebtorSql` (`financialRepo.ts`) بقفل كتابة SQLite فوري وحساب الرصيد وتوزيع السداد على العينات (`DebtRecord` مرتبط بـ `sampleId` لمنع الازدواج المحاسبي) وإصدار السند وتحديث الملخص والتدقيق داخل معاملة واحدة.
  - توحيد عمليات `Staff` + `SystemKV PIN` + إبطال الجلسات (`revokeAllSessionsForUserSql(id, tx)`) + `AuditLog` في معاملة واحدة بـ `inventoryStaffRepo.ts`؛ ودمج `targetStatus` داخل `saveSampleResultsSql` و`syncSampleTubesInTx` داخل `addSampleTestsSql`/`removeSampleTestSql` وإنشاء `DebtRecord` تلقائياً لوضع `DEBT` واسترداد الكواشف والقيود العكسية ذرياً في `deleteSampleSql`/`deletePatientSql`.
- **إلغاء الحذف المدمّر (`ON DELETE CASCADE`) واعتماد القيود العكسية غير القابلة للحذف (`AUD-20, 103`):**
  - تحويل `deleteInventoryItemSql` و`deleteDoctorSql` و`deleteStaffMemberSql` و`deleteDeviceSql` إلى تعطيل ناعم (`isActive = false` / `active = false`) مع توثيق `AuditLog` وحفظ 100% من `InventoryLot`/`InventoryTransaction`/`TestReagentRecipe`/`DeviceTestMapping`/إحالات الأطباء وجلسات التدقيق.
  - استبدال حذف/تعديل `FinancialTransaction` في `deleteExpenseSql` و`deleteDoctorCommissionPayoutSql` و`updateSampleSql`/`removeSampleTestSql`/`deleteSampleSql`/`deletePatientSql` بإصدار قيود عكسية غير قابلة للحذف (`EXPENSE_VOID`/`COMMISSION_VOID`/`REFUND`) برقم سند رتيب `voucherNumber` وصافي دقيق في `DailyFinancialSummary` وتقارير العمولات والدفتر اليومي؛ وتحويل حذف أي `SampleTest` يحمل نتيجة أو معتمد إلى `status = 'CANCELLED'` لحفظ القيمة الجنائية.
- **سلة المحذوفات والاستعادة الفورية للمالك (`apps/web/src/lib/repos/deletedArchiveRepo.ts`, `apps/web/src/app/api/archive/{deleted,restore}/route.ts`, `apps/web/src/lib/rbacPolicy.ts`, `apps/web/src/components/settings/{DeletedArchivePanel,SystemSettingsView}.tsx`, `AUD-62`):**
  - إنشاء مسارَي `GET /api/archive/deleted` و`POST /api/archive/restore` بصلاحية `OWNER` فقط (مسجّلَين في `rbacPolicy.ts` ليصل الإجمالي إلى `121` مساراً) مع استعادة ذرية للمرضى والعينات (إعادة تقييد إيراد العينات المستعادة وتحديث `DailyFinancialSummary`/`DailyTestUsageSummary`/`patient_fts`/`AuditLog`) والأصناف المخزنية والأطباء والموظفين والأجهزة، وعرض لوحة «سلة المحذوفات والاستعادة الفورية» في تبويب النسخ الاحتياطي بالإعدادات دون المساس بالترخيص.
- **التحقق:** إضافة `tests/unit/batch7a_transactionsAndArchive.test.ts` (`7/7` شاملاً سباق `TOCTOU` ثلاثي متزامن، صمود `CASCADE`، القيود العكسية، الاستعادة الذرية، وسلامة سلسلة `AuditLog`) وتحديث `receivedAmountAndDebtAdjustment.test.ts` و`win7HostnameCompat.test.ts`، واجتياز `npm run verify` كاملاً (`typecheck` `0`، `lint:boundaries` `395/0`، `test:domain` `4/4`، `test:unit` `61/61`، `test:security` `11/11`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `40/40`).

- **حل قيود جدار الحماية متعددة الراوترات (`RFC 1918`) والتشافي الذاتي وكشف برامج الحماية الخارجية (`apps/desktop/services/windowsFirewallService.js`, `apps/web/src/lib/firewallDiagnostics.ts`, `apps/desktop/{main.js,preload.js,installer.nsh,installer-legacy.nsh,installer-lan-client.nsh}`, `apps/desktop/electron-builder-lan-client*.json`, `apps/web/src/app/api/network/{diagnostics,shortcut}/route.ts`, `apps/web/src/components/network/NetworkSettingsPanel.tsx`):**
  - توسيع قواعد الشبكة الداخلية لتغطي كامل نطاقات الشبكات المحلية الخاصة القياسية (`192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet`) عبر ملفات التعريف `private,public,domain` مع إضافة قاعدة بمسار البرنامج التنفيذي نفسه للسماح بالربط عبر الراوترات المتعددة والمقوّيات مع إبقاء الإنترنت العام مغلقاً.
  - إضافة الفحص والتشافي التلقائي الصامت عند إقلاع السيرفر (`ensureHostFirewallSelfHealed`) وقناتَي `IPC` محميتين بـ `loopback` (`firewall:get-status`, `firewall:repair-now`) للتفعيل بضغطة واحدة من داخل `NetworkSettingsPanel.tsx` حتى على النسخ المحمولة (`Portable`)، وضبط `perMachine: true` في مثبّت العميل النحيف (`66.52 MB`) لتطبيق قاعدة `UDP 41234` فعلياً عند التثبيت، وتوسيع المسح الشامل ليشمل بادئات الراوتر الأب الشائعة.
  - إضافة كاشف تلقائي لجدران الحماية الخارجية المسجّلة في `SecurityCenter2` (`ESET`, `Kaspersky`, `Bitdefender`, `Norton`, `Avast`, `McAfee`) يعرض إرشاداً عربياً مخصّصاً باسم البرنامج الفعلي في لوحة الشبكة، وعزل مسارات `thinClientLocator.ts` عن متتبّع `@vercel/nft` في البناء المستقل.
  - اجتياز `typecheck` (`0`) و`lint:boundaries` (`395/0`) و`lanThinClient` (`8/8`) و`lanConnectAndPwa` و`desktopResilienceAndUpdater` و`phase2DesktopPackagingAndPdf` و`build:next` (`40/40`) وإعادة بناء `Labryo.LIMS.Client.Setup.2.5.4.exe` (`66.52 MB`).

- **إصلاح خطأَي استعلام الجلسات وسجل التدقيق في مستودعَي الكادر والمرضى (`apps/web/src/lib/repos/inventoryStaffRepo.ts`, `apps/web/src/lib/repos/patientRepo.ts`):**
  - استبدال `tx.session.deleteMany({ where: { staffId: ... } })` في `updateStaffMemberSql` و`deleteStaffMemberSql` باستعلام إبطال الجلسات المطابق لمخطط `Session` (`tx.session.updateMany({ where: { userId: ..., revokedAt: null }, data: { revokedAt: new Date() } })`) لإصلاح خطأ `TS2353` والحفاظ على أثر الإبطال `revokedAt` ذرياً داخل المعاملة.
  - إعادة استيراد `recordAuditLogSql` من `./auditRepo` في `patientRepo.ts` لإصلاح `ReferenceError: recordAuditLogSql is not defined` داخل `createPatientSql`.
  - اجتياز `lint:boundaries` (`394/0`) و`specialFormsAndPrint` (`7/7`) و`batch1_clinicalSafety` (`12/12`) و`phase2_auth_rbac` (`9/9`) بـ `0` أخطاء أنواع في كلا الملفين.

- **إضافة خيار الوضع اليدوي (بدون جهاز / منول) في فحص `AMH` وإخفاء الإشارة للجهاز في التقرير (`apps/web/src/components/workstations/AmhFormModal.tsx`, `apps/web/src/app/api/samples/[id]/print/PrintBody.ts`, `tests/unit/specialFormsAndPrint.test.ts`):**
  - إضافة مفتاح تبديل مباشر (`بجهاز` / `منول (بدون جهاز)`) وخيار مطابق في القائمة المنسدلة داخل `AmhFormModal.tsx` مع دوال `AMH_MANUAL_METHOD` و`isAmhManualMethod` و`formatAmhReportHeading` و`serializeAmhAnalysis` و`parseAmhAnalysis` للحفظ بصيغة `METHOD: MANUAL` واستعادتها بدقة عند إعادة فتح الفورمة.
  - تحديث المعاينة الحية في `AmhFormModal.tsx` وقالب طباعة فحص `AMH` في `PrintBody.ts` بحيث يظهر العنوان `Anti-Mullerian Hormone` فقط دون عبارة `by <الجهاز>` عند اختيار الوضع اليدوي أو عند خلو `METHOD:`، مع الإبقاء التام على عرض اسم الجهاز عند اختيار أي جهاز من القائمة.
  - إضافة القسم السابع من اختبارات الوحدة في `tests/unit/specialFormsAndPrint.test.ts` للتحقق من التحويل والاستعادة والطباعة في الوضعين (يدوي وجهاز)، واجتياز `lint:boundaries` (`390/0`) و`specialFormsAndPrint` (`7/7`) و`test:domain` (`4/4`) و`test:golden` (`6/6`).

- **إزالة تكرار العمر والجنس في بطاقة بيانات المريض المضغوطة (`apps/web/src/app/api/samples/[id]/print/PrintHeader.ts`, `tests/unit/designerPreviewPrintParity.test.ts`):**
  - تعديل تخطيط بطاقة المريض «مضغوط سطرين» (`patientLayout: 'compact'`) في `renderPatientMetaBox` للإبقاء على `({age} / {sex})` بجانب اسم المريض في السطر الأول فقط وحذف تكرار `| Age / Sex: ...` من السطر الثاني، مع إضافة `gap: 10px` و`min-width: 0` و`white-space: nowrap` لمعرّف العينة لمنع تداخل النصوص مع التاريخ والباركود.
  - إضافة اختبار انحدار في `tests/unit/designerPreviewPrintParity.test.ts` واجتياز `typecheck` (`0`) و`lint:boundaries` (`390/0`) و`test:domain` (`4/4`) و`designerPreviewPrintParity` و`test:golden` (`6/6`) و`npm run build`.

### Electron Thin Client (`LAN_CLIENT`) — تطبيق سطح مكتب نحيف للحواسيب الفرعية بدون متصفح + اكتشاف تلقائي + طباعة صامتة

- **خدمة الاكتشاف وواجهة الربط العربية (`apps/desktop/services/lanClientSetupService.js`, `apps/desktop/services/lanClientSetup.html`):**
  - إضافة كاشف علامة العميل النحيف `detectThinClientBuildMarker` (`resources/lan-client-mode.json` أو `--lan-client`/`--thin-client` أو `LABRYO_THIN_CLIENT=1`)، ومُطبّع عناوين الخادم `normalizeUserServerInput` (دعم IP مباشر وتحويل الأرقام العربية والفارسية ورفض البروتوكولات غير `http/https`).
  - بناء `scanLanServers` + `pickAutoConnectServer` لاكتشاف جميع خوادم Labryo على الشبكة المحلية عبر `UDP 41234` + `mDNS` + مسح `/24` الاحتياطي، مع اتصال فوري تلقائي عند وجود خادم واحد ومطابقة `serverId` بعد تغيّر الـ IP، وشاشة اختيار عربية مستقلة بـ `CSP` صارمة عند تعدد الخوادم أو الحاجة لإدخال IP يدوي.
  - فرض حراسة `Fail-Closed` على قنوات العميل (`isAllowedLanClientSetupSender`) تحصر استدعاء `lan-client:*` بملف `lanClientSetup.html` المحلي أو أصل السيرفر المقترن فقط.
- **ربط وضع العميل النحيف في `Electron` (`apps/desktop/main.js`, `apps/desktop/preload.js`):**
  - دمج شاشة الربط والاكتشاف التلقائي في مسار إقلاع `LAN_CLIENT` وحالات فقد الاتصال (`did-fail-load` و`server:retry-now`) مع إبقاء الطباعة الصامتة (`executeSilentPrint`) وتكيّف الشاشات (`displayScaleHelper`) فعّالة بالكامل.
  - إضافة بند `🌐 البحث / تغيير خادم المختبر...` في قائمة شريط النظام (`Tray`)، وعزل التشغيل التلقائي للعميل عبر `LoginItem` دون المساس بمهمة السيرفر `LabryoLIMSAutoStart`، ومنع تشغيل `updateService` السحابي للسيرفر على حزمة العميل النحيف (`isThinClientBuild`).
- **بنية البناء والتوزيع المحلي بدون إنترنت (`apps/desktop/{electron-builder-lan-client.json,electron-builder-lan-client-win7.json,installer-lan-client.nsh}`, `tools/build-lan-client-installer.js`, `apps/web/src/app/api/network/shortcut/{thinClientLocator.ts,route.ts}`, `apps/web/src/app/connect/page.tsx`, `apps/web/src/components/network/NetworkSettingsPanel.tsx`, `.gitignore`):**
  - إنشاء إعدادات بناء مستقلة للعميل النحيف (`Win 10/11 x64` و`Win 7/8 x64/ia32`) بـ `appId` مستقل (`com.labryo.lims.client`) و`extraMetadata: { name: "@lab-manager/client", productName: "Labryo LIMS Client" }` لعزل مجلد `userData` وقفل النسخة الوحيدة عن السيرفر الرئيسي، وبلا `engine/` أو `Next.js` أو `Prisma` أو `SQLite` أو `Baileys`، وبوابة تحقق صارمة `verifyThinClientOutput` (شاملة فحص `app.asar/package.json`) أنتجت مثبّت `Labryo.LIMS.Client.Setup.2.5.4.exe` بحجم `66.53 MB`.
  - تسريع الاكتشاف التلقائي عبر `UDP 41234` بدون حجب على `mDNS (.local)` البطيء، وتفضيل عنوان الـ `LAN` الفيزيائي للراوتر (`192.168.x.x`/`10.x.x.x` و`status.lanUrl`) على كروت `WSL`/`Hyper-V` الافتراضية (`172.16-31.x.x`) مع حساب `Directed Broadcast` الحقيقي من `netmask` وحماية GPU التلقائية (`gpu-safe-mode.flag`).
  - إضافة `format=thin_client_status` و`format=thin_client` (بث متدفق `Readable.toWeb`) في `/api/network/shortcut` وتحديث `/connect` و`NetworkSettingsPanel.tsx` لإتاحة تحميل التطبيق النحيف مباشرة على الشبكة المحلية مع التمييز البصري عند فتح `/connect` من داخل العميل النحيف.
- **التحقق والاختبار الحي:** إضافة `tests/unit/lanThinClient.test.ts` (`7/7`)، واجتياز جميع بوابات التحقق (`typecheck` `0`، `lint:boundaries` `390/0`، `test:domain` `4/4`، `test:unit` `60/60`، `test:security` `11/11`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `40/40`)، واجتياز التشغيل الميداني الحي لـ `LabryoClient.exe` مقابل خادم شغّال (`3.4s` أول إقلاع واكتشاف `UDP` تلقائي، و`1.5s` في التشغيل اليومي بـ `0` أخطاء).

### Batch 6 — 24/7 Unattended Stability, Windows Auto-Start, System Tray, Chromium Zero-Zombie Recovery, Baghdad Timezone & SSE/Diagnostics Hardening (`AUD-21, 22, 26, 63, 64, 65, 67, 68, 70, 93, 104, 105, 106, 107, 108, 130, 131`)

- **حراسة الأخطاء العامة في `Next.js` وتغليف كافة المسارات المكشوفة (`apps/web/src/lib/processErrorHandlers.ts`, `apps/web/src/instrumentation.ts`, `apps/web/src/app/{error,global-error}.tsx`, `apps/web/src/lib/prisma.ts`, `apps/desktop/services/win7NodeCompat.js`, و12 مسار `API`, `AUD-26`):**
  - تسجيل `process.on('unhandledRejection')` و`process.on('uncaughtExceptionMonitor')` بشكل متكرّر آمن في خادم `Next.js` وطبقة التحميل المسبق لمنع سقوط السيرفر بسبب أي `Promise` مرفوض عابر دون لمس `next.config.js`.
  - إضافة واجهتَي استعادة عربيتَين (`error.tsx` و`global-error.tsx`) بأزرار «إعادة المحاولة» و«الصفحة الرئيسية» و«التشخيص والاسترداد»، وتغليف جميع المسارات الـ `12` المتبقية (`verify/[id]`, `catalog/tests`, `barcode/test-label`, `devices/agent-code`, `samples/[id]/receipt`, `doctors`, `doctors/[id]`, `settings`, `specialties`, `tests/panels`, `tests/panels/[id]`, `tests/[id]`) بـ `try/catch` + `safeApiErrorResponse`.
- **الاستمرارية 24/7 بعد انقطاع الكهرباء و`System Tray` و`Task Scheduler` وتدوير السجل الحي والـ `Watchdog` (`apps/desktop/services/{windowsAutostartService,rotatingLogStream,deviceBridgeService}.js`, `apps/desktop/{main.js,preload.js,installer.nsh}`, `apps/web/src/components/network/NetworkSettingsPanel.tsx`, `apps/web/src/app/api/network/status/route.ts`, `ecosystem.config.js`, `Run_Desktop_App.bat`, `start-lab.*`, `AUD-21, 22, 63, 64, 65, 104, 105, 106, 108`):**
  - إنشاء `windowsAutostartService.js` ودمجه في `installer.nsh` و`main.js`/`preload.js` (`autostart:get-status`/`autostart:set-enabled`) لتسجيل مهمة `Windows Task Scheduler` (`LabryoLIMSAutoStart`: `BootTrigger` بتأخير `PT30S` + `LogonTrigger` + استرداد تلقائي `PT1M × 999` + تشغيل على البطارية/UPS + `IgnoreNew`) وإزالة السطر القسري `configureAutoLaunch(false)` وحذف اختصار `.url` المكسور من إعدادات الشبكة.
  - تفعيل `createTray()` وتعديل زر الإغلاق `X` (`mainWindow.on('close')`) ليصغّر النافذة إلى شريط النظام مع إبقاء خادم الـ `LAN` وجسر الأجهزة شغّالَين `24/7`، مع حوار تأكيد عربي صريح قبل «إيقاف الخادم والخروج الكامل».
  - إنشاء `RotatingFileStream` لـ `engine.log` (تدوير حي عند `5 MB` بحد `3` ملفات وإغلاق مقبض الملف حتماً عند الخروج/الإيقاف لمنع قفل ويندوز).
  - تطبيق تراجع أسي في الـ `Watchdog` وحلقة الاستعادة (`5s -> 15s -> 30s -> 60s` بسقف `5` محاولات كل `10` دقائق ثم حوار تشخيص عربي، وعدم إعادة تحميل الصفحات الحية قسرياً)، ومراقبة `deviceBridgeService` و`ElectronPdfRenderer`، ووضع سقف `3` انهيارات لـ `render-process-gone` قبل تفعيل `gpu-safe-mode.flag`.
  - تقييد `freePortIfOccupied` بحالة `LISTENING` وهوية عملية `node`/`electron`/`Labryo` فقط، وإضافة إعادة محاولة بتراجع أسي لربط `UDP:41234` و`TCP:5000` وعدم تعيين `isRunning = true` عند `EADDRINUSE`، وإضافة `socket.setTimeout` للاتصالات الصادرة ومهلة `120s` لـ `printWin`، وتنظيف `ecosystem.config.js` (`instances: 1, exec_mode: 'fork'`) و`Run_Desktop_App.bat` (إزالة `--no-sandbox`) و`start-lab.*`.
- **تعافي `Chromium`/`Puppeteer` بضمان صفر عمليات يتيمة وتوقيت بغداد وسد تسرب `SSE` وتنقيح `Zero-PHI` والأوفلاين (`apps/web/src/lib/{puppeteerLauncher,puppeteerPdfGenerator,puppeteerImageGenerator,htmlToImageRenderer,formatters,networkDeviceManager,whatsappWebEngine}.ts`, `apps/web/src/app/api/{internal/shutdown,network/events,samples/[id]/receipt,samples/[id]/print,templates/blank/print,templates/preview}/route.ts`, `apps/desktop/services/diagnosticsService.js`, `DesktopRecoveryAndDiagnosticsPanel.tsx`, `RemoteSupportModal.tsx`, `financials/page.tsx`, `ClinicalAgeInput.tsx`, `useUnifiedWorkspace.ts`, `MindrayBc30Simulator.tsx`, `PrintHeader.ts`, `ReportFooterBuilder.ts`, `showcase/page.tsx`, `AUD-67, 68, 70, 93, 107, 108, 130, 131`):**
  - إلزام مولّدات PDF والصور بـ `withPooledPage()` وإعادة محاولة تلقائية لـ `ElectronPdfRenderer` وتعافٍ ذاتي عند انهيار `newPage()`، ورفع مهلة `closeSharedBrowser()` في `/api/internal/shutdown` إلى `2000ms` (مع `SIGKILL`/`taskkill` وربط `SIGINT`/`SIGTERM`/`exit`) واستدعاء `waEngine.shutdown()` الكامل.
  - إضافة `toLocalDayString()` في `formatters.ts` وإزالة `.toISOString().slice(0,10)` / `.split('T')[0]` في المصروفات والعمر والوصل والمحاكي لتفادي انزياح ما بعد منتصف الليل بتوقيت بغداد (`UTC+3`).
  - سد تسرب `SSE` عبر استدعاء وحذف `sseClosers` عند الخطأ، وإضافة `cancel()` في `ReadableStream`، وسقف `64` عميلاً، وتقليم دوري للـ `Maps` كل `5` دقائق.
  - توسيع تنقيح `Zero-PHI` وبوابة `assertZeroPhiBundle` في `diagnosticsService.js` لتشمل `ls1.*` و`ldv1.*` والهواتف العراقية المجرّدة `9647XXXXXXXXX` وكافة أسرار البيئة، وعرض بطاقة إرشادية واضحة لمستخدمي `LAN` في `DesktopRecoveryAndDiagnosticsPanel.tsx`، وإزالة الرقم الوهمي من `RemoteSupportModal.tsx` وتخفيض سجلات انقطاع الإنترنت في `whatsappWebEngine.ts` وجعل السنة في القوالب ديناميكية.
- **التحقق:** إضافة حزمة الاختبارات `tests/unit/batch6_reliabilityAndChromium.test.ts` (`9/9` شاملاً الاختبارَين الميدانيَين `5` و`6`) وتحديث `phase2DesktopPackagingAndPdf.test.ts` و`desktopRecoveryAndDiagnostics.test.ts`، واجتياز كافة مراحل التحقق (`typecheck` `0`، `lint:boundaries` `389/0`، `test:domain` `4/4`، `test:unit` `59/59`، `test:security` `11/11`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `40/40`).

### Batch 5B — Schema Migration (`v152`), Smart Tiered Annual Archiving (`archive_YYYY.db`), Pre-Aggregated Analytics, Dedicated `SampleHistogram` & Index Optimization (`AUD-26, 31, 66, 74, 75, 117, 120, 122`)

- **ترحيل المخطط الإضافي (`SCALE_SCHEMA_VERSION = 152`) وتحسين الفهارس والضغط التزايدي (`apps/web/prisma/schema.prisma`, `apps/web/src/lib/{dbMigration,prisma,backupEngine,retention}.ts`, `tools/anonymize-db.mjs`, `AUD-26, 31, 66, 117, 120, 122`):**
  - إضافة 3 نماذج جديدة: `DailyTestUsageSummary(day, testId, count, totalRevenue, totalCost)`، `SampleHistogram(sampleId, payloadJson, createdAt, updatedAt)` بعلاقة `1:1` مع `Sample`، و`PatientArchiveIndex(id, patientId, sampleId, sampleNumber, archiveYear, sampleDate, testsCount, summaryPreview, archivedAt)` بعلاقة `1:N` مع `Patient`.
  - إضافة `8` فهارس مفقودة (شاملاً الفهرس الجزئي `FinancialTransaction_doctor_commission_idx` لعمولات الأطباء وفهارس `Patient`/`Sample`/`InventoryTransaction`/`AuditLog`/`OutboxJob`) وإسقاط `6` فهارس مكرّرة (`Patient_name_idx`، `Patient_isDeleted_createdAt_idx`، `Sample_isDeleted_remainingAmount_idx`، `SampleTest_sampleId_idx`، `FinancialTransaction_type_createdAt_idx`، `FinancialTransaction_paymentMethod_idx`) لتقليل تضخم الإدراج والكتابة على القرص.
  - تفعيل `PRAGMA auto_vacuum = INCREMENTAL` في `prisma.ts` مع `PRAGMA incremental_vacuum(500)` وتقليم `SampleHistogram` الأقدم من `365` يوماً في `retention.ts`، وتحديث `RESTORE_DELETE_ORDER`/`RESTORE_INSERT_ORDER` في `backupEngine.ts` (جميع الـ `36` جدولاً) وتطهير `SampleHistogram`/`PatientArchiveIndex` في `tools/anonymize-db.mjs`.
  - الترحيل التلقائي لمرة واحدة (`SystemKV['migration:v152']`) لمنحنيات `CBC` القائمة من `SystemKV` إلى `SampleHistogram` وتعبئة `DailyTestUsageSummary` مع الحفاظ على ملخصات السنوات المؤرشفة، وترقية القاعدتين المحليتين `apps/web/prisma/lab.db` و`apps/web/data/lab.db` إلى `user_version = 152` (`auto_vacuum = 2`, `quick_check = ok`, `fk_violations = 0`).
- **الأداء فائق السرعة لربحية التحاليل ونقل منحنيات `CBC` (`apps/web/src/lib/repos/{sampleRepo,financialRepo,deviceRepo}.ts`, `AUD-26, 74`):**
  - تحديث `createSampleSql` (`incrementDailyTestUsageInTx`) وعمليات تعديل/حذف/رفض العينات (`recomputeDailyTestUsageSummaries`) لتحديث `DailyTestUsageSummary` باستمرار، وتوجيه `getTestProfitabilitySql` لاستخدام جدول الملخص اليومي (`< 5ms` حتى عبر 10 سنوات شاملاً العينات المؤرشفة).
  - نقل حفظ وقراءة منحنيات `CBC` في `deviceRepo.ts` إلى جدول `SampleHistogram` (مع حذف أي مفتاح قديم في `SystemKV` وتوافق خلفي للقراءة).
- **محرك الأرشفة السنوية الذكية `Smart Tiered Annual Archiving` (`apps/web/src/lib/archiveEngine.ts`, `apps/web/src/app/api/{archive/status,archive/run,patients/[id]/archived-samples,samples/[id]/print}/route.ts`, `apps/web/src/lib/rbacPolicy.ts`, `AUD-26, 31`):**
  - بناء `archiveEngine.ts` بالكامل فوق `PrismaClient` (بدون `node:sqlite` لضمان التوافق التام مع `Win7 x64 Node 18` و`Electron 30 Node 20` و`Node 24 CI`).
  - إبقاء 100% من `Patient` وفهرس `patient_fts` والعينات غير المسدّدة أو المفتوحة (`remainingAmount > 0` أو غير منتهية) والديون (`Debtor`/`DebtRecord`) وملخصات `DailyFinancialSummary`/`DailyTestUsageSummary` حية في `lab.db` للأبد.
  - أرشفة العينات المسدّدة الأقدم من عام إلى ملفات مستقلة `archives/archive_YYYY.db` ببروتوكول آمن ضد انقطاع الكهرباء: التحقق من المساحة الحرة وأخذ نسخة وقائية `.labbak` -> القراءة من `getReadOnlyPrisma()` -> الكتابة إلى `archive_YYYY.db.tmp` -> فحص `PRAGMA integrity_check === 'ok'` وتطابق عدّادات الصفوف بدقة -> حساب `SHA-256` متدفق و`fsyncSync` وإعادة التسمية الذرية + `.sha256.json` ونسخ مرآتي إلى `secondaryBackupDir/archives/` -> تسجيل `PatientArchiveIndex` ثم تقليم الصفوف المؤرشفة على دفعات + `incremental_vacuum(1000)` وتوثيق `ARCHIVE` في `AuditLog`.
  - إضافة مسارات `GET /api/patients/[id]/archived-samples` (`ALL_STAFF`) و`GET /api/archive/status` (`OWNER_ONLY`) و`POST /api/archive/run` (`OWNER_ONLY`) وتسجيلها في سياسة `RBAC` المركزية (`119` مساراً)، وتفعيل الاسترجاع والطباعة الفورية الشفافة للعينات المؤرشفة (بما فيها منحنيات `CBC`) في `/api/samples/[id]/print` عبر مسبح عملاء قراءة `LRU` بحد أقصى `4` ملفات وإغلاق نظيف في `shutdownDbCleanly()`.
- **التحقق:** إضافة حزمة الاختبارات `tests/unit/batch5b_smartArchivingAndScale.test.ts` (`8/8`) وتحديث `tests/unit/phase3DevicesWorkbench.test.ts` (`5/5`)، واجتياز `npm run verify` كاملاً (`typecheck` `0`، `lint:boundaries` `385/0`، `test:domain` `4/4`، `test:unit` `58/58`، `test:security` `11/11`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `40/40`).

### Batch 5A — 5–10 Year Scale Query Performance, Dedicated Read-Only SQLite Pool & Expanded Retention (`AUD-27, 28, 29, 66, 74..79, 98, 116, 118, 119, 121, 122`)

- **قناة قراءة SQLite مستقلة ومخطّط استعلامات محصّن (`apps/web/src/lib/prisma.ts`, `apps/web/src/lib/repos/dbMode.ts`, `AUD-27, 28, 66, 122`):**
  - إنشاء `getReadOnlyPrisma()` و`ensureReadOnlyDbReady()` باتصال قراءة منفصل مقيّد بـ `PRAGMA query_only = ON` و`busy_timeout = 15000` و`cache_size = -32000` و`mmap_size = 0` على ويندوز وإغلاق نظيف في `shutdownDbCleanly()`، بحيث لا تحجب تقارير لوحة التحكم والديون والربحية أي عملية كتابة للاستقبال أو النتائج.
  - تخفيض `PRAGMA analysis_limit` إلى `400` وتشغيل `PRAGMA optimize` تلقائياً عند الإغلاق النظيف وبعد كل دورة تقليم يومية.
- **إصلاح استعلامات لوحة التحكم والربحية والديون والأطباء (`apps/web/src/app/api/reports/dashboard/route.ts`, `apps/web/src/app/api/financials/test-profitability/route.ts`, `apps/web/src/lib/repos/{financialRepo,doctorCommissionRepo}.ts`, `apps/web/src/app/api/{debts,financials/debts}/route.ts`, `apps/web/src/components/common/ReferringDoctorSelect.tsx`, `AUD-27, 28, 29, 74, 118`):**
  - إزالة `COALESCE` من شروط `isDeleted` و`isCritical` المفهرسة في `/api/reports/dashboard`، وتقييد إحصاءات الأقسام والعمولات افتراضياً بآخر `30` يوماً (`?range=month|today|week|year|all`) مع كاش `60s` على قناة القراءة.
  - تغيير النطاق الافتراضي لـ `/api/financials/test-profitability` إلى `month` (مع دعم `?timeframe=all`) وكاش `60s`.
  - إزالة استدعاء الكتابة `syncPatientDebtorsSql()` من `GET /api/debts`، وإعادة كتابة `getDebtorsSummarySql` على قناة القراءة باستخدام الفهرس الجزئي `Sample_unpaid_debt_idx` وتوحيد استعلام `DebtRecord` في استعلام واحد، مع ترقيم الصفحات (`?page=&pageSize=`) وتعبئة إجماليات المريض فقط للصفحة المعروضة.
  - إزالة `UPPER(TRIM(ft."type"))` وكاش `60s` للمجاميع التراكمية في `doctorCommissionRepo.ts`، وتبديل `ReferringDoctorSelect.tsx` لاستخدام `/doctors?lite=1`.
  - دفع تجميع فروع `listLedgerSql` داخل كل فرع مع كاش `30s` على قناة القراءة.
- **المرضى والمخزون وطابور السحب والعينات والطباعة وسجل التدقيق والتقليم (`apps/web/src/lib/repos/{patientRepo,inventoryRepo,tubeRepo,sampleRepo,auditRepo,catalogRepo}.ts`, `apps/web/src/app/api/{inventory/lots,samples,samples/[id]/print,audit-logs}/route.ts`, `apps/web/src/lib/retention.ts`, `AUD-66, 75..79, 98, 116, 119, 121, 122`):**
  - عكس فلتر `onlyWithDebt` في `patientRepo.ts` إلى استعلام فرعي مفهرس على `Sample_unpaid_debt_idx`، وتقييد بحث بادئة `pat-` بمادية المفتاح الأساسي `WITH pk_hits AS MATERIALIZED`.
  - فصل `getInventoryAlertsSql()` عن `listInventoryItemsSql()` (دون تحميل 25 حركة والوصفات لكل صنف)، ودعم `activeOnly`/`page`/`limit` في `listInventoryLotsSql` و`/api/inventory/lots`.
  - توليد أنابيب `SampleTube` ذرياً داخل معاملة `createSampleSql` (مع تمرير `categoryUserEdited`)، وتحويل `listPhlebotomyQueueSql` لقراءة صافية ودفع فلاتر `status`/`query` إلى SQL قبل `LIMIT 80` مع إحصاءات دقيقة على مستوى اليوم بأكمله لمنع اختفاء مرضى الانتظار.
  - جعل `includeDeltaCheck` افتراضياً `false` في `GET /api/samples` وتقييد نافذة `Delta Check` بـ `365` يوماً، واستبدال `listSamplesSql(25)` في الطباعة بالاستعلام الضيق المفهرس `getPatientPriorResultsForPrintSql`.
  - تقييد `GET /api/audit-logs` افتراضياً بآخر `30` يوماً (مع `?all=1` أو `startDate`/`endDate` للتاريخ الكامل)، وكاش `5` دقائق في `getTestUsageCountsSql`، وتوسيع `retention.ts` لتقليم `IncomingResult` (`APPLIED`/`DISMISSED > 90d`) و`OutboxJob` (`FAILED`/`CANCELLED > 30d`) و`DeviceRawLog` العالق (`PENDING > 90d`) + `PRAGMA optimize`.
- **التحقق:** إضافة حزمة الاختبارات `tests/unit/batch5a_scaleQueryPerf.test.ts` (`13/13` شاملاً `EXPLAIN QUERY PLAN` و`PRAGMA query_only = ON`) واجتياز `npm run verify` كاملاً (`typecheck` `0`، `lint:boundaries` `381/0`، `test:domain` `4/4`، `test:unit` `57/57`، `test:security` `11/11`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `40/40`).

### Batch 4 — SQLite Power-Loss Safety, Disk-Space Protection, 10-Min Backup Timeouts, Default Encryption & Daily Auto-Backup (`AUD-10, 11, 12..19, 43, 53..55, 61, 69, 95, 100, 101, 109`)

- **الكتابة الذرّية المقاومة لانقطاع الكهرباء ومراقب مساحة القرص (`apps/web/src/lib/{atomicFile,diskSpaceMonitor,safeApiError}.ts`, `apps/desktop/services/desktopFsGuard.js`, `apps/web/src/components/AppShell.tsx`, `AUD-18, 55`):**
  - إنشاء `writeFileAtomicDurable` (`temp -> fsyncSync -> renameSync`) مع حذف الملف المؤقت دون المساس بالأصل عند `ENOSPC` وتحويل `DiskFullError`/`SQLITE_FULL` إلى `HTTP 507 DISK_FULL_ERROR` برسالة عربية واضحة، وتعميمها على `backupAuth`, `networkDeviceManager`, `clinicalTemplates`, `configLockSnapshot`, `outboxWorker`, `main.js`, `updateService.js`, `displayScaleHelper.js`.
  - إنشاء `diskSpaceMonitor.ts` (`< 2 GB` تحذير، `< 500 MB` حرج، والتحقق المسبق من `>= 2.2×DB + 200 MB` قبل النسخ/الترحيل/التحديث) وعرض شريط تحذير علوي غير حاجب في `AppShell.tsx` عبر `/health`.
- **إلغاء مهل الفشل الحتمي (`10` دقائق) و`Streaming SHA-256` ومجدول النسخ اليومي والتشفير الافتراضي (`apps/web/src/lib/{backupEngine,backupScheduler}.ts`, `apps/desktop/services/{recoveryService,updateService}.js`, `apps/web/src/app/api/backup/**/route.ts`, `apps/web/src/components/settings/SystemSettingsView.tsx`, `AUD-10, 11, 12, 13, 14, 15, 16, 43, 109`):**
  - رفع `socket_timeout` و`timeoutMs` في `VACUUM INTO` وفحص `PRAGMA quick_check(1)` إلى `600000ms` (`10` دقائق) ونقل مجلد العمل المؤقت إلى `backups/.tmp-vacuum` بعد التحقق من المساحة الحرة.
  - تحويل حساب `SHA-256` في `recoveryService.js` (`4 MB` chunks) و`updateService.js` (`1 MB` ReadStream) لإلغاء خطر `2 GiB Buffer OOM`.
  - تفعيل التشفير `AES-256-GCM` افتراضياً لكل ملفات `.labbak`، وتعطيل تصدير `JSON` الكامل في `/api/backup/export` وحذف `passwordHash` من `exportFullStoreJsonFromSqlite()`، ودعم `secondaryBackupDir` (قرص `D:`/`USB`)، واستعادة `.labbak` عبر `FormData` (`passphrase`/`password`) في `SystemSettingsView.tsx`.
  - إنشاء `backupScheduler.ts` (مجدول يومي `.unref()` + نسخ عند الإغلاق إن مضى `> 12h` + تنبيه للمالك عند تجاوز `48h`)؛ ومسح الجداول الشبحية وفحص `PRAGMA foreign_key_check` داخل معاملة الاستعادة؛ وتقليم نسخ مقاوم لتراجع ساعة `CMOS` (عدّاد رتيب `_sNNNNNN` + حماية النسخة الأحدث + تقليم `safety_restore_` بحد `2` + سقف `5 GB`).
- **فحص تلف الإقلاع و`/ready?db=1` و`SQLite` على ويندوز ومسار `win7x64` (`apps/web/src/lib/prisma.ts`, `apps/web/src/app/{ready,health}/route.ts`, `apps/desktop/main.js`, `AUD-17, 19, 53, 54, 61, 69, 95, 100`):**
  - فحص ترويسة `SQLite format 3\0` و`PRAGMA quick_check(1)` عند الإقلاع مع `Fail-Closed` (عدم ابتلاع أخطاء الترحيل/التلف، وإرجاع `HTTP 503 DB_CORRUPT_OR_INIT_FAILED` على `/ready?db=1` مع حوار إنقاذ عربي أصلي في `main.js`).
  - ضبط `PRAGMA mmap_size = 0` على ويندوز، `journal_size_limit = 64 MB`، `wal_autocheckpoint = 1000`، `checkpoint` دوري كل `30` دقيقة، وتوحيد `DATABASE_URL` بـ `socket_timeout=15000&busy_timeout=15000`.
  - تصحيح مسار `engine/node.exe` لنسخة `Win7 x64` في `resolveVerificationRuntime`، وتنظيف `compile-cache` عند تغير الإصدار وملفات واتساب المؤقتة (`labryo-whatsapp-paste-status.log`, `labryo-whatsappAutoPaste.ps1`) في `purgeLabryoTempReports`.
- **التحقق:** إضافة حزمة الاختبارات `tests/security/batch4_resilienceAndRecovery.test.ts` (`7/7` شاملاً `ENOSPC`، `SIGKILL`، إفساد `lab.db`، ومسح الجداول الشبحية) وعزل `backup_security_hardened.test.ts` في `os.tmpdir()` (`AUD-101`)، واجتياز `npm run verify` كاملاً (`typecheck` `0`، `lint:boundaries` `381/0`، `test:domain` `4/4`، `test:unit` `56/56`، `test:security` `11/11`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `40/40`).

### Windows 7 64-bit (`win7x64`) `uv_os_gethostname` (`ENOSYS`) Permanent Fix (3-Layer Defense + Build Smoke Gate)

- **حماية ثلاثية الطبقات ضد تكرار خطأ `uv_os_gethostname returned ENOSYS` على `Windows 7 SP1` مع `Node.js 18+` (`apps/web/src/lib/{safeHostname,sqliteLock,networkDeviceManager}.ts`, `apps/desktop/services/win7NodeCompat.js`, `apps/desktop/main.js`, `tools/build-legacy-installer.js`, `tools/build-standalone-installer.js`):**
  - **الطبقة 1 (الكود المصدري):** إنشاء وحدة `safeHostname.ts` (`getSafeHostname`, `resolveFallbackHostname`, `installSafeOsHostnamePolyfill`) واستبدال جميع استدعاءات `os.hostname()` المباشرة في `sqliteLock.ts` و`networkDeviceManager.ts` مع تراجع آمن إلى `COMPUTERNAME`/`HOSTNAME` (مع استبعاد `0.0.0.0`/`::`) ثم `'localhost'`.
  - **الطبقة 2 (التحميل المسبق لسطح المكتب):** إنشاء `apps/desktop/services/win7NodeCompat.js` (مفكوك تلقائياً عبر `asarUnpack: ["services/**/*"]`) وتمريره عبر `['-r', win7CompatScript, serverScript]` في `apps/desktop/main.js` مع `Module.syncBuiltinESMExports()` لحماية المكتبات الخارجية مثل `pino` (واتساب `Baileys`) و`bonjour-service` (`mDNS`).
  - **الطبقة 3 (حقن `server.js` وقت البناء + بوابة دخان محاكِية لـ `Windows 7 ENOSYS`):** حقن `LABRYO_WIN7_HOSTNAME_FIX` تلقائياً في السطر الأول من `standalone/**/server.js` داخل `tools/build-legacy-installer.js`، وفرض محاكاة حقيقية لخطأ `uv_os_gethostname returned ENOSYS` (`win7_enosys_sim.js`) داخل `runSmokeTestGate()` مع اختبار `POST /api/patients` و`POST /api/templates/preview` و`GET /api/network/status` ومنع إنتاج أي مثبّت عند ظهور الخطأ؛ وتنظيف آخر استدعاء `os.hostname()` في `tools/build-standalone-installer.js`.
- **التحقق:** توسيع اختبار الوحدة `tests/unit/win7HostnameCompat.test.ts` بحارس مسح شامل لجميع ملفات `apps/` و`packages/` يمنع إضافة أي استدعاء `os.hostname()` غير محمي مستقبلاً ويحقق وجود بوابة محاكاة `ENOSYS` في `build-legacy-installer.js`؛ اجتياز `typecheck` (`0`) و`lint:boundaries` (`381/0`) و`win7HostnameCompat` و`phase3SmartInstaller` (`6/6`) و`releaseGuard` (`4/4`).

### Batch 3B — Schema Migration (`v151`), Three-Stage `SampleTest` Attribution & Tamper-Evident `AuditLog` SHA-256 Chain (`AUD-33, 80`)

- **ترحيل المخطط الإضافي (`SCALE_SCHEMA_VERSION = 151`) والنسخ الاحتياطي الأوتوماتيكي قبل الترقية (`apps/web/prisma/schema.prisma`, `apps/web/src/lib/{dbMigration,prisma}.ts`):**
  - إضافة الأعمدة القابلة للـ `NULL` إلى `SampleTest` (`modifiedById`, `modifiedAt`, `verifiedById`, `verifiedAt`) وإلى `AuditLog` (`prevHash`, `rowHash` + فهرس `AuditLog_createdAt_idx`) دون كسر التوافق الخلفي.
  - إضافة نسخ احتياطي تلقائي قبل أي ترقية مخطط في `prisma.ts` (`<dbDir>/backups/pre_schema_v<from>_to_v<to>_<ts>.db` بعد `PRAGMA wal_checkpoint(TRUNCATE)` مع الاحتفاظ بآخر 5 نسخ).
- **سلسلة التدقيق التشفيرية `SHA-256` ومشغّلات منع التعديل والحذف (`apps/web/src/lib/{auditHashChain,auditContext,backupEngine,sqliteSync}.ts`, `apps/web/src/lib/repos/auditRepo.ts`, `apps/web/src/app/api/audit-logs/route.ts`, `tools/anonymize-db.mjs`):**
  - إنشاء `auditHashChain.ts` لربط كل صف `AuditLog` تشفيرياً بالصف السابق بترتيب `rowid` (`GENESIS -> prevHash -> rowHash`) ودعم الصفوف التاريخية السابقة لـ `v151` وكشف أي عبث (`ROW_HASH_MISMATCH`, `PREV_HASH_MISMATCH`, `UNCHAINED_GAP`) عبر `verifyAuditLogChainSql()` ونقطة `GET /api/audit-logs?verifyChain=1` (لـ `OWNER`).
  - تثبيت مشغّلي SQLite `audit_log_no_update` و`audit_log_no_delete` لمنع أي `UPDATE` أو `DELETE` على `AuditLog` على مستوى محرك قاعدة البيانات، مع إسقاطهما وإعادة تسليحهما ذرياً داخل معاملة الاستعادة في `backupEngine.ts` وعلى النسخة المجهّلة غير المتصلة في `tools/anonymize-db.mjs`.
- **التتبّع الثلاثي الكامل لهوية مدخل ومعدّل ومعتمد النتيجة (`apps/web/src/lib/repos/{sampleRepo,deviceRepo}.ts`):**
  - الحفاظ على `enteredById`/`enteredAt` الأصلي دون استبدال عند التعديل اليدوي أو الاستبدال الإجباري من الأجهزة (`forceOverwrite`)، مع ختم `modifiedById`/`modifiedAt` عند كل تعديل و`verifiedById`/`verifiedAt` عند اعتماد النتيجة أو العينة (`VERIFIED`) وإعادتها فوراً في استجابة الـ API.
- **التحقق:** إضافة حزمة الاختبارات `tests/security/batch3b_auditChainAndImmutability.test.ts` (`5/5`)، واجتياز `npm run verify` كاملاً (`typecheck` `0`، `lint:boundaries` `377/0`، `test:domain` `4/4`، `test:unit` `55/55`، `test:security` `10/10`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `40/40` + Edge Middleware `29.3 kB`).

### Batch 3A — Default-Deny RBAC Across All 116 API Routes, Verified Audit Trail, Persistent SQLite Lockout & CSP/SSE Hardening (`AUD-02, 32, 33, 34, 45, 80, 89, 92, 94`)

- **سياسة الصلاحيات المركزية `Default-Deny` وتغطية كافة مسارات الـ `API` (`apps/web/src/lib/rbacPolicy.ts`, `apps/web/src/lib/{authSession,puppeteerPdfGenerator,puppeteerImageGenerator}.ts`, `apps/web/src/app/api/**/route.ts`, `AUD-02`):**
  - إنشاء جدول سياسات مركزي (`API_RBAC_POLICY_TABLE`) يغطي جميع المسارات الـ `116` بقاعدة `Default-Deny` (رفض فوري بـ `HTTP 403 FORBIDDEN_UNLISTED_ROUTE` لأي مسار غير مدرج) مع الحفاظ الكامل على استبعاد مسارات الترخيص (`/api/license/*`) دون لمسها.
  - تعميم `enforceApiRbac` على جميع المسارات الـ `103` المحمية: حصر الإعدادات والكتالوج وسجل التدقيق والنسخ الاحتياطي وحذف المرضى والعينات والتقارير المالية العليا وإتلاف الوجبات والخصومات الكبيرة (`> 50%`) بدور `OWNER`؛ وحصر اعتماد النتائج (`VERIFIED`) والاستبدال الإجباري لنتائج الأجهزة (`forceOverwrite: true`) وحذف الفحوصات المعتمدة بدورَي `OWNER`/`PATHOLOGIST`.
  - إضافة علامة داخلية غير قابلة للتزوير عبر `WeakSet<Request>` (`markInternalAuthorizedRequest`) لمولّدَي الـ `PDF` والصور، ودعم `x-labryo-bridge-secret` على `Loopback` لمسار `GET /api/devices?bridge=1` لضمان استمرار جسر الأجهزة والطباعة في وضع `MULTI_USER`.
- **تثبيت قفل محاولات الدخول في `SQLite SystemKV` و`scrypt` غير المتزامن وسقف طلبات الاقتران (`apps/web/src/lib/{authSession,networkDeviceManager}.ts`, `apps/web/src/app/api/{auth/login,network/pair}/route.ts`, `AUD-45, 89`):**
  - تحويل `verifyPassword` و`hashPasswordAsync` إلى `crypto.scrypt` غير المتزامن لمنع تجميد حلقة الأحداث أثناء التحقق من كلمات المرور ورموز الـ `PIN`.
  - نقل عدادات القفل إلى `SQLite SystemKV` (`auth:lockout:user:<username>` بحد `8` محاولات لـ `15` دقيقة، `auth:lockout:ip:<peerIp>` بحد `30` محاولة، و`auth:lockout:pin:<peerIp>` بحد `5` محاولات/دقيقة) بحيث يصمد القفل بعد إعادة تشغيل السيرفر دون السماح بقفل جميع الموظفين من اسم مستخدم واحد.
  - فرض سقف صلب (`MAX_PENDING_PAIRING_REQUESTS = 50`) في `createPairingRequest` وإرجاع `HTTP 429` مع `Retry-After`، واستخدام `getVerifiedClientIpSync` في `/api/network/pair`.
- **إصلاح هوية `AuditLog` وفروقات النتائج والمرضى والأجهزة والطباعة (`apps/web/src/lib/{auditContext.ts,repos/auditRepo.ts,repos/sampleRepo.ts,repos/patientRepo.ts,repos/deviceRepo.ts}`, `apps/web/src/app/api/samples/[id]/{results,tests,print,pdf,image,images}/route.ts`, `AUD-32, 33, 34, 80`):**
  - حذف فك `JWT` غير الموقّع (`decodeJwtPayload`) وترويسات `X-Forwarded-For`/`X-Real-IP` من `auditContext.ts` بالكامل، واشتقاق هوية `AuditActor` حصراً من `getCurrentSessionUser(request)` و`getVerifiedClientIpSync(request)`.
  - إضافة `requireClinicalAuditInTx` الذرّي داخل معاملات `Prisma` الحرجة بحيث يتراجع التعديل السريري إذا فشل توثيق سجل التدقيق، مع تجاهل `body.enteredById` القادم من العميل وتوثيق فروقات النتائج المنظمة (`changes: [{ oldValue, newValue, oldFlag, newFlag, source }]`)، وفروقات بيانات المرضى (`oldData`/`newData`)، وحذف الفحوصات، وتبديل `includePrevious`.
  - تغطية عمليات الأجهزة الطبية بسجل تدقيق صريح (`DEVICE_AUTO_INGEST`، `DEVICE_RESULT_APPLIED`، `DEVICE_FORCE_OVERWRITE`، `DEVICE_RESULT_DISMISSED`)، وتوثيق الطباعة والتصدير (`REPORT_PRINTED` عند غياب `preview=1` و`REPORT_EXPORTED` لـ PDF والصور).
- **حجب تسريب `PHI` من `SSE` وتشديد `CSP` وحماية أخطاء الـ `API` والتحقق الصارم من المدخلات (`apps/web/src/lib/{safeApiError,inputValidation}.ts`, `apps/web/src/app/api/patients/route.ts`, `apps/web/src/app/api/samples/[id]/{receipt,print}/route.ts`, `AUD-92, 94`):**
  - حذف اسم المريض (`name`) من حدث بث `SSE` في `POST /api/patients` والاكتفاء بـ `{ id }`.
  - إنشاء `safeApiErrorResponse` وتعميمه لحجب رسائل `Prisma`/`SQLite` ومسارات الملفات من استجابات `HTTP 500`، وإنشاء `inputValidation.ts` لإلغاء نشر `...body` الخام وحماية المدخلات وتلويث النماذج الأولية.
  - إضافة `CSP nonce` عشوائي وإزالة `onclick="window.print()"` و`'unsafe-inline'` في `script-src` وحذف `https://fonts.googleapis.com` و`https://fonts.gstatic.com` و`https: http:` من ترويسة `Content-Security-Policy` في الوصل وتقرير الطباعة.
- **التحقق:** إضافة حزمة الاختبارات الأمنية `tests/security/batch3_rbacAndAudit.test.ts` (`6/6`) وتحديث `phase2_auth_rbac.test.ts` و`issue7_favoritesPersistenceRace.test.ts`، واجتياز `npm run verify` كاملاً (`typecheck` `0`، `lint:boundaries` `376/0`، `test:domain` `4/4`، `test:unit` `55/55`، `test:security` `9/9`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `40/40` + Edge Middleware `29.3 kB`).

### Batch 2 — Critical Perimeter Security, Loopback Proxy & LAN Isolation (`AUD-01, 03, 04, 05, 07, 46, 47, 49, 50`)

- **إغلاق ثغرة `Loopback Fail-Open` جذرياً ببروكسي مقابس موثوق وتوقيع `HMAC-SHA256` (`apps/desktop/services/trustedSocketProxy.js`, `apps/desktop/main.js`, `apps/web/src/lib/{trustedPeerIp.ts,trustedPeerIpNode.ts,backupSecurity.ts,authSession.ts,networkDeviceManager.ts,puppeteerPdfGenerator.ts}`, `apps/web/src/middleware.ts`, `apps/web/src/app/api/{internal/shutdown,devices/ingest,network/status,network/diagnostics,settings}/route.ts`):**
  - إنشاء `TrustedSocketProxy` يستمع على `0.0.0.0:<WEB_PORT>` ويمرّر كافة طلبات `HTTP` و`SSE` (بلا تخزين مؤقت مع `flushHeaders`) إلى `Next.js standalone` المقيد بـ `HOSTNAME=127.0.0.1` على منفذ داخلي عشوائي، مع **حذف قسري** لكل ترويسات التوجيه القادمة من العميل وحقن عنوان `peerIp` الحقيقي من مقبس النظام موقّعاً بـ `HMAC-SHA256` (`x-labryo-peer-ip`/`ts`/`sig`, `±60s`) بمفتاح عشوائي يتجدد عند كل تشغيل (`LABRYO_PEER_HMAC_KEY`).
  - بناء `trustedPeerIp.ts` (متوافق مع Edge Runtime عبر Web Crypto `crypto.subtle`) و`trustedPeerIpNode.ts` (للدوال المتزامنة في Node) بوضع **`Fail-Closed`** إلزامي عند تفعيل `LABRYO_TRUSTED_PROXY_ACTIVE=1` أو في الإنتاج، وتوحيد كافة نقاط فحص الـ `Loopback` عليه، مع إلزام ترويسة `x-labryo-bridge-secret` على `/api/internal/shutdown`.
- **إغلاق `RCE` و`Path Traversal` و`SSRF` في المشاركة المباشرة لواتساب (`apps/web/src/app/api/whatsapp/share-desktop/route.ts`, `AUD-03`):**
  - فرض `isVerifiedLoopbackRequestSync` و`requireRole` والتحقق الصارم من `sampleId` (`/^[a-zA-Z0-9_-]{1,64}$/`) ووجود العينة فعلياً في `SQLite`، وإلغاء الاعتماد على `req.nextUrl.origin` واستبداله بـ `http://127.0.0.1:<port>`، واستبدال `exec(cmd)` بالكامل بـ `execFile('powershell.exe', args, { windowsHide: true })` بدون أي وساطة صدفة (`shell`).
- **تأمين جسر أجهزة التحليل `TCP 5000` بقائمة IP بيضاء والربط المشروط (`apps/desktop/services/deviceBridgeService.js`, `apps/desktop/main.js`, `AUD-04`):**
  - إلزام مطابقة `socket.remoteAddress` الحقيقي مع حقل `ipAddress`/`host` المسجل في `LabDevice` النشط لكل اتصال `LAN`، وحذف السقوط الاحتياطي الخطير الذي كان يقبل أول جهاز `TCP_IP` أو اسم الجهاز وحده، مع إسقاط فوري وإرسال `<NAK>`/`MSA|AE` وتنبيه غير حاجب للمالك عند أي `IP` غير مسجّل.
  - البدء افتراضياً على `127.0.0.1:5000` والترقية الديناميكية إلى `0.0.0.0:5000` فقط عند وجود جهاز `TCP_IP` شبكي نشط واحد على الأقل.
- **إغلاق `XSS` وترويسات `CSP` وإزالة التوكنات من `localStorage` (`apps/web/src/app/api/templates/{blank/print,preview}/route.ts`, `apps/web/src/app/api/auth/login/route.ts`, `apps/web/src/lib/{adminAuth,api}.ts`, `apps/web/src/app/{login,admin/login}/page.tsx`, `LabContext.tsx`, `useUnifiedWorkspace.ts`, `AUD-05`):**
  - تقييد `?template=` و`?headerStyle=` بالقائمة البيضاء الصريحة من `@lab-manager/domain` مع إرجاع `HTTP 400` لأي قيمة خارجها، وتعقيم جميع الألوان و`customLetterheadUrl`، وتوليد `CSP nonce` فريد لكل طلب وإزالة `onclick=` المضمّنة.
  - حذف `token` من جسم استجابة `JSON` في `/api/auth/login` والاكتفاء بكعكة `labryo_session` المحمية بـ `HttpOnly; SameSite=Lax` مع إزالة تخزين/قراءة `lab_token`/`admin_token` في `localStorage` واستخدام `credentials: 'same-origin'`.
- **تقييد المسارات العامة وتشفير جلسة واتساب والتحقق من `Magic Bytes` للصور (`apps/web/src/app/api/public/branding/route.ts`, `apps/web/src/app/api/devices/agent-code/route.ts`, `apps/web/src/app/api/whatsapp/{status,connect,logout,send-media}/route.ts`, `apps/web/src/lib/{whatsappWebEngine.ts,imageUploadValidator.ts,repos/settingsLicenseRepo.ts}`, `ArchitecturalTemplates.ts`, `tools/check-secrets-precommit.mjs`, `AUD-46, 47, 49, 50, 07`):**
  - إنشاء `/api/public/branding` (`{ labName, labSubtitle, logoUrl, authMode }`) وتحديث `/verify/[id]` و`/connect`، وإزالة `/api/settings` و`/api/network/diagnostics` من `PUBLIC_PATHS` وحصر `diagnostics` بـ `OWNER`، وإخفاء رمز الاقتران بـ `[REDACTED_CODE]` في سجل الشبكة.
  - حصر `/api/devices/agent-code` بـ `OWNER` مع تسجيل `AuditLog` وإزالة تضمين `apiKey` نصياً (قراءته من `process.env.LABRYO_DEVICE_API_KEY`) وتعقيم المدخلات واسم الملف.
  - حذف `authDir` من `/api/whatsapp/status`، وحماية مسارات `/api/whatsapp/*` بـ `requireRole`، وتشفير ملفات جلسة `Baileys` على القرص عبر `encryptedMultiFileAuthState` (`AES-256-GCM` بمفتاح `<DATA_DIR>/secrets/wa_auth.key`) مع ترحيل تلقائي سلس لملفات الجلسات النصية القائمة دون قطع اتصال العملاء.
  - إنشاء `validateUploadedImageDataUrl` للتحقق من `Magic Bytes` الفعلية (`PNG`/`JPEG`/`WebP`/`GIF`) ورفض `SVG` وروابط `http(s)://` بـ `HTTP 400` وسقف `2 MB` للشعار/الختم و`5 MB` للورق المروّس، وإزالة `svg+xml` و`https?://` من `ArchitecturalTemplates.ts` و`samples/[id]/print/route.ts`.
  - إضافة حارس `pre-commit` لمنع تسرب الأسرار في `tools/check-secrets-precommit.mjs` ودليل تطهير تاريخ Git اليدوي دون أي `force-push` آلي.
- **التحقق:** إضافة حزمة الاختبارات الأمنية `tests/security/batch2_perimeterHardening.test.ts` (`8/8`) ومواءمة `phase1_security.test.ts` و`desktopRecoveryAndDiagnostics.test.ts` و`reportDesignerFixes.test.ts`، واجتياز `npm run verify` كاملاً (`typecheck` `0`، `lint:boundaries` `373/0`، `test:domain` `4/4`، `test:unit` `55/55`، `test:security` `8/8`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `40/40` + Edge Middleware `29.3 kB`).

### Batch 1 — Clinical Safety, Result Accuracy, Reference Ranges & Print Integrity (`AUD-30, 35..41, 81..87, 124..126, 133`)

- **محلل الأرقام والجنس السريري الموحّد ومنطق النطاقات المرجعية (`packages/domain/src/{clinicalNumberParser.ts,index.ts,ageUtils.ts,cbcDemographicRanges.ts,cbcDiagnostics.ts,rangeClassification.ts,clinicalIntelligence.ts}`, `apps/web/src/lib/orderHelpers.ts`):**
  - إضافة `parseClinicalNumericValue` و`normalizeClinicalGender` لمعالجة فواصل الآلاف (`1,200`، `١٬٢٥٠٫٥`)، الأرقام والفواصل العربية/الفارسية، وعوامل المقارنة (`<`, `<=`, `>`, `>=`) وتطبيع الجنس العربي (`انثى`/`أنثى`/`انثي`/`ذكر`).
  - تطبيق الحدود الصارمة (`< 100` يعدّ `100` مرتفعاً مقابل `<= 100`)، وتجريد البادئات العمرية مثل `18-60: < 100` دون إفساد نسب التخفيف `1:160`، وأولوية الشريحة العمرية الأضيق (`0-28d` قبل `0-12y`)، وحفظ تاريخ الفحص التاريخي (`referenceDate`) في شرائح وتشخيص `CBC` مع الحفاظ على الدقة العشرية للنطاقات الصغيرة (`PCT`, `Eos#`).
  - دعم التحويل الوحداتي في `calculateEgfr` (`µmol/L ÷ 88.4`)، و`calculateHomaIr` (`pmol/L ÷ 6.945` بعتبة موحدة `< 2.0` ونص `2.0 - 2.49`)، وحماية `LDL` بالـ `mmol/L` و`Non-HDL` عند `TC < HDL`، وتوسيع `evaluatePanicFlag` لدعم التحويلات الوحداتية (`mmol/L`, `µmol/L`, `g/L`) وعوامل المقارنة (`> 600`, `< 20`) وكافة الاختصارات (`RBS`, `GLU`, `K+`, `NA+`, `CREA`, `TBIL`).
- **إلغاء تخليق النتائج والمنحنيات الوهمية وحماية حالة العينات المعتمدة (`apps/web/src/lib/repos/{deviceRepo.ts,sampleRepo.ts}`, `apps/web/src/app/api/samples/[id]/print/{route.ts,PrintBody.ts,cbc/CbcPrintTemplates.ts,sfa/SfaPrintTemplate.ts}`, `apps/web/src/app/api/whatsapp/send-result/route.ts`):**
  - منع `GET /api/samples/[id]/print` و`saveSampleResultsSql` من خفض حالة العينة المعتمدة أو المسلّمة (`VERIFIED`/`DELIVERED`/`REJECTED`) إلى `COMPLETED`/`IN_PROGRESS` (`AUD-30`).
  - إزالة كافة القيم الافتراضية المخلّقة من `buildCbcSummaryFromAnalyzerItems` (`-` بدل `4.80`/`14.5`/`250`)، وإزالة المنحنيات البيانية الوهمية في `PrintBody.ts` و`Swelab` و`Mindray 5-Part` (`DIFF SCATTERGRAM`) مع ربط المنحنيات الفعلية من قاعدة البيانات (`getSampleCbcHistogramsSql`).
  - إصلاح وحدة بروتين وألبومين `CSF` في `BODY_FLUID` (`mg/dL` بدلاً من `g/dL` — خطأ 1000×)، وإلغاء تخليق النصوص الطبيعية في `BLOOD_FILM`/`BODY_FLUID`/`STONE_ANALYSIS`/`OGTT_CURVE`، وإظهار ملاحظات وانطباعات الطبيب على التقارير المطبوعة لكافة الفورمات (`G.S.E`, `AMH`, `BLOOD_FILM`, `BODY_FLUID`, `STONE_ANALYSIS`, `COAG_PROFILE`, `OGTT_CURVE`).
  - تفعيل تلوين النتائج النوعية الشاذة (`Positive`/`Reactive`/`2+`) بالأحمر وسهم `↑` في التقرير العام وواتساب، وفلترة `testIds` و`hidePrevious`/`includePrevious` والفورمات التخصصية في `/api/whatsapp/send-result`.
  - توحيد معيار السائل المنوي `S.F.A` على **WHO 6th Ed. 2021** في `semenReportModel.ts` و`SfaPrintTemplate.ts`، وتصحيح مفتاح `P-LCR` (`plcr`) في `SYSMEX_3PART`، وتطبيق تخصيصات `cbcConfig` (`customProfilesByDevice`/`activeFieldsByDevice`) في طباعة `CBC`.
  - إصلاح مطابقة الأسابيع وحد `<` وعتبة `25.0` في `β-HCG`، وحفظ وحدة `pmol/L` وشرائح `< 12`/`>= 45` ولون `L` الأزرق في `AMH`، وتقييم `pH` و`Reducing Substances` في `G.S.E`، ومقارنة عوامل `COAG_PROFILE` (`> 120`، `D-Dimer >= 0.50`) و`OGTT_CURVE` (`>= 140` وهبوط `< 70`)، وحالة خط الأساس الصفري في `deltaCheck.ts`.
- **تأمين نوافذ الإدخال ولوحة العمل الموحدة (`apps/web/src/components/workstations/{MicrobiologyModal,AmhFormModal,BhcgFormModal,ChemistryModal,ClinicalFormWorkstationModal}.tsx`, `apps/web/src/widgets/unified-workspace/{model/useUnifiedWorkspace.ts,ui/ResultsGridPanel.tsx,lib/resultsGridGrouping.ts}`):**
  - بدء جميع النوافذ التخصصية فارغةً على العينات الجديدة (مع الإبقاء على أزرار التعبئة السريعة الاختيارية) وإعادة تعيين حالة `AMH` عند الفتح لمنع تسرب نتائج مريض لآخر، وحفظ المضادات المخصصة والـ `zoneMm` العشري في `MicrobiologyModal`، ومنع اختلاق عمر `45` أو تنبيهات `PANIC` الكاذبة على الحقول الفارغة أو عرض `"null mL/min"` في `ChemistryModal`، ومسح `INR` والنتائج المشتقة القديمة (الدهون/البيليروبين غير المباشر/`eGFR`) عند مسح المدخلات، ومطابقة تجميع لوحة النتائج مع `reportGroupingStyle`.
- **التحقق:** إضافة حزمة اختبارات `tests/unit/batch1_clinicalSafety.test.ts` (مسجّلة في `tools/run_test_suite.mjs`) ومواءمة اختبارات `S.F.A`/`HOMA-IR`/`MainWorkspace`، واجتياز `npm run verify` كاملاً (`typecheck` `0`، `lint:boundaries` `369/0`، `test:domain` `4/4`، `test:unit` `55/55`، `test:security` `7/7`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `41/41`).

## [2.5.4] - 2026-12-02

- **تحديث الإصدار `v2.5.4`: مثبّت ومشغّل تنفيذي أصلي للأجهزة الفرعية (`Install_Labryo_LIMS.exe`) بشعار Labryo الرسمي على سطح المكتب وشريط المهام، قناة `Windows 7/8/8.1 (64-bit)` الرسمية (`win7x64`) والمثبّت الذكي ثلاثي القنوات، تعديل وحذف جميع الباقات السريعة من الشاشة الرئيسية، حل جذري لاستقرار الشبكة المحلية (`LAN`)، إصلاح انقطاع ومعايرة ملصقات الباركود الحرارية، مصمم الفورمات (`Atelier Pro`) بـ 39 قالباً و14 خطاً أوفلاين، حقل «المستلم» المباشر وتعديل الديون الذري، وتحسين تقييم `G.U.E`:**

### Native Client Icon Installer & Launcher (`Install_Labryo_LIMS.exe`) — Desktop & Taskbar Icon Fix

- **مثبّت أيقونة وتطبيق تنفيذي أصلي للأجهزة الفرعية (`apps/web/src/app/api/network/shortcut/{clientLauncherBuilder.ts,route.ts}`, `apps/web/src/app/connect/page.tsx`, `apps/web/src/components/network/NetworkSettingsPanel.tsx`, `tests/unit/lanConnectAndPwa.test.ts`):**
  - **السبب الجذري:** مثبّت `.cmd` السابق كان يستخدم علامات استمرار السطر `^` داخل علامات تنصيص `PowerShell`، ما كان يُفشل تنزيل الأيقونة وإنشاء اختصار سطح المكتب بصمت، كما كان ربط الاختصار مباشرةً بـ `msedge.exe` يؤدي عند التثبيت على شريط المهام إلى تحوّل الشعار لشعار متصفح Microsoft Edge.
  - **ملف تنفيذي أصلي بشعار `Labryo` مدمج (`Install_Labryo_LIMS.exe`):** تحويل تنزيل `?format=app` على خادم Windows إلى ملف تنفيذي أصلي خفيف (~69 KB، يُبنى تلقائياً عبر `csc.exe` المدمج في ويندوز مع تخزين مؤقت في الذاكرة وعزل المسار عن `@vercel/nft`) يحمل شعار `Labryo` الرسمي مدمجاً داخل الملف نفسه، بلا نافذة `CMD` سوداء وبنقرة مزدوجة واحدة لصاحب المختبر.
  - **حماية شعار شريط المهام وسطح المكتب:** يعمل الملف بوضعَي التثبيت (إنشاء اختصارات سطح المكتب وقائمة ابدأ مشيرة إلى `LabryoLIMS.exe` وليس `msedge.exe` مع ختم خصائص `AppUserModel` الأربع كاملة) والتشغيل اليومي (فحص متوازٍ سريع لعنوان الخادم بدون تعليق `DNS/NetBIOS`، استعادة النافذة المفتوحة، وختم `PKEY_AppUserModel_ID` + `RelaunchCommand` + `RelaunchDisplayNameResource` + `RelaunchIconResource` على نافذة التطبيق لضمان بقاء شعار `Labryo` دائماً عند التثبيت على شريط المهام).
  - **بديل `.cmd` و`.url`:** الإبقاء على بديل `.cmd` المُصلح (`?format=cmd` أو كبديل تلقائي عند غياب `csc.exe`) مع `msedge_proxy.exe`/`chrome_proxy.exe` وختم `AppUserModel`، وإضافة `IconFile` لاختصار `.url`.

### Windows 7/8/8.1 (64-bit) Latest Release Channel (`win7x64`) & 3-Channel Distribution Architecture

- **إضافة قناة `win7x64` الرسمية لأجهزة `Windows 7 SP1 / 8 / 8.1 (64-bit)` بأحدث إصدار كامل مع الإبقاء التام على `v2.4.6 LTS` لأجهزة `32-bit` (`apps/desktop/electron-builder-win7-x64.json`, `apps/desktop/services/updateService.js`, `tools/build-legacy-installer.js`, `tools/deploy/publish_desktop_release.js`, `tools/smart-installer/LabryoSmartInstaller.cs`, `.gitignore`, `tests/unit/{phase3SmartInstaller,desktopResilienceAndUpdater,desktopRecoveryAndDiagnostics}.test.ts`):**
  - **إعداد بناء وحزم معزول لـ `Win7/8/8.1 (64-bit)` بدون المساس بالنسخة الحديثة أو `32-bit`:** إضافة `apps/desktop/electron-builder-win7-x64.json` (`Electron 22.3.27 x64`، مخرجات معزولة في `dist-win7-x64` ومحرك في `engine-win7-x64`، `deleteAppDataOnUninstall: false` وكامل فلاتر الأمان)، وتحديث `tools/build-legacy-installer.js` لتصحيح مسار قاعدة البيانات المصدر إلى `apps/web/prisma/lab.db` وإضافة الجداول الجديدة (`SampleTube`، `InventoryLot`، `TestReagentRecipe`) للتطهير، ودعم `--x64` لتنزيل وترقيع `Node.js v18.20.7 (win-x64)` عبر `curl.exe` القابل للاستئناف مع إزالة `EventSetInformation` والإبقاء على محرك `Prisma 5.12 x64` (`query_engine-windows.dll.node`).
  - **فصل قناة التحديث `win7x64` عن `legacy (ia32)` في `updateService.js`:** إضافة `isWin7X64Profile()` بحيث تقفل أجهزة `Win7/8/8.1 64-bit` (`Electron 22 + x64`) على قناة `win7x64` (`win7x64.yml` + `Labryo.LIMS.Win7x64.Setup.<ver>.exe`) وتأخذ النسخ الاحتياطي قبل التحديث لملف `SQLite` (`lab.db`) بدلاً من `lab_store.json`، مع دعم `rollout.win7x64` ومعالجة `404` النظيفة عبر `latest.json` وبقاء الأجهزة الحديثة (`Electron 30 x64`) و`32-bit` (`legacy v2.4.6`) دون أي تغيير.
  - **تحديث المثبّت الذكي وسكربت النشر للقنوات الثلاث (`modern` / `win7x64` / `legacy`):** تحديث `LabryoSmartInstaller.cs` وإعادة بنائه (`89.5 KB`) لتوجيه `Win10/11 x64` إلى `modern` و`Win7/8/8.1 x64` إلى `win7x64` (مع تراجع آمن إلى `legacy` لملفات `latest.json` القديمة) وأي نظام `32-bit` إلى `legacy v2.4.6 LTS`، ودعم `--win7x64-only` و`--with-win7x64` و`inspectWin7X64Build` وحماية عدم رفع `win7x64.yml` يتيم في `publish_desktop_release.js`.
  - **التحقق والبناء الفعلي:** توسيع اختبارات القنوات الثلاث في `phase3SmartInstaller.test.ts` و`desktopResilienceAndUpdater.test.ts` و`desktopRecoveryAndDiagnostics.test.ts`؛ اجتياز `typecheck` (`0`)، `lint:boundaries` (`367/0`)، `test:domain` (`4/4`)، `test:unit` (`54/54`)، `test:security` (`7/7`)، `test:acceptance` (`1/1`)، `test:upgrade` (`5/5`)، `test:golden` (`6/6`)، و`npm run build` (`41/41`)؛ وبناء المثبّت الفعلي `Labryo.LIMS.Win7x64.Setup.2.5.4.exe` (`102.67 MB`، `ProductVersion = 2.5.4`، اجتياز `Smoke Test Gate` 100% على `Node.js 18.20.7 x64` المرقّع، `SHA-256: ee56e00f...2ec16d418`).

### Main Screen Quick & Custom Packages Edit & Delete Controls

- **إتاحة خيارات التعديل والحذف لجميع الباقات في الشاشة الرئيسية (`/`) مع حفظ دائم في SQLite (`apps/web/src/widgets/unified-workspace/{lib/quickBundles.ts,model/types.ts,model/useUnifiedWorkspace.ts,ui/CatalogCartPanel.tsx}`, `apps/web/src/lib/{catalogCache.ts,labStoreTypes.ts,repos/settingsLicenseRepo.ts}`, `apps/web/src/components/LabContext.tsx`, `tests/unit/quickPanelsEditDelete.test.ts`, `tools/run_test_suite.mjs`):**
  - **أزرار تعديل وحذف واضحة ودائمة على كل باقة:** إضافة أيقونتَي التعديل (`Pencil`) والحذف (`Trash2`) بشكل ظاهر ومباشر على كافة الباقات السريعة الافتراضية (`Thyroid`, `Diabetes`, `Liver`, `Kidney`, `Lipid`) والباقات المخصصة في شريط «الباقات السريعة» بدلاً من الاكتفاء بزر حذف مخفي عند التمرير للباقات المخصصة فقط.
  - **حفظ التعديلات والحذف للباقات السريعة والمخصصة في قاعدة البيانات (`SQLite` بدون تعديل `schema.prisma`):** حفظ مفاتيح الباقات الافتراضية المحذوفة أو المستبدلة في `Settings.extendedJson` (`hiddenQuickBundles`) لضمان مزامنتها عبر شبكة `LAN` وبقائها بعد إعادة التشغيل؛ وعند تعديل باقة مخصصة يتم التحديث عبر `PATCH /api/tests/panels/[id]`، وعند تعديل باقة افتراضية تُرقّى تلقائياً إلى باقة محفوظة في `TestPanel` (`POST /api/tests/panels`) مع إخفاء النسخة الافتراضية الأصلية لمنع التكرار.
  - **تحسين نافذة إضافة/تعديل الباقة وتحديث كاش الباقات:** عرض الفحوصات المختارة كشرائح قابلة للإزالة بنقرة واحدة وتثبيتها أعلى قائمة الاختيار لتسهيل تعديل الباقات، وإتاحة ترك السعر فارغاً أو `0` لاستخدام أسعار الفحوصات الفردية مع زر تعبئة المجموع بنقرة واحدة، وتحديث `computePanelsSignature` في `catalogCache.ts` لتضمين `description` ومصفوفة `testIds` لضمان انعكاس التعديلات فوراً.
  - **التحقق:** إضافة حزمة اختبارات `tests/unit/quickPanelsEditDelete.test.ts` (مسجّلة في `tools/run_test_suite.mjs`) تغطي دوال `quickBundles.ts` ودورة `Create/Update/Delete` وحفظ `hiddenQuickBundles` في `SQLite`؛ واجتياز `typecheck` (`0`)، `lint:boundaries` (`367/0`)، `test:domain` (`4/4`)، `test:unit` (`53/54` مع نجاح كامل لـ `quickPanelsEditDelete.test.ts` و`mainWorkspaceRedesign.test.ts`؛ الإخفاق الوحيد كان في `phase3SmartInstaller.test.ts` خارج النطاق)، و`npm run build` (`41/41`).

### LAN Multi-Device Reliability, LocalSubnet Firewall & Standalone Official App Icon Installer

- **حل جذري لمشاكل ربط الشبكة المحلية (`LAN`) وتثبيت الأيقونة الرسمية بوضع التطبيق المستقل بدون متصفح وبدون إنترنت (`apps/desktop/{installer.nsh,installer-legacy.nsh}`, `apps/web/src/lib/networkDeviceManager.ts`, `apps/web/src/app/api/network/{status,shortcut}/route.ts`, `apps/web/src/components/network/NetworkSettingsPanel.tsx`, `apps/web/src/app/connect/page.tsx`, `apps/web/public/favicon.ico`, `tests/unit/lanConnectAndPwa.test.ts`):**
  - **قواعد جدار الحماية المحصورة بالشبكة الفرعية المحلية (`remoteip=localsubnet`) في المثبّتين الحديث والقديم:** الإبقاء الكامل على قواعد `profile=private` الأساسية، وإضافة قواعد مرافقة (`profile=private,public remoteip=localsubnet`) تغطي كافة منافذ الخادم والبديلة (`8080,8085,8088,8090,8180,3080,3880`) ومنفذ أجهزة التحليل (`TCP 5000`) واكتشاف الشبكة (`UDP 41234`) لمنع حجب الاتصال عند تصنيف شبكة المختبر كـ `Public` أو كيبل جهاز التحليل كـ `Unidentified Network`، مع الحفاظ التام على سلامة كابلات وإعدادات الـ `Static IP` للأجهزة الطبية.
  - **قراءة المنفذ الفعلي ديناميكياً وتصنيف كروت الشبكة المتعددة حسب البوابة الافتراضية (`Default Gateway`):** استبدال المنفذ الثابت `8080` في `getServerStatus()` بقراءة `resolveActiveServerPort()` من `process.env.PORT`، وإضافة `rankNetworkInterfaces()` + `parseWindowsDefaultRouteInterfaceIps()` (مخبّأة لـ 60 ثانية) لتفضيل كرت واي فاي/راوتر المختبر تلقائياً على كرت كيبل جهاز التحليل المباشر (الذي لا يملك بوابة افتراضية)، مع استبعاد الكروت الوهمية (`vEthernet`/`WSL`/`VPN`/`169.254.*`) وإتاحة اختيار وتثبيت كرت الشبكة المفضّل (`network_lan_pref.json` عبر `POST /api/network/status` محمي بـ `loopback`).
  - **مثبّت الأيقونة الرسمية للكمبيوتر الفرعي بوضع التطبيق المستقل (`--app=`) وأداة إصلاح جدار الحماية بضغطة واحدة:** نسخ الأيقونة الرسمية إلى `apps/web/public/favicon.ico` لتعمل أوفلاين بالواي فاي المحلي، وإضافة `?format=app` (`Install_Labryo_App_Icon.cmd`: ينشئ أيقونة `Labryo LIMS` الرسمية على سطح المكتب ويفتح النظام بملف تعريف مستقل بدون شريط متصفح) و`?format=firewall_fix` (`Labryo_Fix_LAN_Firewall.cmd`) في `/api/network/shortcut` مع إبقاء تنزيل `.url` الافتراضي متوافقاً للخلف، وإدماج محدد كروت الشبكة وأزرار التثبيت والإصلاح في `NetworkSettingsPanel.tsx` و`/connect/page.tsx`.
  - **التحقق:** توسيع اختبارات الوحدة في `tests/unit/lanConnectAndPwa.test.ts` واجتياز بوابة التكامل الكاملة (`typecheck` `0`، `lint:boundaries` `366/0`، `test:domain` `4/4`، `test:unit` `53/53`، `test:security` `7/7`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، و`npm run build` `41/41`).

### Thermal Barcode Bottom-Clipping Fix & Print Scale Calibration

- **إصلاح انقطاع الجزء السفلي من ملصق الباركود الحراري وإضافة معايرة نسبة حجم المحتوى (`apps/web/src/app/api/barcode/test-label/route.ts`, `apps/web/src/app/api/samples/[id]/barcode/route.ts`, `apps/desktop/services/electronPdfRenderer.js`, `apps/web/src/features/barcode-labels/{api/barcodeApi.ts,ui/BarcodeSettingsPanel.tsx}`, `apps/web/src/lib/{labStoreTypes.ts,repos/settingsLicenseRepo.ts}`, `apps/web/src/components/LabContext.tsx`, `tests/unit/{tubeBarcodeSystem,desktopResilienceAndUpdater}.test.ts`):**
  - **إصلاح التفاف الأسطر والتجاوز السفلي في قوالب الطباعة الحرارية:** إعادة ضبط التباعد وارتفاع الباركود وحجم الخطوط المتكيّفة عبر جميع المقاسات (`50×25`، `40×25`، `40×20`، `38×25`، `50×30`، `60×40 mm`) باستخدام خط `Tahoma` المدمج، ومنع التفاف سطر اسم المريض في `test-label` (الذي كان يسبب تجاوزاً بمقدار `2.65mm` على `40×20mm`)، وإضافة هامش أمان سفلي حراري (`1.8mm–2.8mm`) ليصبح الخلوص السفلي الفعلي `2.3mm–4.67mm` مع `0mm` تجاوز في قياسات `Chromium`.
  - **قفل معامل التكبير (`setZoomFactor(1)`) في `ElectronPdfRenderer.printUrl`:** منع تأثر طباعة الملصقات الصامتة بمقياس عرض ويندوز (`125%`/`150% DPI`).
  - **إضافة خيار «حجم المحتوى (%)» (`barcodePrintScale`: `70%–110%`، الافتراضي `100%`) وإصلاح حقول الارتفاع المخصص والإزاحة (`X`/`Y`) والمزامنة والمعاينة الحية:** حفظ المقياس في `Settings.extendedJson` بدون تغيير `schema.prisma` وتمرير `widthMm`/`heightMm`/`offsetXMm`/`offsetYMm`/`scale` عبر `buildSampleBarcodeUrl` و`printBarcodeTestLabel`؛ إصلاح حقول العرض والارتفاع المخصص (`widthDraft`/`heightDraft`) والإزاحة السالبة (`offsetXDraft`/`offsetYDraft`) لمنع التقييد المبكر أثناء الكتابة، وإضافة مزامنة `useEffect` مرتبطة بـ `settingsRevision`، وتحويل الإزاحة في القوالب إلى إزاحة هوامش ذكية قبل `translate` لمنع قص الترويسة أو التذييل، وتحديث المعاينة الحية في `BarcodeSettingsPanel` لتعكس الأبعاد والإزاحة والمقياس لحظياً.
  - **التحقق:** إضافة اختبار تكامل فعلي في `tests/unit/tubeBarcodeSystem.test.ts` (`18/18 PASS`) يثبت حفظ وتطبيق `45×22mm` و`X=-1.5` و`Y=-2` و`85%` والقيم الموجبة عبر `SQLite` ومساري `/api/barcode/test-label` و`/api/samples/[id]/barcode`؛ اجتياز `typecheck` (`0`)، `lint:boundaries` (`366/0`)، `test:domain` (`4/4`)، `test:unit` (`53/53`)، `test:security` (`7/7`)، `test:acceptance` (`1/1`)، `test:upgrade` (`5/5`)، `test:golden` (`6/6`)، وتجميع وتوليد `41/41` صفحة في `next build`.

### G.U.E Microscopic Evaluation & Flexible Epithelial/Crystals Crosses Fix

- **تحسين خيارات وتقييم فحص الإدرار العام `G.U.E` (`apps/web/src/lib/gueEvaluation.ts`, `apps/web/src/components/UrineFormModal.tsx`, `apps/web/src/app/api/samples/[id]/print/PrintBody.ts`, `tests/unit/specialFormsAndPrint.test.ts`):**
  - **توسيع خيارات `Epithelial Cells` و`Crystals` حتى 5 صلايب (`+`..`+++++`):** دمج خيارات النمط الوصفي (`Nil`, `Few`, `Moderate`, `Many`) مع الصلايب الخمس (`+`..`+++++`) وتفعيل الإدخال الحر في `Epithelial Cells` (مع تلوين `+` فما فوق و`Moderate`/`Many` باللون الأحمر + `↑`)، وتوسيع `QUANTITY_OPTIONS` للبلورات والأسطوانات لتشمل `++++` و`+++++`.
  - **إصلاح تلوين وعرض `Nil` في `RBCs` و`Pus Cells`:** إضافة `formatGueMicroscopicHpf` لإزالة لاحقة `/HPF` تلقائياً عند `Nil`/`Negative`/`Not seen` في الحفظ والمعاينة والطباعة (شاملاً العينات القديمة المحفوظة بصيغة `Nil /HPF`) وتنظيف `/HPF` قبل فحص القيم السلبية في `evaluateGueParameter` لتظهر باللون الأسود الطبيعي بدون سهم.
  - **فصل تقييم البلورات السريري (`Crystals`) عن الأسطوانات والخمائر:** اعتبار البلورات الشائعة/الفسيولوجية (`Uric acid`, `Calcium oxalate`, `Amorphous`, `Triple/Calcium phosphate`, `Calcium carbonate`) بكمية `Few`/`Rare`/`Occasional` طبيعية (أسود)، مع إبقاء الصلايب (`+`..`+++++`) و`Many` والبلورات المرضية النادرة (`Cystine`, `Leucine`, `Tyrosine`, `Cholesterol`, `Bilirubin`, `Sulfa`, `Ammonium biurate` حتى لو `Few`) باللون الأحمر + `↑`، وإبقاء `Bacteria: Few` باللون الأحمر + `↑`.
  - **التحقق:** إضافة اختبارات انحدار شاملة في `tests/unit/specialFormsAndPrint.test.ts` واجتياز `npm run verify` بالكامل (`typecheck` `0`، `lint:boundaries` `366/0`، `test:domain` `4/4`، `test:unit` `53/53`، `test:security` `7/7`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `41/41`).

### Atelier Pro Form Designer, 14 Offline Arabic/Latin Fonts & Millimeter-Exact Preview/Print Parity

- **ترقية مصمم فورمات المختبر ومحرك الطباعة الموحّد مع الحفاظ الكامل على تصاميم المستخدمين السابقين (`packages/domain/src/{reportFonts,vectorEmblems,reportTemplates}.ts`, `apps/web/public/fonts/*.woff2`, `apps/web/src/app/api/samples/[id]/print/{ArchitecturalTemplates,ReportFooterBuilder,ReportShellCss,PrintHeader,route}.ts`, `apps/web/src/app/api/templates/{preview,blank/print}/route.ts`, `apps/web/src/components/workspace/{PaperDesignerV2,designer/*}.tsx`, `apps/web/src/components/LabContext.tsx`, `apps/web/src/lib/{labStoreTypes,repos/settingsLicenseRepo}.ts`, `tests/unit/{designerPreviewPrintParity,reportDesignerFixes}.test.ts`):**
  - **14 خطاً عربياً ولاتينياً تعمل 100% أوفلاين + خط مستقل لاسم المختبر (`headerFontFamily`):** حزم 52 ملف `.woff2` مفتوح المصدر (`SIL OFL`, `1.92 MB` إجمالاً) داخل `apps/web/public/fonts/` لـ 13 عائلة (`Cairo`, `Tajawal`, `Almarai`, `IBM Plex Sans Arabic`, `Alexandria`, `Readex Pro`, `Rubik`, `Changa`, `Amiri`, `Noto Naskh Arabic`, `Noto Kufi Arabic`, `El Messiri`, `Harmattan`) + `System` مع منتقي خطوط حي (`FontFamilyPicker`) واختيار خط مستقل لاسم المختبر في الترويسة.
  - **39 قالباً كاملاً (12 مدرسة معمارية مطبعية جديدة + 27 قالباً معتمداً سابقاً بدون أي تعديل) + 20 شعاراً متجهياً متكيفاً (`SVG`):** دعم رسوم حواف الورقة الكاملة (`Edge Bleed Art`)، الزخارف العلمية المائية في الترويسة (`dna`/`hex`/`ecg`/`rings`/`dots`)، إزالة الخلفية البيضاء للشعار محلياً، أطر الشعار الـ 6، مقاس وإزاحة `X/Y` بالمليمتر، والعلامة المائية بالشعار المتجهي (`EMBLEM`).
  - **عنوان المختبر والتواصل + بطاقة صاحب المختبر/المشرفين أسفل الفورمة (`Footer` / `Header` / `Both` / `None`):** تحكم فردي ببنود التواصل (العنوان، الهاتف، الواتساب، أوقات الدوام) وحجم خطه و4 أنماط للشريط السفلي، بالإضافة لبطاقة اعتماد صاحب المختبر واختصاصه أسفل الورقة مع خط التوقيع والختم الإلكتروني أو رفع صورة ختم مخصصة (`customStampUrl` محمية ضد المسح العرضي).
  - **تطابق 100% بالمليمتر بين المعاينة والطباعة والـ `PDF` وصور واتساب:** توحيد توليد الـ `@font-face` والـ `CSS` والهوامش الأربعة المستقلة (مع زر ربط/فصل الجانبين وطبقة `📐 الهوامش` ومحاكاة `🖨️ ليزر B&W`) والتذييل الموحّد عبر `ReportShellCss.ts` و`ReportFooterBuilder.ts` المشتركة بين `/api/templates/preview` و`/api/samples/[id]/print` و`/api/templates/blank/print`.
  - **صفر تغيير لـ `schema.prisma` وصفر انحراف للمستخدمين السابقين:** حفظ كافة الإضافات اختيارياً داخل `Settings.extendedJson` مع افتراضيات متوافقة تماماً للقوالب الـ 27 القديمة.
  - **التحقق:** إضافة `designerPreviewPrintParity.test.ts` وتوسيع فحص Chromium الحقيقي في `reportDesignerFixes.test.ts` ليشمل كافة القوالب الـ **39**؛ اجتياز `typecheck` (`0`)، `lint:boundaries` (`366/0`)، `test:domain` (`4/4`)، `test:unit` (`53/53`)، `test:security` (`7/7`)، `test:acceptance` (`1/1`)، `test:upgrade` (`5/5` — 0 انحراف)، `test:golden` (`6/6`)، و`npm run build` (`/settings` `153 kB`).

### Thermal Barcode Silent Printing Fix (`MFLABEL DT426B` / `Seagull` / `Gprinter` / `Xprinter`)

- **إصلاح خروج 4+ ملصقات فارغة عند الطباعة الصامتة لملصقات الباركود الحرارية (`apps/desktop/main.js`, `apps/desktop/services/electronPdfRenderer.js`, `apps/web/src/app/api/barcode/test-label/route.ts`, `apps/web/src/app/api/samples/[id]/barcode/route.ts`, `apps/web/src/features/barcode-labels/{api/barcodeApi.ts,ui/BarcodeSettingsPanel.tsx}`, `tests/unit/{desktopResilienceAndUpdater,tubeBarcodeSystem}.test.ts`):**
  - **إزالة الإرجاع المبكر المعطّل (`resolvePrintPageSize`) وتوحيد بناء خيارات الطباعة (`buildElectronPrintOptions`) في `apps/desktop/main.js`:** حذف الشرط القديم الذي كان يُرجع `undefined` لكل روابط `/barcode` (مما كان يُسقط `Electron 30` إلى مقاس `A4` الافتراضي ويسحب 4+ ملصقات)، وتمرير `pageSize` الفعلي بالمايكرون (`widthMm * 1000 × heightMm * 1000`) مع `scaleFactor: 100` و`landscape: false` و`margins: none`.
  - **تكييف أبعاد نافذة الطباعة المخفية في `ElectronPdfRenderer.printUrl`:** ضبط حجم نافذة الطباعة المخفية مؤقتاً على أبعاد الملصق المحسوبة بـ `96 DPI` أثناء طباعة الباركود مع الاستعادة التلقائية إلى `840×1122` داخل `finally` لحماية طباعة تقارير `A4`/`A5`.
  - **تثبيت نقطة الأصل اليسرى العليا (`direction: ltr`) وإعادة ضبط `min-height: 0` في قوالب الباركود:** تحويل جذر الصفحة (`html, body`) في `/api/barcode/test-label` و`/api/samples/[id]/barcode` إلى `direction: ltr` عند الطباعة مع الحفاظ الكامل على `dir="rtl"` داخل إطار الملصق (`.frame` / `.label-inner`) لمنع انزياح الملصق خارج الرول على أي تعريف طابعة حرارية، وإعادة ضبط `min-height: 100vh` إلى `0` في `@media print`.
  - **بديل احتياطي سريع في الواجهة:** إضافة دعم `silent?: boolean` في `printBarcodeTestLabel` وزر **«طباعة المعايرة عبر حوار النظام (عند الحاجة)»** داخل `BarcodeSettingsPanel.tsx`.
  - **التحقق:** إضافة اختبارات انحدار في `desktopResilienceAndUpdater.test.ts` و`tubeBarcodeSystem.test.ts` (`17/17 PASS`)، مع توحيد افتراضي موضع المشرفين (`ownerPlacement`) في `ArchitecturalTemplates.ts` و`ReportFooterBuilder.ts` ومزامنة عدّاد القوالب الـ `39` في `session7Modifications.test.ts`؛ اجتياز `npm run verify` بالكامل (`typecheck` `0`، `lint:boundaries` `366/0`، `test:domain` `4/4`، `test:unit` `53/53`، `test:security` `7/7`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، و`npm run build`).

### Direct Received Amount Control (`/` & `/patients`) & Atomic Debt Adjustment Fix

- **استبدال أزرار نسب الخصم بحقل «المبلغ المستلم» في الشاشة الرئيسية `/` وإصلاح تعديل التسديد والديون في `/patients` والباكند (`UnifiedActionBar.tsx`, `useUnifiedWorkspace.ts`, `types.ts`, `app/patients/page.tsx`, `lib/repos/sampleRepo.ts`, `app/api/samples/[id]/route.ts`, `tests/unit/receivedAmountAndDebtAdjustment.test.ts`):**
  - **الشاشة الرئيسية (`/`):** إزالة أزرار نسب الخصم السريعة (`0%..100%`) مع الإبقاء على حقل `بعد الخصم:` المباشر، وإضافة حقل **`المستلم:`** (`#labryo-paid-amount-input`) مملوءاً تلقائياً بكامل صافي الفاتورة (`netTotal`) كخيار افتراضي؛ وعند كتابة مبلغ أقل (أو `0`) يظهر المتبقي فوراً كشارة دين ويُحفظ بدقة دون أن يُمسح عند تعديل الفحوصات أو إعادة تحميل العينة (`customPaidAmount` في `useUnifiedWorkspace.ts`)، مع مزامنة فورية قبل طباعة وصل الضمان (`F7`).
  - **سجل المرضى (`/patients`):** إصلاح الخلل الذي كان يجمع المبلغ المدخل على القديم بصمت عند فشل `/pay`؛ وإعادة بناء نافذة التسديد بوضعين واضحين (**«قبض دفعة على الدين»** للعينات ذات المتبقي عبر `POST /api/samples/[id]/pay`، و**«تعديل المبلغ المستلم»** لتعديل إجمالي المستلم بين `0` وصافي الفاتورة عبر `PATCH /api/samples/[id]`) مع معاينة حية للدين الناتج.
  - **الباكند المالي (`sampleRepo.ts` + `api/samples/[id]/route.ts`):** تقييد `paidAmount` بسقف `netTotal` في `computeSampleFinancials`، ومعالجة تخفيض المدفوع (`paymentDelta < 0`) وزيادة المتبقي (`remainingDelta > 0`) ذرياً داخل `updateSampleSql` عبر تقليص قيود `FinancialTransaction` وإعادة حساب `DailyFinancialSummary` وإنشاء `Debtor` و`DebtRecord` (`DEBT`) تلقائياً وتعميم بث `FINANCIAL` عبر `SSE` عند `paymentDelta !== 0 || remainingDelta !== 0`.
  - **التحقق:** إضافة حزمة انحدار معزولة `tests/unit/receivedAmountAndDebtAdjustment.test.ts` (`6/6 PASS`) واجتياز `npm run verify` بالكامل (`typecheck` `0`، `lint:boundaries` `357/0`، `test:domain` `4/4`، `test:unit` `52/52`، `test:security` `7/7`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `41/41`).

## [2.5.3] - 2026-11-29

- **نظام باركود الأنابيب ومحطة سحب العينات، منظومة الكواشف والمخزون (FEFO)، نظام نسب الأطباء، إعادة هيكلة القائمة الجانبية والأقسام المستقلة، وتحصين الترقية والاستقرار الشامل (`v2.5.3`):**

### CI Quality & Security Gates Fix (`Node.js 24` + `puppeteer`)

- **إصلاح فشل الاختبارات الثمانية في بوابة `GitHub Actions CI` (`.github/workflows/ci.yml`, `package.json`, `package-lock.json`):**
  - ترقية `node-version` في `.github/workflows/ci.yml` من `20` إلى `24` (مطابقةً للبيئة المحلية ودعم الوحدة المدمجة `node:sqlite` / `DatabaseSync`) لإصلاح الاختبارات الخمسة المرتبطة بها (`desktopRecoveryAndDiagnostics`، `firstRunTrialAndOnboarding`، `phase2DesktopPackagingAndPdf`، `phase3SmartInstaller`، `releaseGuard`).
  - إعلان حزمة `puppeteer` (`^22.6.5` المثبّتة على `22.15.0`) في `dependencies` الجذرية في `package.json` ومزامنة `packages[""].dependencies` في `package-lock.json` دون تغيير أي إصدارات أخرى، مع ضبط `PUPPETEER_SKIP_DOWNLOAD: 'true'` في خطوة `npm ci` للاستفادة من `Chrome`/`Edge` المثبتين مسبقاً على `windows-latest` وإصلاح اختبارات التوليد الثلاثة (`doctorCommissionsSystem`، `letterheadBlankFormExport`، `reportDesignerFixes`).
  - التحقق بنجاح عبر `npm ci --dry-run` (بقاء `puppeteer@22.15.0` بالكامل)، `npm run verify` (`typecheck` `0`، `lint:boundaries` `357/0`، `test:domain` `4/4`، `test:unit` `51/51`، `test:security` `7/7`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `41/41`)، و`verify_build_version.js --strict --allow-same-version`.

### Electron Renderer Cache Hygiene & `/_next/static` Self-Healing Guard

- **إضافة حارس نظافة الكاش والتشافي الذاتي للواجهة في تطبيق سطح المكتب (`apps/desktop/services/rendererCacheGuard.js`, `apps/desktop/main.js`, `tests/unit/desktopResilienceAndUpdater.test.ts`):**
  - **تطهير تلقائي لكاش `Chromium` عند كل ترقية إصدار (`ensureVersionCacheHygiene`):** حفظ ختم إصدار ذرّي في `<userData>/renderer-cache-stamp.json` ومسح `HTTP Cache` و`Code Cache` و`serviceworkers` و`cachestorage` فقط قبل تحميل النافذة الرئيسية عند تغيّر `app.getVersion()`، مع ضمان كامل بعدم المساس بـ `localStorage` أو `cookies` أو `IndexedDB` أو مجلد `<userData>/data`.
  - **تشافي ذاتي تلقائي محمي ضد الحلقات (`attachStaticAssetSelfHeal`):** مراقبة طلبات `/_next/static/*.css` و`*.js` على أصل التطبيق الفعّال (`127.0.0.1` أو خادم `LAN`) عبر `session.webRequest` (مع تجاهل النوافذ المخفية و`net::ERR_ABORTED`)، وعند رصد `404`/`410`/`5xx` أو فشل شبكة/كاش يتم مسح الكاش المؤقت وإعادة التحميل بـ `reloadIgnoringCache()` تلقائياً بحد أقصى محاولتَين كل دقيقتين ومهلة تهدئة لتجميع الأعطال المتزامنة.
  - **تجاوز الكاش في اختصارات التحديث:** تحويل `F5` و`Ctrl+R` إلى `reloadIgnoringCache()` وجعل `Ctrl+Shift+R` / `Shift+F5` يمسح كاش المتصفح و`Service Worker` قبل إعادة التحميل؛ وتغطية كافة الحالات في `[6/6]` ضمن `tests/unit/desktopResilienceAndUpdater.test.ts` واجتياز `npm run verify` بالكامل (`typecheck` `0`، `lint:boundaries` `357/0`، `test:domain` `4/4`، `test:unit` `51/51`، `test:security` `7/7`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `41/41`).

### Pre-Release Live QA Fixes (P0 + P1 + P2) & Hydration/Layout Polish

- **معالجة كافة ملاحظات الاختبار الحي الشامل قبل الإطلاق (`P0 + P1 + P2`) والتحقق منها حياً عبر المتصفح على نسخة إنتاج معزولة (`packages/domain/src/{tubeCatalog,rangeClassification}.ts`, `packages/data/src/catalog/catalogData.ts`, `apps/web/src/lib/repos/{tubeRepo,deviceRepo}.ts`, `apps/web/src/features/barcode-labels/{api/barcodeApi.ts,ui/BarcodePrintModal.tsx,ui/BarcodeSettingsPanel.tsx}`, `apps/web/src/features/inventory-management/ui/ReceiveLotModal.tsx`, `apps/web/src/widgets/unified-workspace/{model/types.ts,model/useUnifiedWorkspace.ts,ui/UnifiedWorkspace.tsx,ui/UnifiedActionBar.tsx,ui/CatalogCartPanel.tsx,ui/ResultsGridPanel.tsx}`, `apps/web/src/components/{AppShell,LabOnboardingModal,FirstRunGuidedTour}.tsx`, `apps/web/src/components/workstations/{CbcModal,SemenFormModal}.tsx`, `apps/web/src/components/catalog/CatalogManagerView.tsx`, `apps/web/src/components/devices/MindrayBc30Simulator.tsx`, `apps/web/src/components/settings/SystemSettingsView.tsx`, `apps/web/src/app/{phlebotomy,patients,devices,financials}/page.tsx`, `apps/web/src/app/api/samples/[id]/{barcode,receipt}/route.ts`, `tests/unit/{tubeBarcodeSystem,rangeClassification}.test.ts`, `tests/e2e/harness/isolatedSqlite.ts`, `tests/e2e/tier*/*.test.ts`):**
  - **إصلاحات `P0` الحرجة (الباركود وسحب العينات):** تصحيح تصنيف أنابيب `Hematology & Coagulation` في `tubeCatalog.ts` لمنع تحويل `CBC` وفحوصات الدم الكامل إلى `CITRATE` الأزرق وضمان وضع `CBC`/`HB`/`ESR` على `EDTA` البنفسجي وفصل `FERR`/`TIBC`/`IRON` على السيروم؛ وتأمين منع تكرار أنابيب إعادة السحب (`REJECT` Idempotency داخل معاملة `SQLite` في `tubeRepo.ts` وحماية النقر المزدوج في `BarcodePrintModal.tsx`).
  - **إصلاحات `P1` الوظيفية:** فتح نافذة إدارة الأنابيب ومعاينة الطباعة في تبويب مستقل خارج `Electron` لمنع تجمّد المتصفح عند ضغط `باركود F6`؛ تفعيل مسح النتائج المحفوظة مباشرة من الشاشة الرئيسية `/` (مما يفعّل الاسترداد التلقائي لرصيد الكواشف في `/inventory`)؛ إصلاح المطابقة التلقائية لأكواد فحوصات أجهزة التحليل في `deviceRepo.ts` (`21` مطابقة لجهاز `Mindray BC-30`) وربط `MindrayBc30Simulator` بجهاز فعلي ومفتاح API حقيقي (`HTTP 200 OK` و`MSA|AA` بدلاً من `401` ونتيجة ناجحة وهمية)؛ منع التنبيهات الحرجة الكاذبة (`Panic`) عند فراغ حقول `CbcModal`؛ وإصلاح حزمة `npm test` (`E2E`) بعزل `SQLite` في `tests/e2e/harness/isolatedSqlite.ts` (`170/170 PASS`).
  - **إصلاحات `P2` + الواجهة والتوافق (`Hydration` و`1280×800`):** إزالة أخطاء `React Hydration #425/#422` في `/` و`/catalog` عبر تهيئة آمنة لـ `SSR`؛ إصلاح تقطيع نص `GUE` المرجعي في `parseMultiBracketLegacyText` للحفاظ على `"Normal (Pus: 0-4 / RBCs: 0-2 / Prot: Nil)"` وإضافة المديات المرجعية لفحوصات السكر `GLU-F`/`GLU-R`/`GLU-2H`/`GCT`؛ ضبط التكيّف البصري (`AppShell` و`ResultsGridPanel` و`UnifiedActionBar`) لإزالة شريط التمرير الخارجي واقتطاع الحافة اليسرى عند `1280×800`؛ تصحيح شارات `[1/N]..[N/N]` والتفاف التبويبات في معاينة الباركود، ومنع تكرار استعلام `/api/tubes/lookup` في `/phlebotomy`، وعرض الأرقام الإنجليزية ASCII في إعدادات الباركود وفورمة `S.F.A`؛ تفعيل منع توريد دفعات مخزون منتهية الصلاحية في `ReceiveLotModal`؛ تمرير رقم العينة الحقيقي `#1001` لمودالات `CBC`/`GUE`/`SFA`/`GSE` وإظهار العمر في `/patients`؛ إزالة 404 لخطوط `Cairo` وإضافة التفقيط العراقي في وصل الضمان؛ إضافة اختيار نوع الأنبوب في نافذة إضافة تحليل جديد بـ `/catalog`؛ منع تكرار بادئة `د. د.` في `/financials`؛ تصحيح شارة الإصدار في `/system` إلى `APP_RUNTIME_VERSION` (`v2.5.2`)؛ إصلاح خطوة 3 في معالج التهيئة الأولية ومحاذات بقعة الجولة الإرشادية تحت الـ `zoom`.
  - **بوابة التحقق الكاملة + إعادة الاختبار الحي:** اجتياز `npm run verify` (`typecheck` `0`، `lint:boundaries` `357/0`، `test:domain` `4/4`، `test:unit` `51/51` شاملاً `tubeBarcodeSystem` `16/16` و`rangeClassification` `9/9`، `test:security` `7/7`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `41/41`) و`npm test` (`170/170`)، وتأكيد جميع الإصلاحات حياً في المتصفح على خادم إنتاج معزول بـ `0` أخطاء كونسول و`0` استجابات `4xx/5xx`.

### Restructure Sidebar Navigation & Split Standalone Settings Sections

- **إعادة هيكلة القائمة الجانبية وفصل أقسام «التحاليل والأسعار» و«ربط الواتساب» و«الشبكة والنسخ الاحتياطي» وتخصيص `/settings` لتصميم فورمة المختبر فقط (`ReceptionSidebar.tsx`, `CatalogManagerView.tsx`, `WhatsAppSettingsView.tsx`, `SystemSettingsView.tsx`, `app/{settings,catalog,whatsapp,system,staff,license,phlebotomy,connect,admin/catalog}/page.tsx`, `TrialLockGuard.tsx`, `FirstRunGuidedTour.tsx`, `tests/unit/{mainWorkspaceRedesign,phase2FrontendPerf,phase3WhatsappOutbox,whatsappEsmAndDirectShare}.test.ts`, `tests/e2e-specs/08-whatsapp-web-reports.e2e.ts`):**
  - تنظيم القائمة الجانبية (`ReceptionSidebar.tsx`) في 3 مجموعات سير عمل واضحة (**العمل اليومي**، **المالية والتشغيل**، **التهيئة والنظام**) مع تمرير عمودي ذكي، شريط أزرار سفلي أفقي مضغوط (`جولة` / `دعم` / `ليلي`)، ومؤشر حالة اتصال حيّ لواتساب (بفحص سلبي مؤجّل بدون تشغيل `Baileys`).
  - فصل واستخراج 3 واجهات مستقلة نظيفة: **`CatalogManagerView`** (`/catalog` و`/admin/catalog` متضمناً التعديل السريع والمعدلات المرجعية `?editRanges=` وأدوات تحديث الدليل الاختيارية)، **`WhatsAppSettingsView`** (`/whatsapp` للربط بالباركود `QR` والإرسال التلقائي ومراقب صندوق الصادر مع حذف النسخة المكررة من النظام)، و**`SystemSettingsView`** (`/system` و`/staff` و`/license` بـ 3 تبويبات مرتبة: الشبكة `LAN`، النسخ الاحتياطي والاسترداد والتحديثات، والكادر والصلاحيات والترخيص).
  - تخصيص `/settings` حصراً لـ **«تصميم فورمة المختبر»** (`PaperDesignerV2` + أزرار خيارات التقرير السريعة والتحويل الخلفي الآمن لروابط `?tab=` القديمة)، ونقل **إعدادات طابعة وملصقات الباركود (`BarcodeSettingsPanel`)** مباشرة داخل قسم **«سحب العينات والباركود»** (`/phlebotomy`).
  - اجتياز بوابة التحقق الشاملة كاملةً: `typecheck` (`0`)، `lint:boundaries` (`357/0`)، `test:domain` (`4/4`)، `test:unit` (`51/51`)، `test:security` (`7/7`)، `test:acceptance` (`1/1`)، `test:upgrade` (`5/5`)، `test:golden` (`6/6`)، و`npm run build` (`41/41` صفحة).

### Align `specialFormsAndPrint` Unit Test with Dual S.F.A Templates

- **تحديث اختبار طباعة `S.F.A` في `tests/unit/specialFormsAndPrint.test.ts`:**
  - تغطية القالبين صراحةً (`ADVANCED_3PAGE` التكيفي من 3 صفحات عند إدخال تشوهات الحيوانات المنوية، و`CLASSIC_2PAGE` من صفحتين على `A4` و`A5`) مع إبقاء كافة فحوصات `Nil%` و`Azoospermia` و`G.U.E` و`G.S.E` والزرع دون تعديل؛ اجتياز `test:unit` (**`51/51`**) و`test:security` (**`7/7`**) و`typecheck` (`0`) و`lint:boundaries` (`352/0`) و`test:domain` (`4/4`).

### Fix Missing Result Inputs on Main Intake Screen (`ResultsGridPanel` Direct Tests)

- **إصلاح اختفاء حقول إدخال النتائج لبعض التحاليل (مثل `UREA` و`CREAT` و`VITD` و`CRP` و`WIDAL` والتحاليل المضافة يدوياً) على الشاشة الرئيسية (`apps/web/src/widgets/unified-workspace/lib/resultsGridGrouping.ts`, `apps/web/src/widgets/unified-workspace/ui/ResultsGridPanel.tsx`, `apps/web/src/widgets/unified-workspace/index.ts`, `tests/unit/mainWorkspaceRedesign.test.ts`):**
  - استخراج دالة `buildResultsGridGroupedView` في `lib/resultsGridGrouping.ts` لتجميع الفحوصات المختارة (`groupTests(selectedTests, 'specialty')`) وبناء الترتيب البصري الكامل `orderedVisibleTestIds` عبر كل من المجموعات الفرعية (`sec.groups[].tests`) والفحوصات المباشرة (`sec.directTests`) مع ضمان رياضي ضد إسقاط أي فحص مختار (Zero-Drop Fallback).
  - تحديث `ResultsGridPanel.tsx` لاستخدام `renderTestRow` موحّد يعرض صفوف الإدخال الكاملة (النتيجة، التقييم السريري، القيم الحرجة `Panic`، `Delta Check`، تعديل الوحدة المباشر، وفتح النسب الطبيعية) لكافة الفحوصات في `sec.groups` و`sec.directTests` على حدّ سواء، وضبط التنقل بزر `Enter` / `Shift+Enter` وفق الترتيب البصري الفعلي على الشاشة.
  - إضافة 3 اختبارات انحدار شاملة في `tests/unit/mainWorkspaceRedesign.test.ts` تغطي التحاليل المقفلة في `v2.5.2` (`categoryUserEdited: true`)، الفحوصات المخصصة، الأقسام المختلطة (`groups` + `directTests`)، ومسح الكتالوج الكامل (`INITIAL_TESTS_CATALOG`)؛ اجتياز `mainWorkspaceRedesign`، `typecheck` (`0`)، `lint:boundaries` (`352/0`)، `test:domain` (`4/4`)، `test:security` (`7/7`)، `test:acceptance` (`1/1`)، `test:upgrade` (`5/5`)، `test:golden` (`6/6`)، و`npm run build` (`39/39` صفحة، `/` `256 kB`).

### Complete Reagents, Lots (FEFO), Multi-Reagent Recipes & Result-Approval Dispensing System

- **إعادة بناء وتطوير نظام الكواشف والمخزون والصرف بالكامل (`apps/web/prisma/schema.prisma`, `apps/web/src/lib/{dbMigration,backupEngine,networkDeviceManager,labStoreTypes}.ts`, `tools/anonymize-db.mjs`, `apps/web/src/lib/repos/{inventoryRepo,inventoryStaffRepo,sampleRepo,deviceRepo}.ts`, `apps/web/src/app/api/inventory/**`, `apps/web/src/app/api/samples/[id]/results/route.ts`, `apps/web/src/features/inventory-management/**`, `apps/web/src/app/{inventory,devices,patients}/page.tsx`, `apps/web/src/widgets/unified-workspace/ui/{ReceptionSidebar,UnifiedActionBar}.tsx`, `tests/unit/inventoryReagentsSystem.test.ts`):**
  - **نموذج «العبوة المغلقة × الفحوصات + الرصيد المفتوح» والدفعات (`FEFO`):** إضافة جدولَي `InventoryLot` و`TestReagentRecipe` وحقول `testsPerPack` و`consumptionUnit` و`openBalance` و`activeLotNumber` و`autoOpenPack` (`SCALE_SCHEMA_VERSION = 150`) مع ترحيل تلقائي آمن للأرصدة القديمة وشمولها في النسخ الاحتياطي `.labbak` وإخفاء الهوية الجنائي `anonymize-db.mjs`.
  - **صرف تلقائي دقيق عند اعتماد النتيجة (`Idempotent`) مع تنبيه غير حاجب واسترجاع تلقائي:** نقل الخصم التلقائي إلى لحظة اعتماد النتيجة (الإدخال اليدوي واستيراد أجهزة التحليل `ASTM/HL7`) عبر وصفات صرف متعددة الكواشف لكل تحليل (`Many-to-Many BOM`) مع منع الخصم المكرر عند تعديل النتيجة، وإصدار تنبيهات لطيفة غير حاجبة للفني (`NEEDS_OPEN_PACK` / `LOW_STOCK` / `OUT_OF_STOCK` / `EXPIRED_OPEN_VIAL`) مع استمرار العمل، والاسترجاع التلقائي للرصيد عند مسح النتيجة أو حذف/رفض الفحص أو العينة، ومزامنة تكلفة الفحص الفعلية في تقارير الربحية (`costAtTime` / `costEstimate`).
  - **واجهة مستقلة بمعمارية FSD ومسارات API كاملة ومزامنة `SSE`:** فصل `/inventory` كشاشة مستقلة في القائمة الجانبية بأربعة تبويبات (المخزون والكواشف، وصفات الصرف للتحاليل، الدفعات والصلاحيات `FEFO` مع الإتلاف، وسجل الحركات وتصدير Excel) مع نوافذ التوريد (بربط مالي مرن: مخزني فقط / مصروف / ذمة مورد) وفتح العبوة والصرف اليدوي (`QC`/تالف/معايرة/إعادة) والتعديل، وتضمين اللوحة المطوّرة في `/devices` وتصحيح بث أحداث `INVENTORY` عبر `SSE`؛ اجتياز `inventoryReagentsSystem` (`7/7`)، `typecheck` (`0`)، `lint:boundaries` (`351/0`)، `test:domain` (`4/4`)، `test:security` (`7/7`)، `test:acceptance` (`1/1`)، `test:upgrade` (`5/5`)، `test:golden` (`6/6`)، و`npm run build` (`39/39` صفحة).

### Persistent Dual-Template Switcher for S.F.A (`CLASSIC_2PAGE` vs `ADVANCED_3PAGE`)

- **إضافة اختيار ثابت ودائم بين تقرير السائل المنوي السابق والحالي المتقدم (`apps/web/src/lib/semenReportModel.ts`, `apps/web/src/lib/labStoreTypes.ts`, `apps/web/src/lib/repos/settingsLicenseRepo.ts`, `apps/web/src/components/LabContext.tsx`, `apps/web/src/components/workstations/SemenFormModal.tsx`, `apps/web/src/app/api/samples/[id]/print/sfa/SfaPrintTemplate.ts`, `apps/web/src/app/settings/page.tsx`, `tests/unit/patientSelectionAndDiagnosticReports.test.ts`):**
  - إضافة إعداد `sfaReportTemplate` (`'CLASSIC_2PAGE' | 'ADVANCED_3PAGE'`) داخل `Settings.extendedJson` (بدون تعديل مخطط قاعدة البيانات) ومزامنته دائماً مع `SQLite` وشبكة `LAN` والنسخ الاحتياطي.
  - إضافة شريط تبديل مباشر داخل فورمة السائل المنوي (`SemenFormModal`) يتيح لصاحب المختبر المقارنة الحية الفورية في المعاينة والاختيار الثابت بين **«التقرير السابق (صفحتان كلاسيكي)»** و**«التقرير الحالي المتقدم (3 صفحات + رسوم تشريحية)»** مع زر تبديل مماثل في `/settings`.
  - دعم القالبين بالكامل في محرك الطباعة والـ `PDF` (`SfaPrintTemplate.ts`): يطبع `CLASSIC_2PAGE` التصميم الكلاسيكي ذي الصفحتين دائماً (دون صفحة ثالثة أو مخطط دائري)، ويطبع `ADVANCED_3PAGE` التقرير المتقدم الكامل بجدول `Total No.` والمخطط الدائري والصفحة الثالثة للرسوم التشريحية الأربع؛ مع اجتياز `patientSelectionAndDiagnosticReports` و`semenReportRedesign` و`lint:boundaries` (`351/0`) و`test:domain` (`4/4`) و`0` أخطاء أنواع في نطاق التعديل.

### English Default Normal Range Category Labels (Print, Results & Reference Ranges Editor)

- **توحيد فئات النسب الطبيعية (`Normal Range`) باللغة الإنكليزية افتراضياً (`packages/domain/src/rangeClassification.ts`, `packages/data/src/catalog/{catalogData,catalogSync}.ts`, `apps/web/src/components/catalog/ReferenceRangesEditor.tsx`, `apps/web/src/app/settings/page.tsx`, `apps/web/src/app/api/samples/[id]/print/PrintBody.ts`, `apps/web/src/widgets/unified-workspace/ui/ResultsGridPanel.tsx`, `apps/web/src/app/patients/page.tsx`, `tests/unit/englishNormalRangeLabels.test.ts`, `tools/run_test_suite.mjs`):**
  - إضافة دوال المجال المشتركة `isGenericReferenceRangeLabel` و`normalizeStandardRangeLabelToEnglish` و`normalizeStandardRangeLineToEnglish` في `packages/domain/src/rangeClassification.ts` لتحويل فئات النسب القياسية (`للرجال`/`رجال` ← `Male`، `للنساء`/`نساء` ← `Female`، `أطفال`/`للأطفال` ← `Children`، `حديثي الولادة` ← `Newborn`، `رضع` ← `Infants`، `بالغين` ← `Adults`، `كبار السن` ← `Elderly`، `حوامل` ← `Pregnant`، `غير حوامل` ← `Non-pregnant`، وإخفاء تسميات العموم مثل `للجميع`/`المعدل الطبيعي العام`/`General`) مع الحفاظ التام على النصوص المخصصة الحرة (`verbatim`).
  - تحديث محرر النسب الطبيعية `ReferenceRangesEditor.tsx` وصفحة `settings/page.tsx` بحيث يولّد النقر على القوالب السريعة (`للجميع`، `رجال / نساء`، `رجال / نساء / أطفال`، الفحوصات النوعية) أو إضافة فئة جديدة أو تبديل الجنس (`ذكر`/`أنثى`) تسميات إنكليزية مباشرة (`Male`, `Female`, `Children`, `General`) وتطبيع التسميات العربية القياسية القديمة تلقائياً عند الفتح والحفظ.
  - ضمان عرض `Normal Range` باللغة الإنكليزية الخالصة في تقارير الطباعة (`PrintBody.ts` حتى للصفوف القديمة المحفوظة بـ `isUserEdited: true`) وشاشات إدخال النتائج (`ResultsGridPanel.tsx` و`patients/page.tsx`)، وتنظيف 152 تسمية افتراضية في `catalogData.ts` و`catalogSync.ts`؛ اجتياز `englishNormalRangeLabels` (`4/4`)، `issue2_deleteReaddVerbatimPrint` (`5/5`)، `typecheck` (`0`)، `lint:boundaries` (`333/0`)، `test:domain` (`4/4`)، و`test:golden` (`6/6`).

### Default Report Designer & Print Settings Presets

- **تحديث الإعدادات الافتراضية لتصميم التقرير والطباعة (`apps/web/src/lib/repos/settingsLicenseRepo.ts`, `apps/web/src/components/LabContext.tsx`, `apps/web/src/lib/labStoreTypes.ts`, `apps/web/src/components/workspace/PaperDesignerV2.tsx`, `apps/web/src/components/LabOnboardingModal.tsx`, `tools/build-standalone-installer.js`, `tools/build-legacy-installer.js`, `tests/unit/previewHeaderSelection.test.ts`):**
  - اعتماد القيم الافتراضية الجديدة في `DEFAULT_SETTINGS_SNAPSHOT` و`DEFAULT_LAB_PROFILE` وحقول التهيئة: قالب الترويسة `SUSPENDED_WAVE_ORB` (`suspended_wave_orb`)، لوحة الألوان الذهبي البغدادي (`primaryColor: '#1e3a8a'`, `secondaryColor: '#b45309'`, `headerBgColor: '#1e3a8a'`, `labNameColor: '#1e3a8a'`)، بطاقة المريض `cards`، نمط الجدول `clean_lines`، مقاس `A4`، هوامش `topMarginMm: 6`, `bottomMarginMm: 5`, `leftMarginMm: 3`, `rightMarginMm: 3`, `headerPaddingY: 6`، وترويسة `DIGITAL`.
  - تفعيل العلامة المائية النصية افتراضياً (`enableWatermark: true`, `watermarkType: 'TEXT'`, `watermarkOpacity: 0.23`, `watermarkAngle: -30`, `watermarkSize: 75`) وتعطيل التذييل والتوقيع و`QR` والباركود ومؤشر المعدل وتجميع الفئات وتظليل الصفوف (`showFooter: false`, `showFooterSignature: false`, `enableQrCode: false`, `showBarcode: false`, `showRangeBar: false`, `groupByCategory: false`, `tableZebraStriping: false`) مع `tableRowBorders: true`, `tableRowSpacing: 'RELAXED'`, `printRangeScope: 'APPLICABLE_ONLY'`.
  - اعتماد خط `Almarai` ومقياس `LARGE` (`testNameFontSize: 13.5`, `resultValueFontSize: 13.5`, `unitFontSize: 12`, `refRangeFontSize: 12`, `specialFormFontSize: 14`, `patientNameFontSize: 14.5`, `patientInfoFontSize: 12`, `resultValueFontWeight: 'bold'`) وتنسيق اسم المختبر في الترويسة (`labNameFontSize: 25`, `labNameAlignment: 'CENTER'`, `labNameStyle: 'BOLD'`).
  - تحديث معالج التهيئة الأولية `LabOnboardingModal` وسكربتات تصفير قاعدة البيانات للمثبتين (`build-standalone-installer.js`, `build-legacy-installer.js`) وتمرير `showBarcode: true`/`enableQrCode: true` صراحة في حالة اختبار `PREPRINTED` داخل `previewHeaderSelection.test.ts`.

### CI Quality & Security Gates Dependency Fix (`tsx`, `bcryptjs`, `node-machine-id`)

- **إصلاح فشل بوابة `GitHub Actions CI` أثناء `npm ci` واختبارات المجال والأمان (`package.json`, `package-lock.json`, `tools/run_test_suite.mjs`):**
  - إعلان حزمة `tsx` (`^4.23.1`) في `devDependencies` الجذرية وحزمتَي `bcryptjs` (`^2.4.3`) و`node-machine-id` (`^1.1.12`) في `dependencies` الجذرية ومزامنة مدخلات `packages[""]` في `package-lock.json` دون تغيير أي إصدارات أخرى؛ لمنع إزالتها أثناء `npm ci` (بعد تقاعد مجلد `apps/server`) وضمان نجاح `Run Domain Unit Tests` و`Run Security Regression Tests` (`phase2_auth_rbac.test.ts`) على GitHub Actions.
  - تحديث المسار الاحتياطي في `resolveTsxCli()` داخل `tools/run_test_suite.mjs` ليدعم `tsx/cli` (المُصدّر رسمياً في `tsx@4.23.1`) مع الإبقاء على المسار السابق كخيار ثانٍ.
  - التحقق بنجاح عبر `npm ci --dry-run` (`0` إزالات حرجة)، `npm ls tsx bcryptjs node-machine-id`، `lint:boundaries` (`333/0`)، `test:domain` (`4/4`)، `test:security` (`7/7`)، و`verify_build_version.js --strict --allow-same-version`.

### Tube-Level Barcode System, Dedicated Thermal Label Printing, Phlebotomy Station & USB/Analyzer Integration

- **محرك تصنيف الأنابيب الموحّد وفق معيار السحب العالمي (`packages/domain/src/tubeCatalog.ts`, `packages/domain/src/index.ts`, `apps/web/src/widgets/unified-workspace/lib/tubeBadges.ts`):**
  - توحيد تصنيف كافة الأنابيب والعبوات الطبية (`BLOOD_CULTURE`, `CITRATE`, `SST`, `SST_HORMONES`, `PLAIN`, `HEPARIN`, `EDTA`, `ESR_BLACK`, `FLUORIDE`, `URINE`, `STOOL`, `SEMEN`, `SWAB`, `ALIQUOT`) وفق ترتيب السحب العالمي `CLSI GP41 Order of Draw` مع أولوية `TestCatalog.tubeType` وفصل أنبوب سيروم الهرمونات والمناعة افتراضياً (`splitHormonesTube: true`) مع قابلية التبديل والتقسيم التلقائي عند تجاوز الحد الأقصى للفحوصات/أنبوب.
- **كيان الأنابيب الدائم `SampleTube` ومسارات API ودورة حياة السحب (`apps/web/prisma/schema.prisma`, `apps/web/src/lib/dbMigration.ts`, `apps/web/src/lib/repos/tubeRepo.ts`, `apps/web/src/lib/backupEngine.ts`, `tools/anonymize-db.mjs`, `apps/web/src/app/api/samples/[id]/tubes/route.ts`, `apps/web/src/app/api/tubes/[tubeId]/route.ts`, `apps/web/src/app/api/tubes/lookup/route.ts`, `apps/web/src/app/api/tubes/queue/route.ts`):**
  - إضافة جدول `SampleTube` المفهرس بباركود فريد لكل أنبوب (`SCALE_SCHEMA_VERSION = 149`) مع دورة الحياة الكاملة (`PENDING_DRAW` ← `COLLECTED` ← `RECEIVED` ← `IN_ANALYSIS` ← `REJECTED`)، وتوليد أنبوب إعادة سحب تلقائي (`RECOLLECT`) عند الرفض، ودعم الأنابيب الإضافية (`Aliquot`) وعداد الطباعة وتدقيق `AuditLog` والشمول الكامل في النسخ الاحتياطي `.labbak` وإخفاء الهوية الجنائي `anonymize-db.mjs`.
- **الطباعة الحرارية الصامتة المخصصة ومعايرة الملصقات (`apps/web/src/lib/barcodeQr.ts`, `apps/web/src/app/api/samples/[id]/barcode/route.ts`, `apps/web/src/app/api/barcode/test-label/route.ts`, `apps/web/src/lib/printHelper.ts`, `apps/desktop/main.js`):**
  - ترقية `generateRealCode128Svg` بـ `Quiet Zone` قياسي (`10×`) ودعم تلقائي لـ `Code-128C` عالي الكثافة للأكواد الرقمية؛ وتوجيه طباعة الباركود بصمت (`0-Dialog`) إلى طابعة الباركود الحرارية المخصصة بمقاسات دقيقة بالـ `microns` في Electron (`50×25mm` افتراضياً + `50×30`, `40×25`, `40×20`, `38×25`, `60×40` ومخصص) مع معايرة `X/Y` وملصق اختبار معايرة وتنسيقات باركود متوافقة مع أجهزة التحليل (`1042-1`, `104201`, `S1042-1`, `S1042`).
- **شريحة FSD للباركود، محطة سحب الدم `/phlebotomy`، قارئ USB، ومطابقة أجهزة التحليل (`apps/web/src/features/barcode-labels/*`, `apps/web/src/app/phlebotomy/page.tsx`, `apps/web/src/widgets/unified-workspace/ui/{UnifiedActionBar,ReceptionHeader,ReceptionSidebar}.tsx`, `apps/web/src/app/{patients,settings}/page.tsx`, `apps/web/src/components/GlobalQuickBar.tsx`, `apps/web/src/lib/repos/deviceRepo.ts`, `tests/unit/tubeBarcodeSystem.test.ts`):**
  - إضافة زر `باركود (F6)` (طباعة صامتة فورية) و`Shift+F6` / نافذة إدارة الأنابيب `BarcodePrintModal` والطباعة التلقائية الاختيارية عند الحفظ، وتبويب `ملصقات وباركود الأنابيب` وعمود تخصيص الأنبوب في `/settings`، وصفحة محطة سحب العينات `/phlebotomy` مع وضع الاستلام السريع بمسح قارئ الباركود USB، ومطابقة أجهزة التحليل `ASTM/HL7` لباركود الأنبوب مباشرة مع تحويله تلقائياً إلى `IN_ANALYSIS` والتوافق الخلفي الكامل؛ اجتياز `tubeBarcodeSystem.test.ts` (`15/15`)، `typecheck` (`0`)، `lint:boundaries` (`333/0`)، `test:domain` (`4/4`)، `test:security` (`7/7`)، `test:acceptance` (`1/1`)، `test:upgrade` (`5/5`)، `test:golden` (`6/6`)، و`npm run build`.

### Doctor Commissions System, Weekly/Monthly Reports, Payout Vouchers & WhatsApp HD Image Delivery

- **نظام نسب الأطباء المحيلين والتقارير الأسبوعية والشهرية (`apps/web/src/lib/doctorCommissionReport.ts`, `apps/web/src/lib/htmlToImageRenderer.ts`, `apps/web/src/lib/repos/doctorCommissionRepo.ts`, `apps/web/src/lib/repos/financialRepo.ts`, `apps/web/src/lib/repos/index.ts`):**
  - احتساب نسب الأطباء على صافي قيمة التحاليل بعد الخصم (`Sample.doctorCommission`) دون تعديل مخطط قاعدة البيانات `schema.prisma`.
  - دعم التقارير الأسبوعية (أسبوع العمل العراقي: السبت–الجمعة مع تنقّل بين الأسابيع)، والشهرية (أي شهر/سنة)، والفترة المخصصة (`من - إلى`)، والتراكمي الكامل، مع فصل واضح بين مستحق الفترة والرصيد المتبقي الكلي.
  - بناء مولّد كشوفات عربية رسمية بترويسة وشعار المختبر بوضعين (`كشف مفصّل بالمرضى والتحاليل` و`ملخص إجمالي فقط`) مع تقسيم تلقائي إلى صفحات `.report-card` وتشفير صارم ضد `XSS` وتوليد صور `PNG/JPG` عالية الدقة (`2x Retina` عبر Electron/Puppeteer) وملفات `PDF` و`Excel CSV`.
- **سندات صرف عمولات الأطباء والربط التلقائي بالصندوق (`apps/web/src/app/api/doctors/commissions/route.ts`, `apps/web/src/app/api/doctors/[id]/report/route.ts`, `apps/web/src/app/api/doctors/[id]/payouts/route.ts`, `apps/web/src/app/api/doctors/route.ts`):**
  - تسجيل سندات صرف متسلسلة (`FinancialTransaction` بنوع `DOCTOR_COMMISSION`) مرتبطة آلياً بسجل حركات الصندوق و`DailyFinancialSummary` مع إمكانية إلغاء السند وسجل تدقيق `AuditLog`، وإصلاح توافق حقل `commissionPercent` / `commissionRate`.
- **إرسال تقارير الأطباء عبر واتساب وواجهة `نسب الأطباء` (`apps/web/src/app/api/doctors/[id]/whatsapp/route.ts`, `apps/web/src/components/financials/DoctorCommissionsPanel.tsx`, `apps/web/src/app/financials/page.tsx`, `tests/unit/doctorCommissionsSystem.test.ts`):**
  - إضافة تبويب `نسب الأطباء` الكسول في `/financials` وربط `/doctors` للفتح المباشر عليه، مع نافذة إرسال واتساب تتيح اختيار أي طبيب وتعديل الرقم ونص الملخص العربي ومعاينة وإرسال صورة التقرير عالية الدقة عبر واتساب ويب المدمج (`Outbox`) أو واتساب سطح المكتب / المشاركة المباشرة.
  - اجتياز `tests/unit/doctorCommissionsSystem.test.ts` (`9/9`)، `typecheck` (`0`)، `lint:boundaries` (`320/0`)، `test:domain` (`4/4`)، `test:security` (`7/7`)، `test:acceptance` (`1/1`)، `test:upgrade` (`5/5`)، `test:golden` (`6/6`)، و`npm run build` (`38/38` صفحة).

### Patient Selection Fix, Evidence-Based CBC/SFA Diagnostic Reports & S.F.A Detailed Morphology Upgrade

- **إصلاح مؤشر الاختيار التلقائي في سجل المرضى (`apps/web/src/widgets/unified-workspace/lib/intakeAutoSave.ts`, `apps/web/src/widgets/unified-workspace/index.ts`, `apps/web/src/widgets/unified-workspace/ui/UnifiedActionBar.tsx`, `apps/web/src/app/patients/page.tsx`):**
  - تسجيل معرّف آخر عينة محفوظة (`recordLastSavedSampleId` / `consumeLastSavedSampleId`) وإضافة دالة `resolvePatientsLogSelectedSampleId` لضمان وضع المؤشر فوراً على آخر مريض تم تسجيله عند الانتقال من الاستقبال إلى `/patients` بدلاً من الاحتفاظ بالتحديد القديم (المريض الثاني)، مع الحفاظ على التحديد اليدوي أثناء التصفح وتمرير البطاقة للعرض تلقائياً (`scrollIntoView`).
- **محرك التقارير التشخيصية التلقائية والاختيارية لـ `CBC` و`S.F.A` مع التفعيل/الإيقاف (`packages/domain/src/cbcDiagnostics.ts`, `packages/domain/src/semenDiagnostics.ts`, `packages/domain/src/index.ts`, `apps/web/src/components/workstations/DiagnosticReportControl.tsx`, `apps/web/src/components/workstations/CbcModal.tsx`, `apps/web/src/app/api/samples/[id]/print/cbc/CbcPrintTemplates.ts`, `apps/web/src/lib/labStoreTypes.ts`, `apps/web/src/lib/repos/settingsLicenseRepo.ts`, `apps/web/src/components/LabContext.tsx`, `apps/web/src/app/settings/page.tsx`):**
  - بناء محركَي تشخيص طبي صافيَين بالإنجليزية فقط استناداً إلى `WHO (2024)` و`Dacie & Lewis` و`ICSH` و`Mentzer Index` (لـ `CBC`) و`WHO 6th Edition (2021)` (لـ `S.F.A`) مع `14` تقريراً بديلاً جاهزاً لكل فحص.
  - إضافة مفتاحَي تفعيل/إيقاف دائمَين داخل `Settings.extendedJson` (`enableCbcDiagnosticReport` و`enableSfaDiagnosticReport` — **مغلقان افتراضياً `false`**) ومفاتيح تحكم فورية داخل فورمتَي `CBC` و`S.F.A`؛ وعند الإيقاف يُحجب التقرير التشخيصي تماماً من المعاينة والطباعة والـ `PDF` عبر كافة قوالب `CBC` الـ 13 وتقرير `S.F.A`.
- **ترقية فورمة وتقرير السائل المنوي (`S.F.A`) بالمعايير الناقصة والصفحة الثالثة التكيفية للرسوم التشريحية (`apps/web/src/lib/semenReportModel.ts`, `apps/web/src/lib/semenSvgIllustrations.ts`, `apps/web/src/components/workstations/SemenFormModal.tsx`, `apps/web/src/app/api/samples/[id]/print/sfa/SfaPrintTemplate.ts`, `apps/web/src/app/api/samples/[id]/print/PrintBody.ts`, `tests/unit/patientSelectionAndDiagnosticReports.test.ts`):**
  - إضافة `Collection Time` و`Fructose` والمديات المرجعية (`Reference Ranges`) وعمود `Total No. (million/ejac)` في جدول الحركة وتفريعات التشوهات الكاملة (`Head`: Tapered/Pyriform/Round/Amorphous/Vacuolated/Others؛ `Neck/Midpiece`: Bent neck/Asymmetrical/Thick insertion/Others؛ `Tail`: Short/Bent/Coiled؛ `Micro Spermia`) مع جمع تلقائي.
  - إضافة المخطط الدائري للحركة (`PR/NP/IM Pie Chart`) وتعريفات `WHO` المصحّحة في الصفحة الثانية، وصفحة ثالثة تكيفية (`page 3 from 3`) لتفصيل التشوهات ومخطط الأعمدة (`Abnormal Forms Bar Chart`) واللوحات التشريحية المتجهية الأربع (`Head/Neck/Tail/Micro SVG`)؛ واجتياز `patientSelectionAndDiagnosticReports.test.ts` و`semenReportRedesign.test.ts` و`cbcGeneralRanges.test.ts` و`intakeAutoSave.test.ts` و`typecheck` (`0`) و`lint:boundaries` (`312/0`) و`test:domain` (`4/4`) و`test:golden` (`6/6`) و`build`.

### Wave 4B (AppData Path Safety, Atomic IPC Pre-Update Restore, Zero-PHI Diagnostics & Pilot/Kill-Switch Rollout)

- **حماية مسار `userData` في `Electron` وتحصين مثبّتَي `NSIS` (`apps/desktop/main.js`, `apps/desktop/package.json`, `apps/desktop/installer.nsh`, `apps/desktop/installer-legacy.nsh`):**
  - إصلاح `verifyCanonicalUserDataGuard` للبحث نسبةً إلى `%APPDATA%` (`app.getPath('appData')`) بدلاً من `path.dirname(canonicalUserData)` (مع شمول `@lab-manager/desktop` والاسم الكامل للمنتج) ورصد حالة `missing_db_with_live_artifacts` عند غياب القاعدة مع وجود آثار بيانات حية، وإيقاف البذر التلقائي `seedSqliteDatabaseSync` بالكامل عند أي شذوذ مع حوار استرداد عربي أصلي آمن (`handleUserDataGuardAnomaly`).
  - تعيين `"deleteAppDataOnUninstall": false` صراحةً في `apps/desktop/package.json`، وتوحيد تنظيف `LabryoLIMS.exe` والمنافذ الاحتياطية `FALLBACK_PORTS` في `customInit`/`customUnInstall` بمثبّتَي `installer.nsh` و`installer-legacy.nsh`، وحقن `LABRYO_APP_VERSION` في مسارات التطوير الاحتياطية، وتوسيع مهلة الإغلاق اللطيف إلى `4000ms`/`1500ms` وحماية مراقبَي الخلفية بـ `isRestoreInProgress`.
- **تحصين النسخ الاحتياطي قبل التحديث والاستعادة الذرّية الآمنة عبر `Electron IPC` (`apps/desktop/services/updateService.js`, `apps/desktop/services/recoveryService.js`, `apps/desktop/preload.js`, `apps/web/src/app/api/internal/shutdown/route.ts`, `apps/web/src/lib/backupEngine.ts`, `apps/web/src/components/settings/DesktopRecoveryAndDiagnosticsPanel.tsx`, `apps/web/src/app/settings/page.tsx`):**
  - ترقية `createPreUpdateBackup` لحساب بصمة `SHA-256` وكتابة بيان `pre_update_<stamp>_manifest.json` ذرّياً والتحقق من نسخ قاعدة البيانات الأساسية، وتفعيل إيقاف خدمات ويندوز قبل مهلة التهدئة (`4000ms`) وإلغاء النسخ الممزّق تلقائياً عند بقاء `lab.db.lock` ممسوكاً بعملية حية، وتخطي النسخ المحلي في وضع `LAN Client`، وتوسيع مهلة `/api/internal/shutdown` إلى `3000ms`/`3500ms` واستثناء `pre_update_*` و`safety_restore_*` من قائمة وتنظيف `backupEngine.ts`.
  - إنشاء `apps/desktop/services/recoveryService.js` وقناتي IPC (`backup:list-pre-update`, `backup:restore-pre-update`, `recovery:restore-progress`) بحراسة `loopback` ورفض عملاء `LAN`: فحص مؤقت معزول بنزع البادئة وتشغيل `PRAGMA wal_checkpoint(TRUNCATE)` و`PRAGMA quick_check` و`SHA-256` قبل لمس القاعدة الحية ← تأكيد مزدوج ← إيقاف الخدمات ← حفظ نسخة أمان `safety_restore_<ts>` ← استبدال ذرّي على نفس القرص مع تراجع تلقائي كامل عند أي فشل في التشغيل أو `/ready?db=1`.
- **تصدير حزمة التشخيص الآمنة الخالية تماماً من بيانات المرضى (`Zero-PHI`) ونظافة السجلات (`apps/desktop/services/diagnosticsService.js`, `apps/web/src/app/api/internal/diagnostics-meta/route.ts`, `apps/web/src/lib/whatsappWebEngine.ts`, `apps/web/src/app/api/whatsapp/diagnostic-log/route.ts`, `apps/web/src/components/common/RemoteSupportModal.tsx`):**
  - إنشاء `diagnosticsService.js` بكاتب `PKZIP` أصلي خالٍ من أي اعتماديات إضافية (`zlib.deflateRawSync` + `CRC32`) ومُنقّح متعدد المراحل لأرقام الهواتف والأسماء و`JID` والرموز والأسرار وإطارات `HL7/ASTM` وبوابة تدقيق ذاتي `assertZeroPhiBundle`، وربط مسار `GET /api/internal/diagnostics-meta` المحمي بالـ `loopback` وسر `x-labryo-bridge-secret` (بمقارنة زمنية ثابتة وقائمة بيضاء صارمة لمفاتيح `SystemKV` فقط).
  - حجب رقم واسم حساب واتساب في `whatsappWebEngine.ts`، وتأمين `/api/whatsapp/diagnostic-log` بالـ `loopback` وقائمة حقول غير حساسة، واستبدال `'v2.1.8'` المتقادم بـ `APP_RUNTIME_VERSION` مع زر «تصدير حزمة تشخيص آمنة (بدون بيانات مرضى)» في `RemoteSupportModal.tsx` و`DesktopRecoveryAndDiagnosticsPanel.tsx`.
- **قناة التجربة المبكرة (`Pilot / Beta`)، مفتاح الإيقاف الفوري (`Kill-Switch`) وسياسة `--modern-only` (`apps/desktop/services/updateService.js`, `tools/deploy/publish_desktop_release.js`, `apps/web/src/components/common/UpdateNotificationBanner.tsx`, `apps/web/src/components/LabContext.tsx`, `apps/web/src/app/api/version/check/route.ts`, `tests/unit/desktopRecoveryAndDiagnostics.test.ts`, `tests/unit/desktopResilienceAndUpdater.test.ts`, `tests/security/phase1_db_and_shutdown.test.ts`, `tools/run_test_suite.mjs`):**
  - دعم `--channel=beta` (`prerelease: true` مع `beta.yml`+`latest.yml` دون تعديل `latest.json` الإنتاجي) وحقل `rollout` (`paused`/`blockedVersions`) في `latest.json` ومفتاح الإيقاف الفوري في `updateService.js`، وتصحيح روابط التحميل اليدوي لتستخدم الوسم المحدد `/releases/download/v<ver>/...`، ومنع رفع `legacy.yml` يتيم بلا مثبّت `Universal` مطابق مع تراجع نظيف للنسخة القديمة عند `404`، وتصحيح فلتر `.exe` في `/api/version/check` ونص زر «لاحقاً» في `UpdateNotificationBanner.tsx` وملاحظات الموجة 4A البسيطة (`LabContext.tsx` و`CHANGELOG.md`).
  - إضافة حزمة الاختبارات الشاملة `tests/unit/desktopRecoveryAndDiagnostics.test.ts` (`6/6`) وتوسيع `desktopResilienceAndUpdater.test.ts` واجتياز كافة بوابات `npm run verify` (`typecheck` `0`، `lint:boundaries` `308/0`، `test:domain` `4/4`، `test:unit` `45/45`، `test:security` `7/7`، `test:acceptance` `1/1`، `test:upgrade` `5/5`، `test:golden` `6/6`، `build` `38/38` وحزمة `/` `196 kB`) و`verify_build_version.js --strict --allow-same-version`.

### Wave 4A (SQLite SoT, Versioned Browser Cache, CBC Conflict-Safe Sync & LAN Version Handshake)

- **مصدر الإصدار المتوافق مع Edge وترويسات التوافق الشبكي على LAN (`apps/web/src/lib/appVersion.ts`, `apps/web/src/middleware.ts`, `apps/web/src/lib/networkDeviceManager.ts`, `apps/web/src/app/api/version/check/route.ts`, `apps/web/src/app/api/network/events/route.ts`, `apps/web/src/app/api/{tests,doctors,samples,specialties,financials/summary,financials/ledger}/route.ts`, `tools/verify_build_version.js`, `tools/build-standalone-installer.js`, `tests/unit/releaseGuard.test.ts`):**
  - إنشاء `apps/web/src/lib/appVersion.ts` (ملف إصدار إلزامي خامس متوافق مع Edge Runtime ومدمج في `verify_build_version.js --strict` و`build-standalone-installer.js` و`releaseGuard.test.ts`) وإزالة كافة القيم الثابتة المتقادمة `'v1.1.3'` في `/api/version/check` و`settingsLicenseRepo.ts`.
  - إضافة الترويسات الإضافية الخالية من أي تغيير في عقود JSON (`x-labryo-version`, `x-labryo-schema-version`, `x-labryo-min-client-version`) عبر `apps/web/src/middleware.ts`، وتصدير `getServerBootId()` وتضمين `serverBootId` في إطارات `ETag` للمسارات المخبأة وإطار `connected` في بث `SSE` (`/api/network/events`).
- **مصافحة الإصدار وتطهير الكاش المرتبط بالإصدار على المتصفح (`apps/web/src/lib/versionHandshake.ts`, `apps/web/src/lib/api.ts`, `apps/web/src/lib/catalogCache.ts`, `apps/web/src/components/NetworkSyncProvider.tsx`, `apps/web/src/components/common/UpdateNotificationBanner.tsx`):**
  - إنشاء `versionHandshake.ts` لفحص ترويسات الخادم في `api.ts` (قبل `304`/الأخطاء وبعد إعادة المحاولة) و`LabContext.tsx`، وتطهير مفاتيح الفئة (D) تلقائياً (`labryo_cached_tests`, `labryo_cached_panels`, `labryo_cached_doctors`, `labryo_cached_frequencies`, `labryo_catalog_version`, `labryo_server_catalog_version`, `labryo_test_frequencies`) عند اختلاف `APP_RUNTIME_VERSION` مع حماية منع حلقة إعادة التحميل (`labryo_version_reload_guard` لمدة 60 ثانية) ودعم توافق عميل سطح المكتب القديم `ia32 v2.4.6` بدون حجب.
  - ربط `CATALOG_CACHE_EPOCH = ${APP_RUNTIME_VERSION}:${CATALOG_SYNC_VERSION}` وتقييد `labryo_server_catalog_version` بـ `${bootId}:${catalogVersion}` في `catalogCache.ts`، وتصفير `lastEventIdRef` وإبطال كاش `api.ts` و`catalogCache` وإطلاق `labryo:sync-reconnect` عند تغير `serverBootId` في `NetworkSyncProvider.tsx` مع شريط تنبيه غير حاجب عند تغيّر إصدار السيرفر؛ وتحديث `UpdateNotificationBanner.tsx` لاستخدام `hasPendingIntakeChanges()` و`flushIntakeBeforeNavigation(5000)`.
- **تثبيت `SQLite` كمصدر حقيقة وحيد للإعدادات المشتركة والمفضلات وتكوين CBC المقاوم للتعارض (`apps/web/src/components/LabContext.tsx`, `apps/web/src/lib/repos/settingsLicenseRepo.ts`, `apps/web/src/app/api/settings/route.ts`, `apps/web/src/lib/cbcDeviceConfig.ts`, `apps/web/src/components/workstations/CbcModal.tsx`, `apps/web/src/components/workspace/PaperDesignerV2.tsx`, `apps/web/src/components/common/PrintPreviewModal.tsx`, `apps/web/src/app/settings/page.tsx`, `apps/web/src/widgets/unified-workspace/model/useUnifiedWorkspace.ts`, `tests/unit/step4_stateAndLanHandshake.test.ts`, `tests/unit/phase2FrontendPerf.test.ts`, `tools/run_test_suite.mjs`):**
  - تحويل `lab_profile_settings` إلى كاش قراءة موسوم بالإصدار مع `reconcileAuthoritativeServerSettings` (دون إرسال الكاش القديم للخادم، ومع تجاوز حارس الـ revision عند الإقلاع البارد وإعادة الاتصال)، وإزالة كافة مواضع الكتابة المزدوجة `syncRemote=false` والبيانات التجريبية الثابتة في `PaperDesignerV2.tsx`، وإضافة تفريغ `keepalive` عند إلغاء التركيب في `settings/page.tsx`، ومعرّف محطة ثابت `labryo_workstation_id` مع تراجع نظيف عند فشل الحفظ في `PrintPreviewModal.tsx`.
  - تفعيل عملية المفضلات الذرّية `favoriteTestOp` على الخادم (`settingsLicenseRepo.ts`) لمنع تعارض جهازين متزامنين، وجعل خريطة التكرارات `frequencyMap` مرجعية من السيرفر مع دلتا جلسة بالذاكرة فقط (`sessionFreqDeltaRef`) دون تظليل `localStorage`.
  - ترقية `cbcDeviceConfig.ts` و`CbcModal.tsx` لعكس جميع الأجهزة الخمسة بالكامل وحذف المفاتيح غير الموجودة عند استعادة الإعدادات، وإضافة ترحيل CBC لمرة واحدة آمن ضد التعارض (`cbcConfig._migrationV1`, أرشيف `labryo_cbc_legacy_backup_v1`, وحارس `expectedSettingsRevision` مع استجابة `HTTP 409 CBC_MIGRATION_CONFLICT` وشريط اختيار مرئي في `CbcModal.tsx`)؛ مع حزمة اختبارات `step4_stateAndLanHandshake.test.ts` (`8/8` نجاح) واجتياز `npm run verify` و`verify_build_version.js --strict` بالكامل.

### Wave 3 (Append-Only Catalog Sync, Opt-In Migrations & ConfigLock v2)

- **مزامنة الكتالوج الإلحاقية الصارمة وتوحيد `CATALOG_SYNC_VERSION` وحفظ الأقسام الخام (`packages/domain/src/catalogVersion.ts`, `packages/domain/src/index.ts`, `packages/data/src/catalog/catalogData.ts`, `packages/data/src/catalog/catalogSync.ts`, `apps/web/src/lib/catalogCache.ts`, `apps/web/src/lib/sqliteSync.ts`, `apps/web/src/lib/repos/catalogRepo.ts`, `apps/web/src/lib/repos/sampleRepo.ts`, `apps/web/src/lib/prisma.ts`, `apps/web/src/app/settings/page.tsx`):**
  - توحيد مصدر `CATALOG_SYNC_VERSION = '2026-11-27-v253-append-only'` داخل `packages/domain/src/catalogVersion.ts` وإعادة تصديره عبر `@lab-manager/domain` و`@lab-manager/data` واستيراده مباشرة في `catalogCache.ts` دون أي زيادة في حزمة `/` (`196 kB`) وبصفر انتهاكات `lint:boundaries`.
  - تحويل `ensureSqliteCatalogSynced` (`catalog:appendSyncVersion`) و`reconcileStoreTestsInMemory` إلى الوضع الإلحاقي الصارم (`Append-Only`): إدراج الفحوصات القياسية المفقودة وشرائحها فقط (`update: {}`) مع احترام `catalog:userDeletedIds` (`active: false`) ومنع تعديل أو حذف أي صف قائم أو أسعاره أو أقسامه أو معدلاته الطبيعية، وحفظ الفئة الخام (`category`) في `catalogRepo.ts` و`sampleRepo.ts` و`sqliteSync.ts` وجميع مواضع `settings/page.tsx` دون تطبيع صامت.
  - إصلاح `Settings.printRangeScope` الافتراضي في `prisma.ts` إلى `'ALL'`، وتسجيل `globalForPrisma.walInitError` بدلاً من ابتلاع أخطاء الترحيل، واستدعاء `flushConfigLockSnapshot(rawPrisma)` قبل `checkpointDbWAL('TRUNCATE')` في `shutdownDbCleanly()`.
- **تحويل الترحيلات البصرية والكتالوجية إلى أدوات اختيارية للمالك (`apps/web/src/lib/dbMigration.ts`, `apps/web/src/app/api/tests/normalize-sections/route.ts`, `apps/web/src/app/api/tests/refresh-ranges/route.ts`, `apps/web/src/app/settings/page.tsx`):**
  - إزالة التشغيل التلقائي لـ `runEnglishSectionsAndLocksMigration` من `runBootUpgradeGuards`، وإضافة مسارَي `OWNER` اختياريَّين (`POST /api/tests/normalize-sections` و`POST /api/tests/refresh-ranges`) بدعم المعاينة (`dryRun: true`) وتخطي الفحوصات المقفولة وسجل تدقيق `AuditLog` وإبطال الكاش وبث `SSE` والتقاط لقطة `ConfigLock`، مع بطاقة «أدوات تحديث الدليل الاختيارية» في تبويب النظام بـ `settings/page.tsx`.
- **ترقية `ConfigLock v2` وتقرير الترقية الثنائي الخالي من `PHI` وتطهير بذرة المثبّتَين (`apps/web/src/lib/configLockSnapshot.ts`, `apps/web/src/lib/repos/settingsLicenseRepo.ts`, `tools/build-standalone-installer.js`, `tools/build-legacy-installer.js`, `package.json`, `tests/unit/catalogSync.test.ts`, `tests/unit/issue4_5_upgradePersistenceAndLocking.test.ts`):**
  - ترقية `ConfigLock` إلى المغلف `version: 2` (متوافق خلفياً مع `v1`) لالتقاط كامل أعمدة `Settings` الـ 29 + `extendedJson` الكامل (شاملاً `cbcRangeMode` و`cbcDemographicMatrix`) + خريطة الأسعار الكاملة `catalogPriceMap` بدون سقف `500` + كافة `lockedTests` و`ReferenceRange[]`، مع إصلاح الانحراف القيمي الدقيق عند `liveRev <= snapRev` وحماية التعديلات الأحدث عند `liveRev > snapRev` (`staleSnapshotWarning`)، وكتابة ملخص ترقية `Zero-PHI` مزدوج في `SystemKV['app:lastUpgradeReport']` و`<dataDir>/upgrade_report.json`، وتوسيع تطهير `SystemKV` في مثبّتَي `standalone` و`legacy`، ودمج `npm run test:upgrade` (`5/5 PASS`, `0` مخالفات) داخل `npm run verify`.

### Wave 2 (DB Anonymizer & Multi-Version Upgrade Test Gate — RED Baseline)

- **أداة إخفاء الهوية الجنائية لقواعد البيانات وبوابة اختبارات الترقية متعددة الإصدارات (`tools/anonymize-db.mjs`, `tests/unit/anonymizeDb.test.ts`, `tests/upgrade/upgrade_matrix.test.ts`, `package.json`):**
  - إنشاء أداة `tools/anonymize-db.mjs` (`npm run anonymize:db`) بدون أي مكتبات إضافية (اعتماد `@prisma/client` القائم) لنسخ وتجهيز قواعد بيانات العملاء لإجراء اختبارات الترقية بصفر بيانات شخصية (`Zero-PHI`): رفض التعديل الموضعي (`--in === --out`)، طيّ ملفات `WAL`/`SHM` على نسخة مؤقتة، الفحص الديناميكي لمخططات `v2.1.8..v2.5.2+`، تطهير كامل الـ 28 نموذجاً في `schema.prisma` (شاملاً `ResultArchive.testSummary` و`LabDevice.name` و`IncomingResult.sampleBarcode` و`OutboxJob.idempotencyKey` وقائمة بيضاء صارمة لـ `SystemKV` تحذف `staff:pin:*` و`Session` وأي مفاتيح غير مُدرجة مع إعادة توقيع `SHA-256` لـ `config:lockSnapshot`)، الحفاظ الحرفي 100% على `TestCatalog` و`ReferenceRange` و`TestPanel` وإعدادات القوالب والخطوط والشعار، ثم `patient_fts rebuild+optimize` و`VACUUM` و`PRAGMA quick_check` و`foreign_key_check` ومسح ثنائي للبايتات لإثبات `0` بقايا `PHI`.
  - إضافة اختبار الوحدة الجنائي الذاتي `tests/unit/anonymizeDb.test.ts` (نجاح 100% وفحص `0/35` رمز `PHI`/أسرار في بايتات الملف الناتج).
  - إنشاء بوابة اختبارات الترقية المعزولة `tests/upgrade/upgrade_matrix.test.ts` (`npm run test:upgrade`) عبر 5 نماذج تاريخية معزولة (`v2.1.8`, `v2.4.x`, `v2.5.0`, `v2.5.1`, و`v2.5.2 -> v2.5.3` مع حقن انحراف قسري لـ `ConfigLock`) + دعم تلقائي لقواعد العملاء المجهولة في `tests/upgrade/fixtures/real/`، وإثبات حالة **RED** الأساسية قبل الموجة 3 برصد `63` مخالفة انحراف حقيقية (`BUG-02`/`BUG-03`/`BUG-04`/`BUG-05`).

### Wave 1 (Release Guards, Hygiene & Test Readiness)

- **تحصين خط الإصدار والبناء ونظافة المستودع (`.github/workflows/release.yml`, `.gitignore`, `tools/build-standalone-installer.js`, `tools/build-legacy-installer.js`, `tools/deploy/publish_desktop_release.js`, `tools/verify_build_version.js`, `tools/publish_release.js`, `apps/desktop/package.json`, `apps/desktop/electron-builder-legacy.json`, `tests/unit/releaseGuard.test.ts`):**
  - تعطيل التشغيل التلقائي على وسوم `v*.*.*` في `.github/workflows/release.yml` (تحويله إلى `workflow_dispatch` مع حارس فشل فوري يوجّه إلى خط البناء والنشر المحلي الرسمي نحو `hasden1999/lab-releases`) لمنع نشر حزم غير مطهّرة على المستودع المصدري `labory`.
  - إضافة وتصدير حارس `assertReleaseGitAndVersionGuard` في `tools/build-standalone-installer.js` وربطه في `run()` وفي `tools/deploy/publish_desktop_release.js:runCli()` (بما يشمل `npm run deploy:publish`) لفرض تطابق الإصدار عبر كافة ملفات الإصدار (`package.json`, `apps/{desktop,web}/package.json`, `packages/core/src/version.ts` وتلقائياً `apps/web/src/lib/appVersion.ts` عند وجوده) ومنع النشر من شجرة `Git` غير نظيفة أو بدون وسم `vX.Y.Z` مطابق ومدفوع على `origin` مع دعم إصدارات `beta` التجريبية ووضع `--legacy-only`.
  - ترقية `tools/verify_build_version.js` للتحقق من `packages/core/src/version.ts` (و`appVersion.ts` إن وُجد) وإضافة وضع `--strict` بدون تعديل صامت، وتعطيل سكربت `tools/publish_release.js` القديم بشكل غير تدميري.
  - سد فجوات `.gitignore` وفلاتر تنظيف المثبّتَين (`isSensitive` و`extraResources.filter`) لكل من `.env.*` (باستثناء `.env.example`) و`outbox_media/` و`device_bridge_spool.ndjson` و`lab_store*` و`pre_update_*` و`display-zoom.json` و`*.db.lock` و`config_lock_snapshot.json` و`network_devices.json` و`network_server_id.txt` و`updater_settings.json` و`upgrade_report.json` و`*.labbak` و`tests/upgrade/fixtures/real/`.
- **إصلاح جاهزية حزم الاختبارات بصفر استبعادات (`apps/desktop/main.js`, `tools/run_test_suite.mjs`, `tests/unit/desktopResilienceAndUpdater.test.ts`, `tests/unit/previewHeaderSelection.test.ts`, `packages/domain/src/__tests__/sevenModifications.test.ts`):**
  - إضافة معامل اختياري `fallbackPorts = FALLBACK_PORTS` في `resolveAvailablePort` (`apps/desktop/main.js`) لمنع فشل `desktopResilienceAndUpdater.test.ts` عند تشغيل نسخة Labryo الحية على المنفذ `8080`.
  - تفعيل `previewHeaderSelection.test.ts` (عزل `DATABASE_URL` بدون نسخ `apps/web/prisma/lab.db` الحي وتمرير `enableWatermark: false`) وإضافة `letterheadBlankFormExport.test.ts` و`previewHeaderSelection.test.ts` إلى `needsTempSqliteDb` في `tools/run_test_suite.mjs`.
  - تحويل `packages/domain/src/__tests__/sevenModifications.test.ts` من `vitest` إلى `node:assert/strict` (11 اختباراً) وإزالة كافة الاستبعادات (`test:domain` `4/4`، `test:unit` بدون استبعاد).

## [2.5.2] - 2026-11-27

- **تحديث وتطوير الشاشة الرئيسية الموحّدة `/` وفق النموذج المعتمد (`ReceptionSidebar.tsx`, `ReceptionHeader.tsx`, `PatientCardPanel.tsx`, `CatalogCartPanel.tsx`, `ResultsGridPanel.tsx`, `UnifiedActionBar.tsx`, `useUnifiedWorkspace.ts`, `types.ts`, `catalogOrdering.ts`, `settings/page.tsx`, `tests/unit/mainWorkspaceRedesign.test.ts`):**
  - **القائمة الجانبية المخفية الذكية على `/`:** إخفاء القائمة الرئيسية من التخطيط (`0px`) لاستغلال كامل عرض الشاشة، وإظهار القائمة الكاملة (بالأسماء والأيقونات وزر الوضع الداكن) عائماً عند تمرير الماوس على الحافة اليمنى (`12px`) أو زر `☰ الأقسام` مع إخفاء تلقائي سلس عند ابتعاد الماوس (`180ms`) مع الحفاظ الكامل على الصفحات الفرعية ووضع الجوال.
  - **تنظيف الترويسة العلوية وإضافة حقل «مرضى اليوم» التفاعلي:** حذف جميع النصوص الثابتة أعلى اليمين (`محفوظ محلياً` حتى `الاستقبال والتشخيص`) واستبدالها بحقل بحث وقائمة منسدلة سريعة لمرضى اليوم (`حقل مرضى اليوم`) مع شرائح اختيار بضغطة واحدة وأزرار إرسال واتساب وطباعة مباشرة من نفس الشاشة بدون مغادرة `/`، مع ربط `activeSampleId` في `UnifiedActionBar` لمنع تكرار الزيارات عند التعديل.
  - **شاشات ثابتة تماماً وعناوين أقسام متوسطة ونظيفة:** إلغاء الشريط المنزلق الجانبي الضيق (`68px`) في `ResultsGridPanel.tsx` لتبقى اللوحات الثلاث ثابتة العرض والموقع دائماً بدون أي انزلاق عند إضافة أو مسح التحاليل، وتوحيد ترويسات الأقسام الثلاثة لتعرض أسماء الأقسام فقط في المنتصف (`بيانات المريض`، `قائمة اختيار الفحوصات`، `إدخال نتائج المريض`)، مع الحفاظ التام على سلوك الفورمات التخصصية (`CBC`, `G.U.E`, `G.S.E`, `S.F.A`, `AMH`, `β-HCG`, `Culture`) ومعاينة الطباعة بدون تبويبات إضافية.
  - **الأقسام بالإنكليزية فقط وتعديل الوحدة والنورمل رينج مباشرة من شاشة النتائج:** تحويل تسمية `FAVORITES` في `RECEPTION_CATEGORIES` إلى `Favorites` وإزالة شارة `تلقائي` العربية؛ وتفعيل التعديل المباشر للوحدة (`Unit`) بالنقر عليها في جدول النتائج والحفظ الفوري عبر `PATCH /api/tests/[id]` (`updateCatalogTestUnit`)؛ وربط النقر على `Normal Range` لأي فحص بحفظ التعديلات المعلقة والانتقال مباشرة إلى `/catalog?editRanges=<testId>&returnTo=/` لفتح نافذة تعديل المعدلات الطبيعية لذلك الفحص تلقائياً والعودة السلسة للنتائج مع استعادة العينة النشطة.
  - **التحقق:** إضافة `tests/unit/mainWorkspaceRedesign.test.ts` وتحديث `favoritesAndCustomNetDiscount.test.ts` و`reception_redesign_full.test.ts`؛ اجتياز `typecheck` (`0`)، `lint:boundaries` (`301/0`)، `test:domain` (`4/4`)، `test:unit` (`43/43`)، `test:security`، `test:acceptance`، `test:golden`، وبناء الإنتاج `npm run build`.

- **ترقية فورمة الزرع والحساسية (`Culture & Antibiogram`) إلى تقرير سريري مستقل بعرض الورقة الكامل — النموذج الأول (`testClassifier.ts`, `PrintBody.ts`, `api/samples/[id]/print/route.ts`, `api/whatsapp/send-result/route.ts`, `tests/unit/specialFormsAndPrint.test.ts`):**
  - فصل فحوصات المزرعة والحساسية (`isCultureTest`) كقسم تقارير تخصصي مستقل في `isSpecializedTest` بدلاً من حشرها داخل خلية `RESULT` الضيقة (`max-width: 520px`) وسط جدول التحاليل الاعتيادية، مع حماية عدم التداخل مع `G.U.E` و`G.S.E` وباقات الفحص الشامل (`CHECKUP-*`).
  - تصميم وتطبيق **النموذج الأول (السريري المزدوج بعرض الورقة `100%`)** في `PrintBody.ts` متناسقاً مع لون الفورمة الرسمي للمختبر (`primaryCol`) ومتجاوباً مع `A4` و`A5`: شريط علوي عريض (`MICROBIOLOGY CULTURE & ANTIBIOGRAM REPORT`)، وشبكة رباعية لبيانات العينة وصبغة غرام وعدد المستعمرات والميكروب المعزول (`POSITIVE ISOLATION` / `STERILE / NO GROWTH`)، وجدول حساسية مزدوج الأعمدة بترتيب سريري تلقائي (`S` ← `I` ← `R`) مع إظهار أو طي عمود قطر التثبيط (`ZONE mm`) ذكياً، وبطاقة تأكيد خضراء مخصّصة للعينات العقيمة (`No Growth`).
  - دعم طباعة وتصدير قسم الزرع منفرداً عبر `?section=culture` في مسار الطباعة والصور وإدراج بطاقة `فحص المزرعة والحساسية (C&S)` تلقائياً في نافذة الإرسال عبر واتساب (`send-result/route.ts`).

- **إضافة طباعة وتصدير `PDF` للفورمة الجاهزة (ترويسة فقط / `CBC`) بدون شريط الجدول (`puppeteerPdfGenerator.ts`, `api/templates/blank/print/route.ts`, `api/templates/preview/route.ts`, `PaperDesignerV2.tsx`, `PrintPreviewModal.tsx`, `tests/unit/letterheadBlankFormExport.test.ts`):**
  - إضافة وضع **`فورمة جاهزة (CBC)`** (`mode=letterhead` / `simulationMode='letterhead'`) الذي يعرض ويطبع الترويسة الكاملة للمختبر (مع العلامة المائية والإطار والهوامش والتذييل حسب الإعدادات) **بدون شريط عناوين الجدول (`INVESTIGATION | RESULT | ...`) وبدون صندوق بيانات المريض**، لتمكين المختبر من طباعة ورق مروّس مسبقاً وإدخاله مباشرة في طابعة جهاز الـ `CBC` عند عدم ربط الجهاز بالبرنامج.
  - استخراج دالة `renderHtmlToPdfBuffer` المشتركة في `puppeteerPdfGenerator.ts` ودعم التصدير المباشر كملف `PDF` فيكتوري (`A4`/`A5`) عبر `GET /api/templates/blank/print?...&format=pdf&download=1`.
  - إضافة زر **`تصدير PDF`** المباشر في شريط المعاينة داخل `PaperDesignerV2.tsx`، وتفعيل أزرار **`حفظ PDF`** و**`مشاركة PDF`** للفورمات الفارغة والجاهزة داخل نافذة المعاينة `PrintPreviewModal.tsx`، مع تغطية اختبارات وحدة حقيقية (`letterheadBlankFormExport.test.ts`).

- **حزمة الإصلاحات الجذرية الشاملة للكتالوج والنورملات الحرفية والأقسام الإنكليزية والمفضلات وتثبيت الإعدادات والأرقام الإنكليزية (`grouping.ts`, `catalogData.ts`, `catalogSync.ts`, `catalogRepo.ts`, `settingsLicenseRepo.ts`, `sampleRepo.ts`, `configLockSnapshot.ts`, `sqliteSync.ts`, `dbMigration.ts`, `prisma.ts`, `backupEngine.ts`, `api/tests/*`, `api/settings/route.ts`, `api/network/events/route.ts`, `api/samples/[id]/{print,barcode,receipt}/*`, `LabContext.tsx`, `NetworkSyncProvider.tsx`, `catalogCache.ts`, `cbcDeviceConfig.ts`, `PrintPreviewModal.tsx`, `useUnifiedWorkspace.ts`, `catalogOrdering.ts`, `settings/page.tsx`, `EnglishDigitsEnforcer.tsx`, `formatters.ts`, `arabicInputMapper.ts`, `updateService.js`, `main.js`, `build-standalone-installer.js`, `tests/unit/issue1..issue7`):**
  - **إصلاح خطأ تكرار التحليل في الكتالوج وكراش `P2002`:** فصل تعارض الاسم عن تعارض الكود (`conflictType: 'name' | 'code' | 'both'`) في `POST /api/tests` مع شريط تحذير داخلي يبرز الحقل المتعارض وتصفير النموذج عند الفتح/الإغلاق، وإزالة المعرّف الثابت `id: 'new_r_1'` لتوليد معرّفات `ReferenceRange.id` فريدة خالية من التصادم.
  - **الحذف الناعم وحماية النورملات والطباعة الحرفية 100%:** تحويل حذف التحليل في `deleteTestSql` إلى حذف ناعم (`active: false`) مع أقفال `SystemKV` (`catalog:userDeletedIds` و`catalog:userRangeEditedIds`) لحماية نتائج العينات التاريخية ومنع `ensureSqliteCatalogSynced` و`print/route.ts` من حقن نورملات `INITIAL_TESTS_CATALOG` القديمة؛ وإصلاح أولوية `matchCatalogEntry`، وطباعة نص النسبة والتسمية المخصّصة حرفياً 100% في `PrintBody.ts` مع الإبقاء على `printRangeScope` وتلوين `H/L` دون لمس القوالب التخصصية (`AMH`, `β-HCG`, `COAG`, `G.U.E`, `CBC`).
  - **اعتماد تعديل الأقسام وتوحيدها بالإنكليزية حصراً:** تأسيس القائمة التفصيلية الإنكليزية الموحّدة (`DETAILED_ENGLISH_SECTIONS`, 24 قسماً) في `/catalog` والطباعة والباركود وترحيل `1,371` تحليلاً والبيانات القائمة غير تدميرياً (`migration:englishSectionsAndLocksV1`) مع الإبقاء على الشاشة الرئيسية `/` نظيفة بتبويباتها الرئيسية؛ وتصفير `specialtyId`/`groupId` القدامى عند تغيير القسم وإصلاح `grouping.ts` و`buildCartItem` وكود `PrintBody.ts` الميت وتصادمات `catalogOrdering.ts`.
  - **تثبيت الإعدادات والمفضلات وإزالة تباين الأجهزة عبر التحديثات:** تحويل `LabContext.updateLabProfile` إلى `PATCH` جزئي وربط `toggleFavoriteTest` بـ `LabContext` وعدّاد تسلسلي و`pagehide`/`keepalive: true` وحل خطأ `isServerSynced` و`SSE` على `localhost`؛ وإبطال `/tests` و`catalogCache` عبر `SSE` وتوسيع `computeTestsSignature` وترحيل `cbcDeviceConfig` وتفضيلات الطابعة إلى `SQLite`؛ وإضافة لقطة قفل الإعدادات `config_lock_snapshot.json` والترميم التلقائي بعد الترقية وتنظيف بذرة المثبّت في `build-standalone-installer.js`.
  - **فرض الأرقام الإنكليزية حصراً في كامل البرنامج:** إضافة الحارس العام `EnglishDigitsEnforcer` في طور `window` Capture داخل `Providers.tsx` لتحويل `٠-٩`/`۰-۹`/`٫`/`０-９` فورياً في كل المدخلات دون المساس بالحروف العربية، وفرض `lang="en"` على `type="number"`، وإصلاح مواضع حذف الأرقام العربية وتوحيد `.toLocaleString('en-US')` والتواريخ والإيصالات.
  - **الاختبارات والتحقق:** إضافة 6 حزم اختبارات تكاملية حقيقية (`issue1..issue7` — `6/6` نجاح على `SQLite` معزول)، واجتياز `typecheck` (`0`) و`lint:boundaries` (`301/0`) و`test:domain` (`3/3`) و`test:security` (`7/7`) و`test:acceptance` (`1/1`) و`test:golden` (`6/6`) و`build` (`38/38` صفحة).

- **إصلاح جذري لعدم توليد باركود واتساب ويب (`QR`) وإرسال الكليشة بدون صور النتائج عبر واتساب سطح المكتب (`whatsappWebEngine.ts`, `api/whatsapp/connect/route.ts`, `api/whatsapp/share-desktop/route.ts`, `shareReportToWhatsApp.ts`, `settings/page.tsx`, `whatsappAutoPaste.ps1`, `whatsappEsmAndDirectShare.test.ts`):**
  - **إصلاح خطأ `ERR_REQUIRE_ESM` في محرك `Baileys`:** حزمة `@whiskeysockets/baileys` (`v6.7.24`) مبنية بصيغة `ESM` صرفة (`"type": "module"`), وكانت دالة `loadNodeModule` تحاول تحميلها عبر `require()` فقط فتسقط على بيئة تشغيل `Electron 30` (`Node v20.11.1`) و`Legacy Node v18.20.7`. تم تفعيل التحميل الديناميكي `nativeImport(pathToFileURL(...))` عبر `resolvePackageEntryFile` مع تعبئة `globalThis.crypto` لـ `Node 18`، وتم التحقق فعلياً على الحزمة المبنية تحت `Electron Node v20.11.1` بتوليد `QR` حقيقي (`HTTP 200`, `qrDataUrl`).
  - **كشف الأخطاء في إعدادات واتساب:** تحديث `POST /api/whatsapp/connect` و`settings/page.tsx` لفحص `!res.ok` وإظهار رسالة `lastError` بوضوح بدلاً من إخفاء الخطأ خلف رسالة انتظار لا تنتهي.
  - **إصلاح اللصق التلقائي مع واتساب سطح المكتب الحديث (`WhatsApp.Root` / `WebView2`):** ترقية `whatsappAutoPaste.ps1` (`v7.0`) لاكتشاف نافذة واتساب الرئيسية (`WhatsApp.Root` / `ApplicationFrameHost` بحد أدنى `400×300`) وتفعيل المقدمة عبر `AttachThreadInput` والنقر في منتصف النافذة (`winW / 2` لتجنب القائمة الجانبية في `LTR` و`RTL`)، وإزالة الضغط الأعمى على `Enter` الذي كان يرسل نص الكليشة وحده قبل إرفاق الصور، وتمديد مهلة حذف الصور المؤقتة إلى `8` ثوانٍ، وإزالة المسار الثابت `D:\lab` من `share-desktop/route.ts`.

- **تحديث المثبّت الذكي (`tools/smart-installer/LabryoSmartInstaller.cs`, `tests/unit/phase3SmartInstaller.test.ts`, `tools/smart-installer/README.md`):**
  - منع تثبيت نسخة محلية قديمة (مثل وجود `Labryo.LIMS.Setup.2.4.4.exe` في مجلد التنزيلات `Downloads`) عند توفر إصدار أحدث على `GitHub Releases`: يفحص المثبّت الذكي `latest.json` في الخلفية فور الفتح (`6s` timeout) ويقارن الإصدار الأونلاين بإصدار الملف المحلي (من اسم الملف وبيانات `PE FileVersionInfo`)، فينتقل تلقائياً إلى وضع الأونلاين لتحميل أحدث إصدار (مثل `v2.5.1`) مع إبقاء وضع `أوفلاين USB` عند مطابقة أحدث إصدار أو عند انقطاع الإنترنت؛ مع إضافة خيار `--check-online` واختبارات شاملة في `phase3SmartInstaller.test.ts` وإعادة بناء `Labryo-LIMS-Smart-Installer.exe` (`89 KB`).

## [2.5.1] - 2026-11-25

- **إصلاح جذري ومُقاس فعلياً لبطء التنقل بين الأقسام على قواعد البيانات الضخمة (`1.41 GB` / `326K` عينة) (`prisma.ts`, `dbMigration.ts`, `dbMode.ts`, `sampleRepo.ts`, `financialRepo.ts`, `api/samples/route.ts`, `api/doctors/route.ts`, `api/financials/{summary,ledger}/route.ts`, `catalogOrdering.ts`, `CatalogCartPanel.tsx`, `intakeAutoSave.ts`, `UnifiedActionBar.tsx`, `ReceptionSidebar.tsx`, `ReceptionHeader.tsx`, `api.ts`, `NetworkSyncProvider.tsx`, `financials/page.tsx`, `devices/page.tsx`, `audit-logs/page.tsx`, `PaperDesignerV2.tsx`):**
  - **إصلاح تسمّم مخطط استعلامات `SQLite` (`SCALE_SCHEMA_VERSION = 148`):** إضافة الفهرس الجزئي المركّب `Sample_unpaid_createdAt_id_idx` وحذف الفهرس المتعارض `Sample_isDeleted_remainingAmount_idx`، وتحديث `sqlite_stat1` عبر `PRAGMA analysis_limit = 1000; ANALYZE "Sample";` عند الترقية لمنع `SQLite` من اختيار `Sample_active_doctor_idx` + `TEMP B-TREE` (`16,134 ms` ← `1.2–2.1 ms`)؛ وفرض استخدام الفهرس الجزئي المغطّي `Sample_unpaid_debt_idx` / `Sample_unpaid_createdAt_id_idx` لحساب مجموع الديون وعدّ العينات غير المسددة (مع fallback آمن).
  - **كاش خادم مُرقّم بالإصدار مع `ETag`/`304` + وضع `lite=1` للديون:** إضافة كاش خادم مُرقّم بالإصدار (`60s` مع إبطال فوري عبر `bumpFinancialCacheVersion` و`bumpSampleRepoCacheVersion`) لمسارات `GET /api/doctors` و`GET /api/financials/summary` و`GET /api/financials/ledger` ورفع كاش `GET /api/samples` و`_queueStatsCache` إلى `60s`؛ وإضافة وضع `lite=1` لمسار `GET /api/samples` وتمرير `includeDeltaCheck=false&lite=1` من `/financials` (تقليص حمولة الديون من `315 KB` إلى `~15 KB`) وتأجيل جلب `/api/doctors` حتى فتح تبويب الأطباء المحيلين.
  - **إزالة تجمّد الواجهة والتنقل الفوري بين جميع الأقسام:** تفعيل سقف `limit` الفعلي في `getMostUsedTests` وإضافة العرض التدريجي (`60` صفاً) في `CatalogCartPanel.tsx` لتقليص عناصر `DOM` في `/` من `3,822` إلى `651` وتجمّد الخيط الرئيسي من `1,601 ms` إلى `65 ms`؛ وإضافة فحص `hasPendingIntakeChanges()` حتى يمر التنقل من الشريط الجانبي عبر `<Link>` فوراً عند عدم وجود تعديلات غير محفوظة مع تسخين مسبق لمسارات الأقسام؛ وإضافة لقطات عرض فورية (`stale-while-revalidate`) لصفحات `/financials` و`/devices` و`/audit-logs` مع تحميل كسول لـ `MindrayBc30Simulator`، وكاش معاينة فورية في `PaperDesignerV2.tsx`، ورفع كاش عميل `api.ts` إلى `15s` مع إبطال فوري عبر أحداث `SSE` في `NetworkSyncProvider.tsx`.
  - **نتائج القياس الفعلي على قاعدة البيانات الحية (`1.41 GB` / `326,034` عينة):** هبوط زمن التنقل عند إعادة الزيارة إلى `203–370 ms` لكل الأقسام (`/` `266 ms` بدل `12,830 ms`، `/patients` `248 ms` بدل `12,045 ms`، `/financials` `370 ms` بدل `11,965 ms`، `/devices` `203 ms` بدل `12,200 ms`، `/audit-logs` `355 ms` بدل `13,862 ms`، و`/settings` أول رسم `220 ms` بدل تجمّد `1,436 ms`).

## [2.5.0] - 2026-11-25

- **الحفظ التلقائي الفوري لبيانات المريض والحفظ التلقائي عند الانتقال لقسم آخر أو إضافة مريض جديد (`intakeAutoSave.ts`, `UnifiedActionBar.tsx`, `ReceptionSidebar.tsx`, `ReceptionHeader.tsx`, `intakeAutoSave.test.ts`):**
  - إنشاء وحدة تنسيق الحفظ التلقائي وبصمات التغيير `apps/web/src/widgets/unified-workspace/lib/intakeAutoSave.ts` (`computePatientProfileFingerprint`, `computeResultsFingerprint`, `computeSampleSyncFingerprint`, `evaluateIntakeAutoSaveAction`, `registerIntakeAutoSaveFlush`, `flushIntakeBeforeNavigation`).
  - تفعيل الحفظ التلقائي المتأخر (`900ms`) لملف المريض فور إدخال بياناته (`الاسم + العمر + الجنس`) عبر `POST/PATCH /api/patients` مع ربط `patient.id` تلقائياً ومعالجة `409 duplicatePatientId` بصمت، والمزامنة الحية لتعديلات البيانات والنتائج للعينة المحفوظة، إضافةً إلى حفظ احتياطي عبر `pagehide` (`keepalive: true`) عند إغلاق أو تحديث الصفحة.
  - تحويل زر **`اضافة مريض`** و**`مريض جديد (F1)`** في `UnifiedActionBar.tsx` إلى الحفظ التلقائي الكامل للمريض الحالي (ملف المريض + العينة والفحوصات والنتائج والخصم) قبل تفريغ الشاشة وبدء مريض جديد بدون نافذة إلغاء، مع الاقتصار على التنبيه فقط في حال اختيار فحوصات بدون إدخال اسم المريض.
  - ربط جميع روابط الانتقال في `ReceptionSidebar.tsx` و`ReceptionHeader.tsx` (`سجل المرضى` وغيرها) بـ `flushIntakeBeforeNavigation()` لضمان حفظ المريض والعينة بالكامل قبل الانتقال لأي قسم آخر، مع إضافة اختبارات الوحدة `tests/unit/intakeAutoSave.test.ts`.

- **إصلاح جذري لتأخيرات التنقل بين الصفحات، وإضافة الفحوصات للمريض، والعرض الأول للفحوصات (`dbMode.ts`, `patientRepo.ts`, `sampleRepo.ts`, `financialRepo.ts`, `api/samples/route.ts`, `api/samples/[id]/tests/route.ts`, `addSampleTests.ts`, `AddSampleTestsModal.tsx`, `useUnifiedWorkspace.ts`, `UnifiedActionBar.tsx`, `patients/page.tsx`, `ReceptionHeader.tsx`, `devices/page.tsx`, `middleware.ts`, `apps/desktop/main.js`):**
  - **إصلاح سقوط `GET /api/patients/[id]` الصامت (`HTTP 500`):** إصلاح خطأَي `visit.abnormalFlags is not iterable` في `getPatientDetailSql` (`patientRepo.ts`) و`TypeError: Cannot convert a BigInt value to a number` في `toIsoString` (`dbMode.ts`) عند تحويل طابع `MAX("createdAt")` من `SQLite`، مع تخطي استدعاء `/api/patients/[id]` تماماً للمريض ذي الزيارة الواحدة في `patients/page.tsx`.
  - **تسريع التنقل والعودة إلى سجل المرضى (`/patients`):** إضافة كاش خادم مُرقّم بالإصدار مع `ETag` و`304 Not Modified` لمسار `GET /api/samples` (`2.16 ms` و`0 KB` عند عدم التغيير مع إبطال فوري عند أي تعديل في `sampleRepo.ts` / `patientRepo.ts` / `financialRepo.ts`)؛ وحفظ لقطة فورية (`stale-while-revalidate`) في `patients/page.tsx` لعرض الصفحة فوراً (`0 ms` شاشة تحميل) مع تحديث صامت بالخلفية؛ وإضافة `router.prefetch('/patients')` في `ReceptionHeader.tsx` واستبدال `window.location.href` بـ `router.push` في `devices/page.tsx`؛ ورفع مهلة كاش حالة الجهاز في `middleware.ts` من `5s` إلى `30s`.
  - **تسريع إضافة فحص لمريض (معاملة `SQLite` واحدة + `0 KB` للكتالوج + تقييد الـ `DOM`):** توحيد `POST /api/samples/[id]/tests` داخل معاملة واحدة في `addSampleTestsSql` تدمج التحقق من التكرار (`409 DUPLICATE_TEST`) وإضافة الفحوصات والقبض الفوري (`CASH` + سند + دين + تحديث `DailyFinancialSummary`) و`AuditLog` وإعادة فتح الحالة (`IN_PROGRESS`) في `fsync` واحد بدلاً من `5–6` معاملات؛ واستبدال `fetch('/api/tests', { cache: 'no-store' })` بالقراءة الفورية من `catalogCache` في `addSampleTests.ts` و`AddSampleTestsModal.tsx` وتقليص البطاقات المرسومة مبدئياً من `1,378` إلى `80` بطاقة مع زر «عرض المزيد»؛ وإزالة `await loadData()` الحاجب بعد الإضافة/الحذف.
  - **تسريع الاستقبال والعرض الأول في سطح المكتب:** إزالة إعادة فرز الكتالوج الكامل (`1,378` فحصاً) عند كل نقرة اختيار في `useUnifiedWorkspace.ts` (تحديث عند مسح السلة فقط)؛ وتخطي طلب `PUT /api/samples/[id]/results` الفارغ عند إنشاء عينة بدون نتائج في `UnifiedActionBar.tsx`؛ وتسخين `/api/tests` والـ APIs الساخنة فور الإقلاع مع تأجيل تسخين `electronPdfRenderer` إلى `12s` في `apps/desktop/main.js`.

- **إضافة قائمة التحاليل المفضلة تحت «الأكثر استخداماً» وتطوير آلية الخصم لدعم كتابة السعر النهائي بعد الخصم مباشرة (`catalogOrdering.ts`, `discountPricing.ts`, `types.ts`, `useUnifiedWorkspace.ts`, `CatalogCartPanel.tsx`, `UnifiedActionBar.tsx`, `labStoreTypes.ts`, `settingsLicenseRepo.ts`, `LabContext.tsx`, `favoritesAndCustomNetDiscount.test.ts`, `reception_redesign_full.test.ts`):**
  - **قائمة التحاليل المفضلة (`FAVORITES`):** إدراج تبويب `المفضلة` بأيقونة نجمة ذهبية وعدّاد حي في الفهرس `1` مباشرة تحت `Most used` ضمن شريط التصنيفات الجانبي، مع زر نجمة (`Star`) مستقل في كل صف تحليل للإضافة والإزالة بنقرة واحدة، ودالة نقية `getFavoriteTests` تحفظ الترتيب وتمنع التكرار وتدعم المطابقة بالمعرّف والرمز، وحفظ ومزامنة قائمة `favoriteTestIds` داخل `Settings.extendedJson` عبر `/api/settings` (بدون تعديل `schema.prisma`) مع كاش محلي فوري في `localStorage` (`labryo_favorite_test_ids`) ومزامنة تلقائية على الشبكة المحلية والنسخ الاحتياطي `.labbak`.
  - **كتابة السعر النهائي بعد الخصم مباشرة:** إنشاء `apps/web/src/widgets/unified-workspace/lib/discountPricing.ts` (`parseIraqiPriceInput` الداعمة للأرقام العربية/الإنجليزية والفواصل، و`computeDiscountFromNetTotal` و`computeDiscountFromPercent`) وإضافة `setNetTotal` و`discountMode` في `useUnifiedWorkspace.ts`، وترقية صندوق الخصم في `UnifiedActionBar.tsx` بحقل إدخال مباشر `بعد الخصم:` بجانب أزرار النسب السريعة (`0%`, `10%`, `20%`, `25%`, `50%`, `إعفاء`) مع عرض قيمة ونسبة الخصم المكافئة بدقة عشرية وزر إلغاء سريع ودعم `Enter`/`Escape` وتقييد القيم الآمن والتكامل الدقيق مع الحفظ المالي في `sampleRepo.ts`.
  - **الاختبارات والتحقق:** إضافة اختبارات الوحدة `tests/unit/favoritesAndCustomNetDiscount.test.ts` وتحديث `tests/e2e/reception_redesign_full.test.ts` (`16` تصنيفاً)، واجتياز `typecheck` و`lint:boundaries` (`299` ملفاً، `0` انتهاكات) و`test:domain` (`3/3`) و`test:security` (`7/7`) و`test:acceptance` (`1/1`) و`test:golden` (`6/6`) و`build` (`38` صفحة).

- **تنسيق وتوحيد ألوان فورمة فحص الحمل الرقمي (`Total β-HCG`) مع لون الفورمة الرسمي ونمط فورمة الإدرار (`PrintBody.ts`, `BhcgFormModal.tsx`, `specialFormsAndPrint.test.ts`):**
  - استبدال الألوان الوردية والقرمزية الثابتة (`#881337`, `#be123c`, `#9f1239`, `#db2777`, `#fff1f2`, `#fecdd3`) في قالب طباعة `Total β-HCG` داخل `apps/web/src/app/api/samples/[id]/print/PrintBody.ts` بلون الفورمة الرسمي الديناميكي (`primaryCol` الافتراضي `#0284c7`) للشريط العلوي، حدود بطاقات النتيجة، وشارة الأسبوع المطابق (`✓ PATIENT BRACKET`).
  - توحيد ترويسات الأقسام وجدول المديات (`#f1f5f9` / `#f8fafc` بنص `#0f172a` وحدود `#cbd5e1` و`#94a3b8`) وإضافة صندوق الملاحظات السريرية وضبط المقاسات للطباعة على `A4` و`A5` لتطابق فورمة الإدرار العام (`G.U.E`).
  - ربط نافذة إدخال فحص الحمل الرقمي ومعاينتها الحية (`BhcgFormModal.tsx`) بـ `labProfile.primaryColor` عبر `useLab()` وتهدئة أزرار القوالب السريعة والشارات والجدول التفاعلي لتطابق `UrineFormModal.tsx`، مع إضافة اختبارات التحقق في `tests/unit/specialFormsAndPrint.test.ts`.

- **المرحلة 3 — محطة عمل أجهزة التحليل ومنحنيات `CBC`، إدارة الشفتات وتقرير `Z-Report` وربحية التحاليل وتصدير `CSV` العربي، مراقب صندوق رسائل واتساب والوسائط الخارجية، والمثبّت الذكي الأصلي (`deviceEngine.ts`, `deviceRepo.ts`, `api/devices/*`, `DeviceWorkbenchTabs.tsx`, `devices/page.tsx`, `CbcModal.tsx`, `CbcPrintTemplates.ts`, `csvExport.ts`, `ShiftsAndProfitabilityPanel.tsx`, `financials/page.tsx`, `outboxWorker.ts`, `api/whatsapp/outbox/*`, `WhatsAppOutboxPanel.tsx`, `settings/page.tsx`, `tools/smart-installer/*`, `publish_desktop_release.js`):**
  - **محطة عمل أجهزة التحليل ومنحنيات `CBC Histograms`:** استخراج منحنيات `WBC`/`RBC`/`PLT` من رسائل `HL7` (`HISTOGRAM.BINARY` / `OBX-2=ED` والمصفوفات الرقمية) وتخزينها معقّمة ومحدودة (`<=256` نقطة) في `SystemKV` (`cbc:histograms:<sampleId>`) دون تعديل `schema.prisma`؛ وإضافة تبويبات محطة العمل في `/devices` (`صندوق النتائج غير المطابقة` مع ربط بنقرة واحدة واحترام قفل `VERIFIED`/`DELIVERED` وتجاهل، `مطابقة أكواد الفحوصات`، و`سجل الجسر الحي` مع عدّاد مخزن `device_bridge_spool.ndjson` وفلاتر الحالة وعارض الرسائل الخام)؛ وعرض وطباعة منحنيات `CBC` بصيغة `SVG` نظيفة عند توفر البيانات فقط في `CbcModal.tsx` وجميع قوالب `CbcPrintTemplates.ts` الـ `13`.
  - **إدارة الشفتات وتقرير `Z-Report` وتحليل ربحية التحاليل وتصدير `Excel (CSV)` العربي:** إنشاء `apps/web/src/lib/csvExport.ts` (`buildArabicCsv` ببادئة `UTF-8 BOM` وحماية ضد حقن الصيغ `= + - @`، و`buildShiftZReportHtml` المحصّن ضد `XSS` لطباعة تقرير إغلاق الدرج `A4`/`80mm` بشارات `مطابق`/`عجز`/`زيادة` وتوقيعات الكاشير والمالك)؛ وإضافة تبويبَي `الشفتات و Z-Report` و`ربحية التحاليل` بتحميل كسول داخل `/financials` مع أزرار تصدير `CSV` لدفتر القيود والديون وسجل الشفتات وربحية التحاليل.
  - **مراقب صندوق رسائل واتساب (`Outbox Monitor`) والوسائط الخارجية وفك قفل `DEAD_LETTER`:** تفريغ مرفقات الصور و`PDF` من `OutboxJob.payloadJson` إلى `<DATA_DIR>/outbox_media/<safeId>.<ext>` بكتابة ذرية وحماية ضد اجتياز المسار وحذف تلقائي بعد `SENT`/`CANCELLED` وتقليم الملفات اليتيمة بعد `30` يوماً مع توافق خلفي كامل؛ فك حظر إعادة الإرسال لحالات `DEAD_LETTER`/`FAILED`/`CANCELLED`؛ إضافة مسارَي `/api/whatsapp/outbox` و`/api/whatsapp/outbox/[id]/retry` المحميين بـ `requireRole`، ومكوّن `WhatsAppOutboxPanel.tsx` بتحميل كسول داخل `/settings` (`4` مؤشرات `KPI`، إعادة إرسال بنقرة واحدة، تعديل رقم الهاتف وإعادة الإرسال، ومشاركة مباشرة عبر `wa.me`).
  - **المثبّت الذكي الأصلي (`Labryo-LIMS-Smart-Installer.exe`) وحفظ قناتي `latest.json`:** بناء مثبّت ذكي أصلي صغير الحجم (`~85 KB` عبر `csc.exe` `.NET 4.0` بدون اعتماديات خارجية على `Windows 7 SP1–11 32/64-bit`) يقرأ إصدار النظام الحقيقي عبر `RtlGetVersion` والمعمارية الفعلية ليختار تلقائياً بين النسخة الحديثة `x64` (`Win 10/11 64-bit`) والنسخة الشاملة `Universal LTS` (`Win 7/8/8.1` أو `32-bit`)، مع وضع مزدوج (كشف تلقائي أوفلاين من نفس مجلد `USB` أولاً، ثم التحميل أونلاين بـ `TLS 1.2` من `GitHub Releases` وفحص إجباري لبصمة `SHA-256`)؛ وترقية `publish_desktop_release.js` لدعم `latest.json` ثنائي القناة (`schemaVersion: 2`) وخيارَي `--modern-only` / `--legacy-only` مع الحفاظ الدائم على قناة `legacy LTS`.

- **المرحلة 2 (الموجتان 2A + 2B) — تحسينات الأداء الشاملة (`SQLite` والنسخ الاحتياطي والواجهة وسطح المكتب)، نظام المصادقة والصلاحيات المرن (`RBAC`)، وتوحيد الباكند المعياري على `main` (`prisma.ts`, `dbMigration.ts`, `backupEngine.ts`, `retention.ts`, `repos/*`, `authSession.ts`, `api/auth/*`, `api/doctors`, `api/staff/*`, `api/backup/*`, `audit-logs/page.tsx`, `api.ts`, `sw.js`, `catalogCache.ts`, `LabContext.tsx`, `NetworkSyncProvider.tsx`, `useUnifiedWorkspace.ts`, `UnifiedWorkspace.tsx`, `PrintPreviewModal.tsx`, `settings/page.tsx`, `apps/desktop/main.js`, `electronPdfRenderer.js`, `updateService.js`, `installer.nsh`, `build-standalone-installer.js`, `labStoreTypes.ts`, `package.json`, `.github/workflows/{ci,release}.yml`):**
  - **أداء `SQLite` والنسخ الاحتياطي المتدفق المشفر (`SCALE_SCHEMA_VERSION = 147`):** إضافة فهارس جزئية (`Sample_pending_queue_idx`, `Sample_unpaid_debt_idx`, `Sample_active_doctor_idx`) وتخطي فوري للـ DDL عند تطابق `PRAGMA user_version` في `initDbWAL`؛ وتثبيت كاش `patient_fts` وإلغاء أنماط `OR LIKE` التي تعطل `FTS5` وتحسين استعلامات `2-char` و`searchPatientsSql` وتوحيد كتابة العينة والتدقيق في معاملة واحدة بـ `fsync` واحد في `sampleRepo.ts`؛ وإضافة `GET /api/doctors?lite=1` وتفعيل المسار السريع `DailyFinancialSummary` لكافة الفترات الزمنية ودفع فلاتر `listLedgerSql` داخل `UNION ALL`؛ وتشغيل `VACUUM INTO` بعميل `PrismaClient` مستقل غير معطّل وتشفير `AES-256-GCM` مضغوط بـ `gzip` مع `SHA-256` في ممر واحد افتراضياً واسترجاع متدفق حتى `2 GB` وتقليم `DEAD_LETTER` في `retention.ts`.
  - **نظام المصادقة المرن والصلاحيات (`SINGLE_USER` / `MULTI_USER` & `RBAC`):** إضافة مسارات `/api/auth/{login,logout,me}` مع تجزئة `scrypt` (وتوافق `bcrypt` مع الترقية التلقائية) وتسجيل الدخول السريع برمز `PIN` ومحدّد محاولات الدخول (`HTTP 429`) وجلسات `SQLite` محمية بكوكي `HttpOnly` وإبطال فوري للجلسات عند تعديل أو تعطيل الحساب؛ وتحصين `/api/staff` و`/api/backup/session` وإزالة حسابات الدخول التجريبية الثابتة من الواجهة؛ وإضافة صفحة سجل التدقيق `/audit-logs` وبطاقة تبديل وضع الدخول في `/settings`.
  - **سلاسة الواجهة والتخزين المؤقت وتقسيم الحزم:** تفعيل `_apiInflight` لمنع الطلبات المكررة ودعم `ETag` / `304 Not Modified` وإبطال الكاش المستهدف وتمرير أخطاء `HTTP 500/401/403` الحقيقية بدون تصفير صامت في `api.ts`؛ وإزالة مستمع `fetch` المضاعف من `sw.js`؛ والتحميل الكسول لـ `catalogData` و`PrintPreviewModal` و`NetworkSettingsPanel` و`LabOnboardingModal` و`FirstRunGuidedTour`؛ وتثبيت `useMemo`/خرائط `O(1)` في `NetworkSyncProvider.tsx` و`useUnifiedWorkspace.ts` و`UnifiedWorkspace.tsx` وكاش الطابعات (`60s`) في `PrintPreviewModal.tsx`.
  - **مُصيّر `PDF`/الصور المجمّع داخل `Electron` وتقليص حزمة `x64` (`-88 MB`):** إنشاء `apps/desktop/services/electronPdfRenderer.js` بنافذة `BrowserWindow` مخفية مجمّعة ومحمية بتوكن عشوائي على `loopback` وربطها بـ `puppeteerPdfGenerator.ts` و`puppeteerImageGenerator.ts` (صفر تشغيل لمتصفح `Chromium` ثانٍ)؛ واعتماد `ELECTRON_RUN_AS_NODE=1` افتراضياً على `x64` (استغناء عن `node.exe` بـ `88 MB`) مع إشارة جاهزية `stdout` الفورية، وتحويل النسخ الاحتياطي وإيقاف الخادم بالـ PID الدقيق لعمليات غير متزامنة في `updateService.js`، وإزالة النسخ المكررة في `build-standalone-installer.js` و`installer.nsh`.
  - **توحيد الباكند المعياري على `apps/web` + `apps/web/prisma/` وتقاعد الكود المكرر (`-45` ملفاً / `-17,904` سطراً):** استخراج الأنواع والدوال الصافية إلى `apps/web/src/lib/labStoreTypes.ts` (`368` سطراً)، وتجريد فروع `serverStore` المتبقية وحذف `serverStore.ts` (`5,719` سطراً) و`storeJournal.ts` (`397` سطراً) ومجلد `apps/server/` بالكامل (`43` ملفاً / `11,788` سطراً — تبقى محفوظة على فرع `legacy-32bit`)؛ وتوحيد مسارات `apps/web/prisma/` وتوليد `Prisma` واحد في `package.json` و`.github/workflows/{ci,release}.yml` (بدون نسخ `node.exe`)؛ وجعل حزمة `tests/golden/*` محمولة بلا مسارات `D:/lab` ثابتة وتوجيه `pdf_render.test.ts` لخط `PrintHeader + PrintBody + Puppeteer PDF` الإنتاجي الفعلي؛ واجتياز بوابة `npm run verify` الكاملة (`typecheck` 0، `lint:boundaries` 290/0، `test:domain` 3/3، `test:unit` 26/26، `test:security` 7/7، `test:acceptance` 1/1، `test:golden` 6/6، `build` 38 صفحة).

- **المرحلة 1 — إصلاح التجربة المجانية والتوجيه التفاعلي، تحصين الشبكة والطباعة والنسخ الاحتياطي، استقرار `Electron` والمثبّتات، وسلامة أجهزة التحليل (`build-*-installer.js`, `settingsLicenseRepo.ts`, `licensing.ts`, `TrialLockGuard.tsx`, `LabOnboardingModal.tsx`, `FirstRunGuidedTour.tsx`, `middleware.ts`, `networkDeviceManager.ts`, `backupEngine.ts`, `print/*`, `barcode/route.ts`, `verify/[id]/page.tsx`, `apps/desktop/*`, `deviceEngine.ts`, `deviceRepo.ts`, `ingest/route.ts`, `serverStore.ts`, `whatsappWebEngine.ts`):**
  - **إصلاح الفترة التجريبية المجانية 48 ساعة والتثبيت النظيف + بوابة الدخان (`Smoke Gate`):** تنظيف مفاتيح `SystemKV` (`license:%`, `counter:%`) وإعادة ضبط `Settings.extendedJson` (`{"isConfigured":false}`) وجداول `Session`/`OutboxJob`/`DailyFinancialSummary` ومسح `secrets/` و`whatsapp_auth/` في `build-standalone-installer.js` و`build-legacy-installer.js` مع التحقق الصارم في `Smoke Gate` (`TRIAL`, `isLicensed===true`, `hoursLeft>=47`, `isConfigured===false`)؛ ومنع اعتبار صفوف `TRIAL`/`INITIAL_*` تفعيلًا حقيقيًا في `settingsLicenseRepo.ts`؛ ودعم `/reg:64` وحماية `.hwid_seal.json` من تخزين القيم الاحتياطية الضعيفة في `licensing.ts`.
  - **واجهة الترحيب ومعالج الإعداد (3 خطوات) والجولة التفاعلية (5 خطوات):** تحديث شريط الفترة التجريبية (`TrialLockGuard.tsx`) وتصحيح تلميح `LIC2-...`؛ وترقية `LabOnboardingModal.tsx` إلى معالج عربي RTL من 3 خطوات بتلميحات واضحة ومعاينة حية؛ وإنشاء `FirstRunGuidedTour.tsx` المربوط في `Providers.tsx` و`ReceptionSidebar.tsx` لإطلاق جولة تعريفية تفاعلية عند أول تشغيل أو عند الطلب.
  - **تحصين أمان الشبكة المحلية (`LAN`) والطباعة والنسخ الاحتياطي و`/verify/[id]`:** استبدال السر الثابت `'labryo_device_seal'` بسر عشوائي دائم لكل تثبيت (`<dataDir>/secrets/device_seal.key` عبر `LABRYO_DEVICE_SECRET`) مع إلغاء فوري للأجهزة المحجوبة، ومنع انتحال `X-Real-IP`/`X-Forwarded-For` في `/api/network/devices` و`/api/network/events`، وتفعيل `httpOnly: true` لكوكي الاقتران، وتشفير `HTML`/تطهير ألوان `CSS` وتطبيق `CSP nonce` في مسارات الباركود والطباعة وقوالب `CBC` و`Puppeteer`؛ وإصلاح فقدان `TestPanelItem` عند استعادة `.labbak` في `backupEngine.ts`؛ وإصلاح أخطاء `/verify/[id]` (`COMPLETED`، أيقونة `<Check />`، وبطاقة تحقق مقروءة بدون رابط `401`) و`/login`.
  - **استقرار وسرعة `Electron` والمحدّث والمثبّتات:** تسريع `resolveAvailablePort()` عبر فحص ربط `net.createServer()` (`<2ms` بدل مهلة `1,050ms`)، وإصلاح `startBackgroundHealthWatchdog()` (`activeServerStartPromise` داخل `try/catch`) ومعالجات الأخطاء العامة، وتقييد `setWindowOpenHandler`/`open-external` بـ `http:`/`https:`/`mailto:` فقط، وتعطيل `F12`/`Ctrl+Shift+I` في الإنتاج، وتفعيل `sandbox: true` وإزالة السجل المتزامن من `preload.js`، والتحميل الكسول لـ `updateService` وتمرير `LABRYO_DATA_DIR`/`dataDir` القابل للكتابة لـ `deviceBridgeService`، وحذف صور/نصوص تقارير واتساب المؤقتة تلقائياً (`purgeLabryoTempReports` وتنظيف `whatsappAutoPaste.ps1`)؛ وقفل قناة `legacy` وتصحيح رابط `Universal.Setup` وإضافة `updater:reset-loop-lock` وتأمين النسخ الاحتياطي قبل الإغلاق القسري في `updateService.js`؛ وتقييد جدار الحماية بـ `profile=private` (+ `UDP 41234`) ونقل إيقاف `:8080` إلى `customInit` في `installer-legacy.nsh` وإضافة `asarUnpack` واستبعاد الأسرار و`.d.ts` في إعدادات البناء.
  - **سلامة أجهزة التحليل وثبات 32-bit وواتساب:** تفكيك دفعات المرضى المتعددة في `ASTM`/`HL7` (`parseDeviceMessages`) وإعادة تجميع إطارات `ETB` دون تقسيم، وإضافة مخزن قرص محلي `device_bridge_spool.ndjson` (حد 1,000) وإعادة محاولة كل 15 ثانية وتمرير `x-labryo-bridge-secret` وإغلاق ثغرة المصادقة في `/api/devices/ingest`، ومنع الكتابة فوق النتائج المعتمدة (`VERIFIED`/`DELIVERED`) في `deviceRepo.ts`؛ وتقييد `incomingResults` بـ `500` وتدوير `auto_snapshot_*.json` (14 نسخة) وكتابة ذرية بـ `fsync` في `serverStore.ts`؛ وإصلاح حلقة تعارض واتساب `440` بتراجع أسي (حد 3 محاولات) واستعادة بطيئة كل 5 دقائق في `whatsappWebEngine.ts`. تم التحقق بـ `npm run verify` بالكامل (`test:unit` 23/23، `test:security` 6/6، `test:golden` 6/6، `lint:boundaries` 323 ملفاً، `typecheck` و`build`).

- **المرحلة 0 — تنظيف المستودع، تحصين `.gitignore`، ربط حزم الاختبارات، وبوابات `CI/CD` (`.gitignore`, `package.json`, `apps/web/tsconfig.json`, `e2e.config.ts`, `tools/run_test_suite.mjs`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`):**
  - **تنظيف المستودع وتقليص الحجم (`2.66 GB` محرّرة على القرص و`-617` ملفاً متتبّعاً في `git`):** إزالة `655` ملفاً فائضاً وميتاً من الفئة (A) شملت نسختَي `*_final_200k_bench.labbak` (`1.33 GB`) و`9` مثبتات قديمة مكررة في `backups/` (`1.37 GB`)، ومجلدات `.desloppify/` و`handoff/` و`tests/ui-e2e/artifacts/` و`scratch/` و`corrupt_archive/`، وملفات العرض المسربة للإنتاج (`showcase-designs.html`, `preview-comparison.html`, `test_native_paste.ps1`)، و`6` سكربتات ميتة في `scripts/` و`113` أداة قديمة في `tools/`.
  - **تحصين الأمان وفهرس `Git`:** فك تتبع `apps/web/data/secrets/backup.key` و`apps/desktop/engine/standalone/` من فهرس `git` (`git rm --cached`) مع الإبقاء عليها سليمة على القرص، وإضافة قواعد حظر دائمة في `.gitignore` (`**/secrets/`, `*.key`, `*.labbak`, `**/whatsapp_auth/`, `apps/web/data/network_server_id.txt`, `apps/desktop/engine/`, `.desloppify/`, `tests/ui-e2e/artifacts/`, `*.bak-shm`, `*.bak-wal`).
  - **إصلاحات التهيئة وبوابات الاختبار و`CI/CD`:** تصحيح `node-modules` إلى `node_modules` في `apps/web/tsconfig.json` وتصحيح منفذ `e2e.config.ts` (`3000` → `8080`)؛ وإنشاء مشغّل الاختبارات المعزول `tools/run_test_suite.mjs` (`os.tmpdir()` مع قاعدة SQLite معزولة لكل اختبار) وربط `test:domain` (`3/3`) و`test:unit` (`20/20`) و`test:security` (`5/5`) و`test:acceptance` (`1/1`, `9/9`) داخل `npm run verify`؛ وإنشاء `.github/workflows/ci.yml` وإضافة بوابة تحقق إلزامية قبل البناء في `.github/workflows/release.yml` وتوحيد `main` وإنشاء فرع `legacy-32bit`.

- **توحيد ألوان وأسهم نتائج فورمة الإدرار العام (`G.U.E`) لتطابق نظام الفحوصات الجاهزة (`gueEvaluation.ts`, `PrintBody.ts`, `UrineFormModal.tsx`, `specialFormsAndPrint.test.ts`):**
  - إنشاء وحدة التقييم المشتركة `apps/web/src/lib/gueEvaluation.ts` لتوحيد تقييم كافة حقول الفحص الفيزيائي والكيميائي والمجهري وفق المعيار الموحّد: **الطبيعي أسود** بدون أي خلفية أو إطار، **المرتفع / غير الطبيعي أحمر (`#dc2626`) مع سهم `↑`**، و**المنخفض (الواطئ) أزرق (`#2563eb`) مع سهم `↓`** (بما يشمل `Specific Gravity` `1.005–1.030` و`Reaction / pH` `4.5–8.0`).
  - إزالة الكبسولات الخضراء (`#dcfce7`) والحمراء (`#fee2e2` / `#fca5a5`) المحيطة بالنتائج من تقرير الطباعة (`PrintBody.ts`) والمعاينة الحية (`UrineFormModal.tsx`)، وتوحيد حد `RBCs > 2 /HPF`، وإضافة صف `Urobilinogen` المفقود للمعاينة الحية، وتفعيل الإدخال الحر لـ `Specific Gravity` و`pH`.
  - تهدئة الألوان الزائدة في أزرار القوالب السريعة، وأزرار الاختيار، وشارات `Crystals`/`Casts`/`Yeast`، وفواصل أقسام الجدول، وصندوق الملاحظات؛ مع اجتياز `specialFormsAndPrint.test.ts` و`urine_pus_rbc_focus.test.ts` و`tier1_urine_stool_modifications.test.ts` و`npm run verify` (`typecheck`, `lint:boundaries`, `test:golden` 6/6, `build`).

## [v2.4.5] - 2026-11-22

- **إعادة تصميم تقرير ونموذج تحليل السائل المنوي (`S.F.A`) بتصميم احترافي من صفحتين متوافق مع الفورمة الأساسية مع منحنيات ورسوم تفاعلية (`semenReportModel.ts`, `SfaPrintTemplate.ts`, `PrintBody.ts`, `SemenFormModal.tsx`, `semenReportRedesign.test.ts`, `specialFormsAndPrint.test.ts`):**
  - إنشاء وحدة المجال المشتركة `apps/web/src/lib/semenReportModel.ts` للحسابات السريرية الحية (`million / mL` و`million / ejaculate` لكل من الحيوية والدرجات `Grade A/B/C/D` و`Grade A+B` و`Dead forms in first hour`)، والموازنة التلقائية لقيمة `Grade D` عند تعديل `A` أو `B` أو `C` (`100 - A - B - C`) مع إمكانية التبديل/التعديل اليدوي، والحساب التلقائي للخلايا الميتة (`100 - Vitality`) والأشكال غير الطبيعية (`100 - Normal`)، مع توافق خلفي كامل مع السجلات القديمة المخزّنة.
  - إنشاء مولّد الطباعة المستقل `apps/web/src/app/api/samples/[id]/print/sfa/SfaPrintTemplate.ts` وربطه بـ `PrintBody.ts` لإصدار تقرير `Seminal Fluid Analysis` من صفحتين (`page 1 from 2` و`page 2 from 2`) متناسقاً مع ترويسة المختبر وصندوق المريض وألوان الفورمة الأساسية والعلامة المائية والتذييل على مقاسي `A4` و`A5`:
    - **الصفحة الأولى (`page 1 from 2`):** عنوان مركزي بخطين `Seminal Fluid Analysis`، وأقسام `Collection` (`Sample obtained by`, `Abstinence period`)، `Macroscopic Examination` (`Volume`, `Liquefaction time`, `Color`, `Reaction`, `Viscosity`)، `Microscopic Examination` (`Total Sperm Count: X million / mL = Y million / ejaculate` و`Pus`, `RBCs`, `Agglutination`, `Spermatogenic cells`, `Epithelial cells`)، وقسم `Sperm Vitality` (`After 1 hour %` و`million/ml` + خيار تسجيل الساعات `30min / 2nd / 3rd / 4th`) مع **منحنى الحيوية التفاعلي (`SVG`)** (`0-100` عبر `30min, 1st, 2nd, 3rd, 4th` و`Normal >60%`) و**الرسم التوضيحي التفاعلي للبويضة والحيوانات المنوية مع نسبة الحيوية الحية**.
    - **الصفحة الثانية (`page 2 from 2`):** قسم `Sperm Motility` و`First hour profile` بجدول موحّد المحاذاة (`Grade A`, `Grade B`, `Grade C`, `Grade D`, `Grade A+B`، والمرجع `Normal: Grade A > 25%, or Grade (A+B) > 50%`، و`Dead forms in first hour:`) مع **مخطط الأعمدة التفاعلي (`SVG`)** للحركة في الساعة الأولى، وقسم `Comment:` (`Normal sperm %`, `Abnormal sperm %` والملاحظات الإضافية).
  - ترقية شاشة إدخال النتائج `SemenFormModal.tsx` بكافة الحقول الجديدة ومفتاح التوازن التلقائي `Auto Grade D` ومعاينة ورقية حية تفاعلية لصفحتي التقرير (`Page 1` / `Page 2` / `Both`) تتحدث فورياً مع كل تعديل، والتحقق عبر `tests/unit/semenReportRedesign.test.ts` و`tests/unit/specialFormsAndPrint.test.ts` والفحص البصري الحي عبر `Puppeteer` (`A4`/`A5`) و`npm run verify`.

- **إصلاح جذري لمشاكل مصمم الفورمات والطباعة (المشرفين، محاذاة الشعار بجميع التصاميم الـ 27، والعلامة المائية المصوّرة) (`PrintHeader.ts`, `blank/print/route.ts`, `samples/[id]/print/route.ts`, `templates/preview/route.ts`, `PaperDesignerV2.tsx`, `LabContext.tsx`, `LogoSettingsControl.tsx`, `settingsLicenseRepo.ts`, `serverStore.ts`, `tests/unit/reportDesignerFixes.test.ts`):**
  - **تنظيف صندوق الطبيب المشرف وإزالة النصوص الإنجليزية والتواريخ والترخيص الوهمي:** استبدال السقوط الافتراضي `MOH-IQ-2026-8842` في `blank/print/route.ts` وتنظيف `MOH-IQ-2026-8842` و`MOH-2026` في `sanitizeReportLicense` و`settingsLicenseRepo.ts` و`serverStore.ts`، وحذف سطر `DATE:` في `MAYO_EXECUTIVE` وعناوين `DIRECTOR:`/`SPECIFICATION:` في `ACADEMIC_HOSPITAL`، ومنع حقن ألقاب إنجليزية احتياطية (`Consultant Clinical Pathologist` / `Dr. Laboratory Director`) عند ضبط المشرفين أو ترك اللقب فارغاً، وإصلاح علامة ` - ` العالقة في `BILINGUAL_WINGS` وخطأ السمة في `BLACK_WHITE`.
  - **تفعيل التحكم الكامل بمحاذاة وحجم وإزاحة الشعار عبر جميع قوالب الترويسة الـ 27 والقوالب القديمة:** تحديث `PrintHeader.ts` و`LogoSettingsControl.tsx` لدعم `يمين` و`يسار` و`وسط` (**على نفس السطر بين اسم المختبر وصندوق المشرف**) وإزالة قيود `overflow: hidden` و`max-width` التي كانت تقصّ العرض والإزاحة (`logoWidthMm`/`logoOffsetXMm`/`logoOffsetYMm`) على مقاسَي `A4` و`A5`.
  - **إصلاح ظهور وحفظ وطباعة العلامة المائية المصوّرة (`IMAGE`) ومنع سباقات الحفظ التلقائي:** توحيد محرك العلامة المائية (`renderReportWatermarkLayer` و`getReportWatermarkCss`) عبر المسارات الثلاثة مع إزالة `mix-blend-mode: multiply` وإضافة قواعد `@media print` والرجوع التلقائي إلى `logoUrl` عند اختيار وضع الصورة بدون صورة منفصلة؛ وترقية بطاقة العلامة المائية العلوية في `PaperDesignerV2.tsx` بزر رفع مباشر ومعاينة ونسخ شعار الترويسة وضغط الصور عبر `Canvas`؛ وحماية `LabContext.tsx` من تجاوز سعة `localStorage` وإضافة `isServerSynced` لمنع مسح صور `SQLite` عبر الحفظ التلقائي قبل اكتمال الجلب من الخادم. تم التحقق عبر اختبار `reportDesignerFixes.test.ts` (فحص إحداثيات `Chromium DOM` لكل القوالب الـ 27 + توليد `PDF`) و`npm run verify`.

- **إضافة خيار «المديات المرجعية العامة الموحّدة (لكل الأعمار والجنسين)» في قسم المديات بفورمة `CBC` (`cbcDemographicRanges.ts`, `cbcDeviceConfig.ts`, `CbcModal.tsx`, `CbcPrintTemplates.ts`, `serverStore.ts`, `cbcDemographicRanges.test.ts`, `cbcGeneralRanges.test.ts`):**
  - إضافة وضع `CbcRangeMode` (`'DEMOGRAPHIC' | 'GENERAL'`) والفئة الموحّدة `GENERAL` (`CBC_GENERAL_BRACKET` و`DEFAULT_CBC_DEMOGRAPHIC_MATRIX.GENERAL`) في `packages/domain/src/cbcDemographicRanges.ts` بحيث يتجاوز `resolveCbcDemographicBracket` و`getPatientCbcDemographicRanges` عمر وجنس المريض بالكامل عند تفعيل الوضع العام، مع دعم مطابقة الأسماء البديلة (`graPct`/`neutrophils` وغيرها) والحفاظ الكامل على تخصيصات الفئات الست عند العودة للوضع الديموغرافي.
  - إضافة حقل/بطاقة تفعيل «مديات مرجعية عامة موحّدة (لكل الأعمار والجنسين)» بمفتاح تبديل واضح أعلى قسم «تخصيص الأسماء والمديات المرجعية» في `CbcModal.tsx`؛ عند التفعيل تسقط وتتوقف أزرار الفئات العمرية والجنسية الست (`Disabled`) ويتحول جدول التعديل مباشرة إلى المديات العامة القابلة للتخصيص والاستعادة، مع تحديث شارة الفئة وحساب `isAbnormal` وتلوين المعاينة الحية ومزامنة الإعداد تلقائياً مع `/api/settings` (`extendedJson` دون أي تعديل على `schema.prisma`) عبر `saveCbcRangeConfig` و`fetchCbcRangeConfigFromServer`.
  - ربط كافة قوالب طباعة `CBC` في `CbcPrintTemplates.ts` (`CLASSIC_5PART`، `SWELAB_3PART`، `MINDRAY_3PART`، `MINDRAY_5PART`، `SYSMEX_3PART`، `WITH_HISTOGRAMS`، `COMPACT_GRID`، `DUAL_COLUMN`، `PEDIATRIC_CARDS`، `CLINICAL_MINIMAL`، `REFERENCE_BANDS`، `FLAG_FOCUS`، `FULL_DIFFERENTIAL`) بالمديات المحلولة من `getPatientCbcDemographicRanges(..., settings?.cbcRangeMode)` مع عرض شارة `REF: GENERAL (ALL AGES)` عند التفعيل وتغطية شاملة في `cbcDemographicRanges.test.ts` و`tests/unit/cbcGeneralRanges.test.ts`.

- **نظام التكيّف الذكي التلقائي لجميع أحجام الشاشات ومقاييس `Windows DPI` بدون تغيير أي تفصيلة في التصميم (`apps/desktop/services/displayScaleHelper.js`, `apps/desktop/main.js`, `AppShell.tsx`, `TrialLockGuard.tsx`, `ReceptionSidebar.tsx`, `patients/page.tsx`, `globals.css`, `tests/unit/displayScaleHelper.test.ts`):**
  - **محرك التكيّف التلقائي للعرض في `Electron` (`displayScaleHelper.js` + `main.js`):** قياس المساحة الفعلية الصافية للنافذة (`workAreaSize` / `contentSize` بعد حساب `Windows Display Scale`) وضبط `webContents.setZoomFactor` تلقائياً (`0.65–1.0`) عند الفتح، التكبير، تغيير الحجم، التنقل بين الشاشات، أو تغيير إعدادات العرض (`display-metrics-changed`)، مع إبقاء الشاشات الكبيرة (`>= 1440×820`) عند `1.0` بدون أي تغيير، وحساب حدود آمنة للنافذة (`computeSafeWindowBounds`)، وإضافة اختصارات `Ctrl +` / `Ctrl -` / `Ctrl 0` (العودة للضبط التلقائي) مع حفظ التفضيل في `userData/display-zoom.json`.
  - **تكيّف متصفحات الشبكة المحلية (`LAN`) وإصلاح ارتفاع شريط الفترة التجريبية:** إضافة تكيّف تلقائي مماثل في `AppShell.tsx` لمتصفحات `LAN` المكتبية (`>= 768px` خارج `Electron` مع إبقاء الطباعة `@media print` على `zoom: 1`)، وإصلاح قصّ أسفل الشاشة الناتج عن تداخل شريط `TrialLockGuard` مع `height: 100vh` في `AppShell.tsx` و`ReceptionSidebar.tsx` عبر متغيرات `--app-viewport-h` / `--app-viewport-w`.
  - **حماية مكان كتابة النتائج ومنع تكسّر الأزرار:** منع تكسّر نصوص أزرار الشريط العلوي وشريط الإجراءات في `globals.css` (`white-space: nowrap`) وضمان حد أدنى للارتفاع (`minHeight: 160px` / `200px` على الشاشات القصيرة) لحاوية جدول النتائج (`patients-results-table-wrap`) في `/patients`. تم التحقق عبر اختبار الوحدة `displayScaleHelper.test.ts` والفحص الحي عبر `Puppeteer` على `5` مقاسات حقيقية (`1920×1080 @ 100%`، `1920×1080 @ 150%`، `1366×768 @ 100%`، `1366×768 @ 125%`، `1024×768 @ 100%`).

- **حزمة تحسينات الطباعة الانتقائية والـ PDF وواتساب ويب و`HOMA-IR` ومنع تكرار المرضى (`print/route.ts`, `pdf/route.ts`, `whatsappWebEngine.ts`, `whatsappService.ts`, `useUnifiedWorkspace.ts`, `AddSampleTestsModal.tsx`, `UnifiedActionBar.tsx`, `PatientCardPanel.tsx`, `PrintPreviewModal.tsx`, `patients/page.tsx`, `sampleRepo.ts`, `patientRepo.ts`):**
  - **الطباعة الانتقائية ومنع طباعة الفحوصات بدون نتيجة:** إضافة مربع اختيار (`checkbox`) بجانب أيقونة حذف الفحص في جدول النتائج بصفحة سجل المرضى (`/patients`) مع تحديد كل الفحوصات افتراضياً ومربع «تحديد/إلغاء الكل»، ودعم معامل الاستعلام `testIds` في مسارات `/print` و`/pdf` و`/image` و`/images` و`/api/whatsapp/send-result`. كما تم فرض قاعدة أمان صارمة على الواجهة والخادم تمنع طباعة أي فحص بدون إدخال نتيجته نهائياً (مع حساب القيم المشتقة مثل `HOMA-IR` و`Lipid Panel` من جميع فحوصات العينة قبل الفلترة).
  - **إصلاح رسالة واتساب ويب («في انتظار هذه الرسالة قد يستغرق ذلك بعض الوقت» عند صاحب المختبر):** إضافة مخزن رسائل صادرة (`rememberSentMessage`/`getCachedMessage`) ودالة `getMessage` و`msgRetryCounterCache` (`BaileysMemoryCache`) وتغليف مفاتيح Signal بـ`makeCacheableSignalKeyStore` وجلب إصدار البروتوكول `fetchLatestBaileysVersion` مع `fallback` آمن في `whatsappWebEngine.ts` و`whatsappService.ts`.
  - **رفع قسم أنابيب السحب وزر طباعة الباركود:** إزالة قسم «أنابيب السحب المطلوبة» من `PatientCardPanel.tsx`، وإزالة زر طباعة «ملصق الباركود (`F2`)» واختصار `F2` من شاشة الاستقبال (`UnifiedActionBar.tsx`) ومن سجل المرضى (`patients/page.tsx`).
  - **الإدراج التلقائي لفحصَي `FBS` و`Fasting Insulin` مع مقاومة الأنسولين (`HOMA-IR`) بدون مضاعفة السعر:** عند اختيار `HOMA-IR` في شاشة الاستقبال (`useUnifiedWorkspace.ts`) أو في نافذة إضافة فحص من سجل المرضى (`AddSampleTestsModal.tsx`) يُدرج السكر الصائم والأنسولين الصائم تلقائياً بسعر `0` ضمن `HOMA-IR` مع حرية حذفهما واستعادة السعر الأصلي عند حذف `HOMA-IR`، ودعم `priceOverrides` الاختياري في `addSampleTestsSql` و`POST /api/samples/[id]/tests`.
  - **حفظ ومشاركة وإرسال النتيجة كملف `PDF`:** ترقية `/api/samples/[id]/pdf` و`puppeteerPdfGenerator.ts` لدعم `download=1` و`paperSize` و`testIds` و`hidePrevious`، وإضافة أزرار «حفظ PDF» و«مشاركة PDF» في `PrintPreviewModal.tsx` و«حفظ PDF» وخيار التبديل `صورة / PDF` لإرسال النتيجة عبر واتساب في `UnifiedActionBar.tsx` و`patients/page.tsx` و`send-result/route.ts`.
  - **منع تكرار المريض في سجل المرضى وفي الاقتراحات التلقائية:** توحيد هوية المريض وإعادة استخدام ملفه المطابق في `createSampleSql` (`sampleRepo.ts`)، وإزالة التكرار الظاهري في `searchPatientsSql` (`patientRepo.ts`)، ومنع إنشاء عينة مكررة عند إعادة الحفظ في نفس الجلسة مع تنبيه دمج زيارة اليوم في `UnifiedActionBar.tsx`، وتجميع القائمة اليمنى في `/patients` لعرض بطاقة واحدة لكل مريض مع شريط تبديل سريع بين زياراته.

- **تطبيق التصميم الرابع لتقرير فحص الإدرار العام (`G.U.E`) بنسخة إنجليزية خالصة (`PrintBody.ts`, `UrineFormModal.tsx`, `specialFormsAndPrint.test.ts`):**
  - استبدال بطاقات العرض السابقة في `apps/web/src/app/api/samples/[id]/print/PrintBody.ts` بجدول طبي موحّد من 3 أعمدة (`PARAMETER | RESULT | NORMAL RANGE`) ضمن تدرج الترويسة الزرقاء (`GENERAL URINE EXAMINATION (G.U.E)` / `COMPLETE URINALYSIS REPORT`) وفواصل الأقسام الثلاثة (`1. PHYSICAL EXAMINATION`، `2. CHEMICAL EXAMINATION`، `3. MICROSCOPIC EXAMINATION`) مع إزالة كافة النصوص العربية تماماً.
  - إضافة شارات الحالة الخضراء (`#dcfce7`) للقيم الكيميائية السليمة والشارات الحمراء (`#fee2e2` / `#dc2626`) للقيم غير الطبيعية، وإظهار صندوق الملاحظات السريرية (`Laboratory Notes & Remarks:`) عند توفر ملاحظات، مع دعم `A4`/`A5` و`specialFormFontSize` وتنسيق JSON الاحتياطي.
  - مطابقة نافذة المعاينة الحية داخل `apps/web/src/components/UrineFormModal.tsx` وتحديث اختبارات الانحدار في `tests/unit/specialFormsAndPrint.test.ts`.

- **دمج دعم جهاز `Dymind DH33 / DH36 (3-Part CBC)` مباشرة داخل النظام على المنفذ الموحّد `5000` (`devicePresets.ts`, `deviceEngine.ts`, `hl7Parser.ts`, `deviceBridgeService.js`, `devices/page.tsx`, `ingest/route.ts`, `serverStore.ts`):**
  - إضافة قالب الجهاز `dymind_dh33` ضمن قائمة الأجهزة الجاهزة في `/devices` مع خطوات الضبط الكاملة و21 معاملاً قياسياً على وضع `TCP_IP` (`HL7_V2`، منفذ `5000`، IP افتراضي `192.168.1.102`).
  - تحديث محلل `HL7 v2` في `apps/web/src/lib/deviceEngine.ts` و`apps/server/src/utils/parsers/hl7Parser.ts` لاستخراج رقم العينة تلقائياً من `PID-3`/`PID-2` عند خلو `OBR-2`/`OBR-3`، وقبول النتائج السريرية الرقمية من مقاطع `OBX` ذات النوع `IS` مع استمرار تجاهل مقاطع البيانات الوصفية (`Take Mode`, `Test Mode`, `0800x`).
  - تحديث جسر الأجهزة المدمج `apps/desktop/services/deviceBridgeService.js` لتمييز الأجهزة الواردة على المنفذ `5000` عبر IP الجهاز أو ترويسة `MSH`/`H|` (`Dymind DH33/DH36` وغيره) بدلاً من الاعتماد على مفتاح `Mindray BC-30` الافتراضي فقط، مع التحقق عبر `tests/unit/dymindDh33Support.test.ts`.

## [v2.4.4] - 2026-11-17

- **إضافة 17 نمط ترويسة حديث ومبتكر بعد التحقق عبر `Puppeteer` (`reportTemplates.ts`, `PrintHeader.ts`, `PaperDesignerV2.tsx`, `preview/route.ts`, `blank/print/route.ts`, `samples/[id]/print/route.ts`):**
  - توسيع `REPORT_HEADER_OPTIONS` وخرائط التحويل في `packages/domain/src/reportTemplates.ts` من `10` إلى `27` نمط ترويسة معتمداً (إضافة `#11` إلى `#27`: `vertical_bookmark_tab`, `bauhaus_mosaic_tiles`, `pulse_wave_diagnostic`, `smart_pass_ticket`, `cover_overlap_stage`, `corner_quadrant_arch`, `pill_stadium_banner`, `shield_bridge_dock`, `suspended_wave_orb`, `intertwined_s_ribbons`, `orbital_ring_capsule`, `sculpted_notch_pocket`, `layered_fan_cards`, `wraparound_corner_pill`, `crown_bridge_medallion`, `teardrop_flow_header`, `aurora_floating_dock_pro`) مع مساعد `isModernCuratedTemplate`.
  - تطبيق كافة التصاميم الـ `17` في `PrintHeader.ts` بدعم كامل لجميع إعدادات البرنامج (`A4` و`A5`، تعدد المشرفين، `labNameStyle`، `labNameAlignment`، `labNameFontSize`، الشعار المخصص، `QR` والباركود، وإظهار/إخفاء العناصر) وربطها بتنسيقات `templateCss` في مسارات المعاينة والطباعة وتحديث عداد مصمم الفورمات في `PaperDesignerV2.tsx`.
  - استبعاد نمط `tri_floating_capsules` بعد كشف اختبار `Puppeteer` لتجاوزه ارتفاع الورقة على مقاس `A5` (`232px`) مع 3 مشرفين وباركود، وتحديث وتمرير `session7Modifications.test.ts` و`supervisors.test.ts` (7/7) و`previewHeaderSelection.test.ts` و`npm run verify`.

- **إنهاء تأخير الانتقال من سجل المرضى (`/patients`) إلى شاشة تسجيل المرضى (`/`) وتسريع الكتالوج وتحصين المراقب الخلفي (`useUnifiedWorkspace.ts`, `grouping.ts`, `AppShell.tsx`, `UnifiedWorkspace.tsx`, `catalogCache.ts`, `catalogRepo.ts`, `tests/route.ts`, `specialties/route.ts`, `ready/route.ts`, `health/route.ts`, `whatsappWebEngine.ts`):**
  - **المرحلة 1 (الواجهة وشاشة الاستقبال `/`):**
    - إضافة كاش `WeakMap` على كائن الفحص في `classifyTestCanonical` (`packages/domain/src/grouping.ts`) وكاش على مستوى الوحدة لـ `staticCategoryCounts` ومشاركة `mostUsedTests` ومنع إعادة التحديث غير الضرورية لـ `frequencyMap` في `useUnifiedWorkspace.ts` (تقليص زمن حساب الأقسام عند العودة إلى `/` من `~285–440 ms` إلى **`0 ms`**).
    - توحيد غلاف `AppShell.tsx` و`UnifiedWorkspace.tsx` لإبقاء `ReceptionSidebar` و`UpdateNotificationBanner` مركّبَين بشكل دائم دون `unmount/mount` عند التنقل بين `/patients` و`/`، مع إضافة `router.prefetch('/')` في `patients/page.tsx`.
    - تحويل استيراد `catalogData` في `catalogCache.ts` إلى تحميل كسول احتياطي، وتحويل `ClinicalFormWorkstationModal` في `ResultsGridPanel.tsx` و`PrintPreviewModal` في `UnifiedActionBar.tsx` إلى `next/dynamic({ ssr: false })`، مما قلّص حزمة العميل لصفحة `/` من **`1,371,252` بايت (`16` chunk)** إلى **`600,442` بايت (`10` chunk)** (توفير `~771 KB` بنسبة `56%`).
  - **المرحلة 2 (كاش الخادم و`ETag` لمسارَي `/api/tests` و`/api/specialties`):**
    - إضافة كاش ذاكرة مُصدَّر بنسخة (`getCatalogRepoCacheVersion` / `invalidateCatalogRepoCache`) في `catalogRepo.ts` يُبطَل فوراً عند أي تعديل على التحاليل أو الباقات أو الاختصاصات أو المجموعات، مع تخزين الاستجابة المجمّعة ودعم `ETag` / `If-None-Match` (`304 Not Modified`) في `/api/tests/route.ts` و`/api/specialties/route.ts` (تقليص زمن الاستجابة الدافئة من `~500–850 ms` إلى **`2–4 ms`** لـ `304` و`20–35 ms` لـ `200`).
  - **المرحلة 3 (تحصين `Watchdog` وإيقاف حلقة واتساب `428` مع الحفاظ على `connection_limit=1`):**
    - رفع مهلة فحص استجابة `SQLite` في `/ready` و`/health` إلى `6000 ms` (`6500 ms` في `main.js`) وتخطي الفحص أثناء `walInitPromise` أو `serverStartPromise` لمنع الإنذارات الكاذبة.
    - تحديث `hasSavedCredentials()` في `whatsappWebEngine.ts` و`hasRegisteredCredentials()` في `whatsappService.ts` للتحقق من وجود حساب مقترن فعلياً (`me.id` أو `registered === true`) داخل `creds.json`، واحترام سقف `reconnectAttempts >= 8` في `initSocket(false)` لمنع حلقات إعادة الاتصال `428` للجلسات غير المقترنة.

- **إصلاح تشوه فورمة تخثر الدم وبقية الفورمات السريرية التخصصية (`ClinicalFormWorkstationModal.tsx`, `AmhFormModal.tsx`, `ChemistryModal.tsx`, `ResultsGridPanel.tsx`):**
  - استبدال جميع أصناف Tailwind CSS غير المترجمة (لعدم وجود `tailwindcss` في `apps/web`) بأنماط `inline CSS` ومتغيرات الثيم (`var(--bg-card)`, `var(--bg-input)`, `var(--text-main)`, `var(--border-color)`) مع دعم الوضع الليلي وإغلاق `Escape`/النقر الخارجي في `ClinicalFormWorkstationModal.tsx` لجميع الفورمات الخمس (`COAG_PROFILE` تخثر الدم، `BLOOD_FILM` مسحة الدم، `BODY_FLUID` سوائل الجسم، `STONE_ANALYSIS` تحليل الحصى، `OGTT_CURVE` منحنى تحمل السكر)، مع إعادة تعيين الحالة الافتراضية عند الفتح دون قيمة مسبقة.
  - تطبيق نفس الإصلاح الشامل للأنماط المضمنة على فورمة مخزون المبيض `AmhFormModal.tsx` ومحطة الكيمياء السريرية `ChemistryModal.tsx` بعد التحقق من بقية فورمات العمل (`GseModal`, `SemenFormModal`, `CbcModal`, `MicrobiologyModal`, `BhcgFormModal`, `UrineFormModal`).
  - تصحيح الخطأ الإملائي `'فومرة مسحة الدم'` إلى `'فورمة مسحة الدم'` في `ResultsGridPanel.tsx`، وإضافة فحص انحدار في `tests/unit/specialFormsAndPrint.test.ts` لمنع عودة أصناف Tailwind غير المترجمة في نوافذ الفورمات.

## [v2.4.3] - 2026-11-16

- **تسريع تبويب دليل التحاليل ومنع ازدواجية حفظ الإعدادات (`settings/page.tsx`):**
  - إضافة ترقيم صفحات (`Pagination` بواقع `50` تحليلاً لكل صفحة) لجدول «دليل التحاليل والأسعار» في `apps/web/src/app/settings/page.tsx` مع شريط تنقل سفلي، لتقليص عدد الصفوف المرسومة من `1,390` صفاً (`~28,000` عقدة DOM) إلى `50` صفاً فقط وإنهاء تأخر تفكيك الشجرة (`unmount`) عند الانتقال بين الصفحات.
  - إضافة `debounce` (`250ms`) لحقل البحث في الكتالوج (`catalogSearch` -> `debouncedCatalogSearch`) ومنع إعادة تفريغ الجدول عند التحديث الصامت في `loadCatalog(true)`.
  - منع إطلاق طلبَي `POST /api/settings` متزامنين عند تبديل إعداد الإرسال التلقائي للواتساب أو إظهار النتيجة السابقة عبر تمرير `syncRemote = false` إلى `updateLabProfile` ودمج الحفظ في طابور `queueSettingsPatchSave` مؤجل (`250ms`).
- **تخفيف الكتابات الخلفية في الترخيص وكاش QR وإضافة `Watchdog` للتعافي الذاتي بعد الخمول (`license/status/route.ts`, `network/status/route.ts`, `ready/route.ts`, `health/route.ts`, `desktop/main.js`):**
  - تحويل مسار `GET /api/license/status` إلى قراءة فقط في الوضع المستقر عبر تقييد تحديث `lastClockCheck` و`maxMonotonicTime` في `SQLite` ليكون مرة كل `30` دقيقة كحد أقصى (`shouldPersistClockCheck`) بدلاً من الكتابة في كل فحص دوري كل `5` دقائق.
  - إضافة كاش في الذاكرة (`__labryoNetworkQrCache`) لصورة `QRCode.toDataURL` في `/api/network/status` لمنع إعادة توليدها مع كل فحص اتصال `SSE`.
  - تزويد مسارَي `/ready` و`/health` بفحص استجابة `SQLite` فعلي (`SELECT 1;` بمهلة `3000ms` عند تهيئة `WAL` أو تمرير `?db=1`) وإرجاع `503` عند تعلّق قاعدة البيانات.
  - إضافة مراقب صحة خلفي (`startBackgroundHealthWatchdog` كل `15s` في `apps/desktop/main.js`) وتحديث `handlePowerOrUnlockRecovery` وحلقة الاستعادة لإعادة تشغيل الخادم الخلفي تلقائياً عبر `killBackendProcess({ forRestart: true })` عند فشل الفحص 3 مرات متتالية حتى لو كانت العملية حيّة (`exitCode === null`).
- **إصلاح تعطل قاعدة البيانات والقفل العالق بعد التحديث (`sqliteLock.ts`, `prisma.ts`, `main.js`, `updateService.js`, `installer.nsh`):**
  - نقل `acquireDbWriterLockWithWait` من وقت تحميل الوحدة المتزامن في `initPrismaClient()` إلى التهيئة غير المتزامنة `initDbWAL()` مع مهلة انتظار (`2500ms`) لتفادي انهيار جميع مسارات API بصفحة `500` HTML قبل كتلة `try/catch`.
  - إضافة تخزين اسم الملف التنفيذي (`executable`) داخل `lab.db.lock` والتحقق عبر `tasklist` في Windows لمنع احتجاز القفل عند إعادة استخدام رقم `PID` لعملية ليست `node.exe`.
  - تصحيح مسار الإغلاق الآمن قبل التحديث: إرجاع وعد `killBackendProcess()` في `beforeInstallHandler` بـ `main.js`، وتوحيد المنفذ الاحتياطي في `updateService.js` على `8080` مع حقن `setWebPortProvider` وتمرير ترويسة `x-labryo-exit`، وإصلاح مرشح تنظيف عمليات `node.exe` في `updateService.js` و`installer.nsh` ليشمل `*\resources\engine\*` و`*Labryo*` وإغلاق المنفذ `8080`.
- **تحسين معالجة أخطاء الواجهة في المالية ومعاينة القوالب (`financials/page.tsx`, `PaperDesignerV2.tsx`):**
  - استبدال `Promise.all` الصامت في `/financials` بـ `Promise.allSettled` مع عرض شريط خطأ واضح وزر `إعادة المحاولة` بدلاً من إظهار `0 د.ع` كأنها أرصدة حقيقية.
  - إضافة حالة خطأ صريحة وزر `إعادة توليد المعاينة` في `PaperDesignerV2.tsx` عند فشل `/api/templates/preview` بدلاً من الدوران اللانهائي.
- **توسيع الاختبارات وبوابات فحص الدخان (`phase1_db_and_shutdown.test.ts`, `updater.test.ts`, `build-standalone-installer.js`, `build-legacy-installer.js`):**
  - تغطية حالة إعادة استخدام `PID` لعملية غير `node.exe` ومهلة `acquireDbWriterLockWithWait` وتدفق الإغلاق في `updater.test.ts`، وحقن قفل عالق وفحص `/api/samples` و`/api/financials/summary` و`/api/templates/preview` في بوابات فحص الدخان للنسختين الحديثة والشاملة.

## [v2.4.2] - 2026-11-16

- **استعادة كامل المديات المرجعية الحديثة متعددة المراحل والأعمار والجنس (`catalogData.ts`، `lab.db`):**
  - استعادة المديات المرجعية الحديثة لـ `251` فحصاً (`456` مدىً فرعياً في الكتالوج القياسي و`465` صفاً في جدول `ReferenceRange` بقاعدتي `lab.db`) بما يشمل مراحل الهرمونات (`LH`, `FSH`, `PRL`, `E2`, `PRG`, `PROG`, `AMH`, `BHCG`, `TSH`, `TESTO`, `DHEA-S`, `17-OHP`, `ACTH`, `CORTISOL`, `SHBG`, `PTH`, `FT3`, `FT4`) وفحوصات الدم والكيمياء والكبد والكلى والفيتامينات والمعادن ودلالات الأورام والمناعة.
  - الحفاظ على التحسينات المضافة في `v2.4.1` (`HOMA`, `HOMA-IR`, `HS-CRP`, `NON-HDL`, `PT-INR`, `VITD`, `HBA1C`, `UPCR`, `LATEX-PREG`, `PREG-QUAL`, `CRP-Q`, `HGB`, `HDL` والفحوصات الأربعة المضافة حديثاً) مع ترقية `CATALOG_SYNC_VERSION` إلى `'2026-11-16-v241-modern-reference-ranges'` لمزامنة قواعد المستخدمين تلقائياً دون المساس بالتعديلات اليدوية (`isUserEdited`).
  - التحقق الشامل من دورة طلب الفحوصات وحفظ النتائج وظهور كافة المديات التفصيلية في التقرير النهائي المطبوع (`/api/samples/[id]/print`).

## [v2.4.1] - 2026-11-16

- **إصلاح ثبات الترويسة على وضع الورق المروّس وإخفاء اسم المختبر في معاينة مصمم الفورمات وطباعة النماذج الفارغة (`templates/preview/route.ts`، `templates/blank/print/route.ts`، `PaperDesignerV2.tsx`، `LabContext.tsx`):**
  - إصلاح شرط `isPreprinted` في `apps/web/src/app/api/templates/preview/route.ts` و`apps/web/src/app/api/templates/blank/print/route.ts` بحيث لا يفرض `letterheadMode === 'PREPRINTED'` وضع الورق المطبوع مسبقاً عندما يكون `headerMode === 'DIGITAL'`.
  - تصحيح القيمة الافتراضية في `LabContext.tsx` وتهيئة وأزرار `PaperDesignerV2.tsx` (بما فيها زر «ترويسة رقمية»، واختيار أنماط الترويسة العشرة، وزر «التصميم الكامل الملون»، وحذف صورة الخلفية) لتحديث `letterheadMode` إلى `'DIGITAL_BACKGROUND'` بدلاً من إبقائها على `'PREPRINTED'`.
  - إضافة اختبار وحدة/تكامل `tests/unit/previewHeaderSelection.test.ts` للتحقق من تبديل أنماط الترويسة في المعاينة الرقمية واحترام وضع `PREPRINTED` الصريح.

- **إضافة قسم الفحوصات السيرولوجية (`Serology`) وإتاحة تغيير قسم أي فحص من داخل البرنامج (`catalogOrdering.ts`، `useUnifiedWorkspace.ts`، `settings/page.tsx`، `catalogRepo.ts`، `grouping.ts`، `PrintBody.ts`):**
  - إضافة قسم `SEROLOGY` (`Serology` / `الفحوصات السيرولوجية`) في شريط أقسام شاشة الاستقبال (`RECEPTION_CATEGORIES`) مع تجميع الفحوصات السيرولوجية الروتينية (`WIDAL`، `ROSE-BENGAL`، `WRIGHT`، `HBSAG`، `HCV`، `HIV`، `VDRL`، `TPHA`، `TORCH`، `H. pylori`، `CRP`، `RF`، `ASO` وغيرها) تلقائياً داخله.
  - إضافة قائمة منسدلة لتغيير القسم (`category`) مباشرة عند تعديل أو إضافة أي تحليل داخل `/catalog` (`/settings`) مع حفظ علامة التعديل اليدوي (`categoryUserEdited`) في `SystemKV` (`catalog:userCategoryEditedIds`) وتحديث الكاش فوراً.
  - إعطاء الأولوية للقسم المعدّل يدوياً في شاشة الاستقبال (`matchesReceptionCategory`) وفي تصنيف التقرير المطبوع (`classifyTestCanonical` في `grouping.ts`) وإضافة ترجمة `'الفحوصات السيرولوجية' -> 'Serology'` في `PrintBody.ts` و`route.ts`.
- **إصلاح تجمد التطبيق بعد الخمول وفقدان التركيز أثناء التنقل بين الشاشات (`desktop/main.js`، `ConfirmModal.tsx`، `NetworkSyncProvider.tsx`، `api.ts`، نوافذ العمل):**
  - استبدال جميع نوافذ `window.confirm` و`alert` المتبقية بمكوّن React RTL آمن (`ConfirmModal.tsx` / `useConfirmDialog`) في `patients/page.tsx` و`CatalogCartPanel.tsx` و`NetworkSettingsPanel.tsx` و`UpdateNotificationBanner.tsx` و`CriticalCallModal.tsx` و`SampleRejectionModal.tsx` لمنع تعليق تركيز Chromium/Electron واسترجاع التركيز عند الإغلاق.
  - إضافة معالجات `powerMonitor` (`resume` / `unlock-screen`) و`restoreMainWindowFocus()` بعد إغلاق نوافذ الطباعة والتصدير المخفية وإزالة أعلام GPU التجريبية غير المستقرة (`enable-zero-copy` / `enable-gpu-rasterization`) في `apps/desktop/main.js`.
  - إزالة حقن CSS العام الذي كان يعطل نقر الأزرار عند انقطاع الشبكة الوهمي في `NetworkSyncProvider.tsx`، وإضافة `AbortController` بمهلات زمنية محددة لطلبات `apiRequest` في `apps/web/src/lib/api.ts`، وحراسة سباقات التحميل واختصار `F2` في `patients/page.tsx`.
- **تبسيط وتوحيد ألوان فورمة الخروج (`G.S.E`) في الواجهة والطباعة (`GseModal.tsx`، `PrintBody.ts`):**
  - اعتماد لوحة ألوان طبية موحدة من 3 ألوان فقط (ألوان محايدة متوافقة مع الوضعين + لون رئيسي موحد `#0284c7` + لون تنبيه `#dc2626` للنتائج الشاذة فقط) وإزالة الفوضى اللونية السابقة (الأصفر والبنفسجي والتركواز والأزرار المشبعة).
- **تطوير مصمم الفورمات بمعاينة حية 1:1 وإصلاح الهوامش والباركود ومطابقة الطباعة (`PaperDesignerV2.tsx`، `/api/templates/preview`، `PrintHeader.ts`، `samples/[id]/print/route.ts`، `templates/blank/print/route.ts`):**
  - إنشاء نقطة نهاية المعاينة الفعلية `/api/templates/preview` واستبدال المعاينة الوهمية في `PaperDesignerV2.tsx` بـ `<iframe srcDoc>` مطابقة 1:1 للطباعة (`normal`، `dense`، `blank`، `unlined` مع دعم الأوراق `A4`/`A5` والتكبير والتصغير ورفع الترويسة والتحكم بالباركود الخطي `showBarcode` وموضعه `barcodePosition`).
  - تطبيق الهوامش الفعلية مباشرة على `.report-card` مع `@page { margin: 0 }` في كل من مسار طباعة التقارير والنماذج الفارغة (`@media print`) لمنع تشوه الهوامش العليا والسفلى أو انقباض الترويسة الكاملة، وضبط حدود الهوامش الجانبية (`0..50 ملم`).
  - إصلاح قص باركود `Code-128` وإظهاره بوضوح عبر `generateBarcodePatternSvg` ومنع تجاوز بطاقات صندوق المريض على ورق `A5` وتطبيق أولوية إعدادات `SQLite` على اللقطة الأولية غير المكتملة في `samples/[id]/print/route.ts`.
- **اعتماد المديات الطبيعية للنسخة السابقة `v2.1.8` مع الإبقاء على الحالية للفحوصات الجديدة (`catalogData.ts`، `catalogSync.ts`، `sqliteSync.ts`، `catalogRepo.ts`، `lab.db`):**
  - استعادة المديات المرجعية من النسخة المرجعية (`v2.1.8`) لـ `745` فحصاً كانت تمتلك مدىً طبيعياً، والإبقاء على المديات الحالية لـ `626` فحصاً (بما فيها الفحوصات الأربعة المضافة حديثاً)، مع مزامنة معاملاتية عبر `SystemKV` (`catalog:rangesSyncVersion`) تحفظ تعديلات المختبر الشخصية (`isUserEdited`).

## [v2.4.0] - 2026-11-15

- **تحسين سرعة التنقل بين الصفحات واستقرار حزمة الواجهة (`layout.tsx`، `Toast.tsx`، `api.ts`، `loading.tsx`، `patients/page.tsx`، `patientRepo.ts`):**
  - إزالة روابط تحميل خطوط `Google Fonts` الخارجية من التخطيط الجذري `apps/web/src/app/layout.tsx` (والاعتماد على الخطوط المحلية المضمّنة) لمنع تعليق التصيير في البيئات المحلية المغلقة/دون إنترنت.
  - تغليف قيمة `ToastContext.Provider` بـ `useMemo` في `apps/web/src/components/Toast.tsx` لمنع إعادة تنفيذ `loadData` غير الضرورية في `/patients` و`/devices` عند إظهار أو إخفاء الإشعارات.
  - تحويل استيراد `catalogData` الضخم (`~506 KB`) في `apps/web/src/lib/api.ts` إلى استيراد كسول (`await import('./catalogData')`) داخل مسار الاحتياط فقط لتخفيف حزمة `First Load JS` لبقية الصفحات.
  - إزالة `export const dynamic = 'force-dynamic'` من 24 صفحة عميل ثابتة لتمكين التصيير الساكن في Next.js مع إضافة مؤشر تحميل عام خفيف في `apps/web/src/app/loading.tsx`.
  - تسريع صفحة المرضى (`/patients`) عبر تمرير `includeDeltaCheck=false` في الطلب الأولي لقائمة العينات (مع احتساب الزيارات السابقة من المريض النشط)، والتحميل الكسول لنوافذ `PrintPreviewModal` و`AddSampleTestsModal` مع ربط عرضها بالفتح الفعلي، وتوحيد استعلام `getPatientDetailSql` في `apps/web/src/lib/repos/patientRepo.ts` لاستبعاد الجلب المزدوج لعينات وفحوصات المريض.

- **توحيد معاينة مصمم الفورمة في الإعدادات مع مخرجات الطباعة الفعلية (`PaperDesignerV2.tsx`، `PrintHeader.ts`، `samples/[id]/print/route.ts`، `templates/blank/print/route.ts`):**
  - مطابقة قوالب الترويسة العشرة (`PRISM_WAVE`، `DIAGONAL_STUDIO`، `SPLIT_CAPSULES`، `NAVY_GOLD_PRESTIGE`، `RIBBON_SIDE_CREST`، `BILINGUAL_MODERN_BANNER`، `LUMINOUS_RINGS`، `COMPACT_COLORFUL_A5`، `MINIMAL_PURE_LINE`، `CLASSIC`) في `PrintHeader.ts` مع التصميم المعروض في المعاينة المباشرة (`PaperDesignerV2.tsx`) بما يشمل التدرجات، الأشرطة الجانبية/الأفقية، أسلوب اسم المختبر (`labNameStyle`)، لون نص الترويسة (`headerTextColor`)، وعرض جميع المشرفين دون اقتطاع، وتمرير `borderColor` و`headerBgColor` لصندوق بيانات المريض (`renderPatientMetaBox`).
  - إصلاح ضياع إطار الفورمة (`showReportBorder` / `borderColor`) وتكرار الهوامش داخل `@media print` في `apps/web/src/app/api/samples/[id]/print/route.ts` و`apps/web/src/app/api/templates/blank/print/route.ts`، وتطبيق هوامش المستخدم ولون الخلفية (`formBgColor`) في المعاينة والطباعة على حد سواء، وإزالة استيراد خطوط Google الخارجية من الطباعة والمعاينة.
  - توحيد بناء حمولة الإعدادات (`buildSettingsPayload`) وتصحيح تمرير `paperSize` في الحفظ التلقائي داخل `PaperDesignerV2.tsx` مع مزامنة/حفظ فوري قبل فتح نافذة «تجربة الطباعة» أو «طباعة الفورمة الفارغة» لضمان مطابقة فورية.

- **إزالة كافة التقارير والملاحظات السفلية أسفل نتائج الفحوصات في الطباعة ونوافذ الإدخال (`PrintBody.ts`، `CbcPrintTemplates.ts`، نوافذ العمل):**
  - إزالة صناديق الملاحظات والانطباعات والتوصيات السفلية من قوالب الطباعة في `apps/web/src/app/api/samples/[id]/print/PrintBody.ts` لكلٍّ من `Microbiology` (`NOTES`) و`G.U.E` و`G.S.E` (`Clinical Note`) و`S.F.A` (`Laboratory Notes`) و`AMH` (`Clinical Assessment` / `Note`) و`Total β-HCG` (`Clinical Footnote` / `Pathologist / Laboratory Comment`) والفورمات التخصصية الخمس (`BLOOD_FILM`، `BODY_FLUID`، `STONE_ANALYSIS`، `COAG_PROFILE`، `OGTT_CURVE`)، وتعطيل `buildMentzerHtml` في `CbcPrintTemplates.ts`.
  - تفريغ النصوص التلقائية الافتراضية ونصوص القوالب الجاهزة (`applyPreset`) وإزالة كتل معاينة الملاحظات السفلية من نوافذ `SemenFormModal.tsx` و`GseModal.tsx` و`UrineFormModal.tsx` و`BhcgFormModal.tsx` و`AmhFormModal.tsx` و`MicrobiologyModal.tsx` و`CbcModal.tsx` لتتطابق المعاينة مع الورقة المطبوعة.
  - تحديث تأكيدات `tests/unit/specialFormsAndPrint.test.ts` واجتيازها بالكامل، واجتياز `tests/acceptance/acceptance_suite.test.ts` (`9/9`) وحزمة `npm run verify` (`typecheck`، `lint:boundaries`، `test:golden` `6/6`، `build`).

- **إصلاح ربط الهاتف عبر الشبكة المحلية وتثبيت الأيقونة والانتقال لشاشة المختبر (`connect/page.tsx`، `middleware.ts`، `networkDeviceManager.ts`، `NetworkSyncProvider.tsx`، `manifest.json`):**
  - تحويل `apps/web/public/logo.png` (الذي كان بصيغة JPEG) إلى ملف `PNG` حقيقي (`512x512`) وتوليد أيقونات `icon-192.png` و`icon-512.png` وتحديث `manifest.json` والسماح بها في `middleware.ts`، مع توضيح اختيار «إنشاء اختصار» (Create shortcut) على أندرويد عند الاتصال عبر `http://` المحلي لتفادي رسالة «لا يمكن التثبيت»، وتحسين كشف أجهزة اللمس والأجهزة اللوحية.
  - توحيد سر توقيع رموز الأجهزة بين `networkDeviceManager.ts` و`middleware.ts` (`JWT_SECRET || LABRYO_DEVICE_SECRET || 'labryo_device_seal'`) وفصله عن `BACKUP_ADMIN_SECRET` الذي يتغير وقت التشغيل في Node.js فقط، مع إعادة توقيع رموز الأجهزة القديمة تلقائياً في `verifyDeviceToken` ومزامنتها في `NetworkSyncProvider.tsx`.
  - استبدال روابط `<Link href="/">` في `/connect` بدالة `handleEnterLab` (`window.location.assign('/')`) لتجنب تخزين Next.js المؤقت لإعادة التوجيه `/ -> /connect`، وإرسال طلب الاقتران (`action: 'request'`) تلقائياً عند تعذر `auto_pair` مع توجيه واضح للرمز عند النقر قبل الاعتماد.
  - التحقق عبر `tests/unit/lanConnectAndPwa.test.ts`، و`phase0_hardening.test.ts` (8/8)، و`phase1_security.test.ts` (15/15)، و`typecheck`، و`lint:boundaries` (316 ملفاً)، و`npm run build`.

- **إخفاء الأسماء العربية بجانب الفحوصات مع إبقائها للبحث فقط:**
  - إضافة دالة `formatTestDisplayName` في `apps/web/src/lib/formatters.ts` لتنقية الاسم المعروض للفحص من أي لاحقة أو نص عربي مضمّن دون تعديل البيانات المخزنة أو البحث.
  - إزالة عرض `arabicName` بجانب/أسفل الفحوصات في `AddSampleTestsModal.tsx` و`TechnicianCommandCenter.tsx` مع الإبقاء الكامل على البحث بالاسم العربي (`arabicName` و`name`) في كافة نوافذ البحث.
  - تطبيق `formatTestDisplayName` عند عرض أسماء الفحوصات في `CatalogCartPanel.tsx` و`ResultsGridPanel.tsx` و`PatientCardPanel.tsx` و`SpecialtiesManagerModal.tsx` و`tubeBadges.ts` و`patients/page.tsx` و`settings/page.tsx` (بما فيها نافذة المديات المرجعية) و`verify/[id]/page.tsx` و`ClinicalFormWorkstationModal.tsx`، مع إضافة اختبار `tests/unit/formatTestDisplayName.test.ts` واجتياز `typecheck` و`lint:boundaries` و`catalogSync.test.ts` و`npm run build:web`.

- **إصلاح وتطوير فورمة السائل المنوي (`SFA`) ومراجعة شاملة لجميع الفورمات الجاهزة وتقارير طباعتها:**
  - **1. فورمة السائل المنوي (`SemenFormModal.tsx` و`globals.css`):**
    - إصلاح خطأ أزرار التركيز السريعة (`c.startsWith('0')` بدل `c.includes('0')`) الذي كان يحول القيم `10/60/80/100` إلى `0`، وإصلاح حقن `ERC: Nil%` عند الحفظ، وإصلاح `borderLeft` الفاصل في لوحة المعاينة المباشرة مع إضافة استجابة `< 960px` عبر `.sfa-workspace-split`/`.sfa-preview-pane`.
    - إضافة وضع العرض السريع الموحد (`All Sections (Fast View)`) كوضع افتراضي لسرعة الإدخال دون تشتت التبويبات مع الإبقاء على التبويبات المنفردة، وإضافة إدخال مخصص (`allowCustom`) لـ `Abstinence Period` و`pH` مع خيار `3-5 days`، وتحديث قوالب `LEUKO`/`ASTHENO`/`OLIGO` ومعالجة إنذار `0%` الكاذب في حالة `Azoospermia`.
  - **2. تقرير طباعة السائل المنوي والفورمات الروتينية (`PrintBody.ts` و`GseModal.tsx`):**
    - إعادة بناء ورقة `SFA` المطبوعة في `PrintBody.ts` على شكل جداول سريرية مزدوجة منسّقة لورق `A4` و`A5` وفق حدود `WHO 6th Edition` (`Volume >= 1.4 mL`, `pH >= 7.2`, `Concentration >= 16 M/mL`, `Total >= 39 M/ejac`, `PR >= 30%`, `PR+NP >= 42%`, `Vitality >= 54%`, `Normal Forms >= 4%`) مع التمييز التلقائي للنتائج غير الطبيعية (باستثناء `0%` عند `Azoospermia`)، وتنظيف `ERC: Nil%`، وإبقاء إخفاء `Diagnostic Impression` في الورقة المطبوعة.
    - إصلاح كسر وسم `div` في ترويسة المعاينة الحية داخل `GseModal.tsx`، وتحديث شبكات طباعة `GUE` و`GSE` لدعم التجاوب مع ورق `A5` وتمييز القيم غير الطبيعية عبر `isGueFindingAbnormal` و`isGseFindingAbnormal`.
  - **3. توحيد حقول الفورمات التخصصية الخمس في الطباعة وربطها بصفحة المرضى (`PrintBody.ts` و`patients/page.tsx`):**
    - مطابقة مفاتيح JSON المحفوظة من `ClinicalFormWorkstationModal.tsx` داخل `PrintBody.ts` لجميع الفورمات (`BLOOD_FILM`: `plateletsMorphology`، `BODY_FLUID`: `globulin`، `STONE_ANALYSIS`: `ammonium`/`carbonate` ومنع تكرار `mg`، `COAG_PROFILE`: `ptPatient`/`apttPatient`، `OGTT_CURVE`: حقول `fastingBlood`/`hour*Blood`/`hour*Urine`/`interpretation`).
    - ربط `ClinicalFormWorkstationModal` و`detectSpecializedClinicalForm` داخل `apps/web/src/app/patients/page.tsx` لإمكانية فتح هذه الفورمات من سجل المرضى مباشرة.
  - **4. التحقق الآلي:** إضافة `tests/unit/specialFormsAndPrint.test.ts` واجتيازه بالكامل، واجتياز `npm run lint:boundaries` (`316` ملفاً، `0` انتهاكات) و`npm run test:golden` (`6/6`).

- **إنجاز خطة التطوير والتحسين الشاملة ذات النقاط السبع وبناء نسخ سطح المكتب لجميع المستخدمين:**
  - **1. فصل نتائج فحوصات الأجسام المضادة (`IgG` / `IgM` / `NS1`):**
    - تحديث `qualitativeResultOptions.ts` لفحص `getAntibodySubfields(test) !== null` قبل فحص الحدود الرقمية (معالجة `CHLAM-IGG` وبقية الفحوصات الهجينة ذات عتبات ELISA)، وتحديث `QualitativeResultInput.tsx` و`ResultsGridPanel.tsx` و`patients/page.tsx` لعرض حقول منفصلة لكل جزء (`IgG`, `IgM`, إلخ)، وتفكيك الصفوف في `PrintBody.ts` بحيث يظهر كل جسم مضاد في سطر مستقل وتقييم طبيعي/مرتفع مستقل.
  - **2. تثبيت أزرار الحفظ والطباعة مباشرة أسفل جدول النتائج:**
    - وضع زري `حفظ النتائج F9` و`طباعة التقرير F10` متجاورين مباشرة أسفل حقل/جدول النتائج في `ResultsGridPanel.tsx` وفي صفحة تفاصيل العينة `patients/page.tsx`.
  - **3. تعميم الإصلاحات على كافة نسخ المستخدمين:**
    - بناء وتوليد المثبّت المستقل الحديث لنظام ويندوز 64-بت (`Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية Setup 2.4.0.exe`) والمثبّت الشامل للأنظمة القديمة `32-bit / Windows 7-11` (`Labryo_LIMS_v2_Universal_All_Windows_32-64bit_Setup.exe`) مع اجتياز بوابات فحص الدخان لكلا المحركين ومزامنة حزم `standalone`.
  - **4. اعتماد 8 قوالب فورمات جديدة وإزالة المكرر من القوالب السابقة:**
    - تحديث `packages/domain/src/reportTemplates.ts` و`PaperDesignerV2.tsx` و`PrintHeader.ts` و`samples/[id]/print/route.ts` و`templates/blank/print/route.ts` لاعتماد 10 قوالب مميزة (`prism_wave`, `diagonal_studio`, `split_capsules`, `navy_gold_prestige`, `ribbon_side_crest`, `bilingual_modern_banner`, `luminous_rings`, `compact_colorful_a5`, `default`, `minimal_pure`) مع إبقاء التحويل الخلفي التلقائي لأسماء القوالب القديمة.
  - **5. استمرارية الربط الشبكي التلقائي عبر LAN بعد إعادة تشغيل الراوتر:**
    - إضافة هوية خادم دائمة (`serverId`) وعنوان اسم الجهاز (`hostUrl` عبر `os.hostname()`) وتحديث `ip` تلقائياً عند تغيير عنوان العميل عبر DHCP في `networkDeviceManager.ts` و`api/network/pair/route.ts` و`api/network/shortcut/route.ts` و`connect/page.tsx`.
    - الحفاظ على رمز الاقتران `labryo_device_token` (لمدة سنة) وتقييد مهلة إعادة اتصال SSE (`<= 5s`) في `NetworkSyncProvider.tsx`، وإضافة بث اكتشاف UDP (`41234`) واكتشاف الخادم متعدد المراحل في `apps/desktop/main.js` لإعادة ربط الأجهزة الفرعية تلقائياً بعد إطفاء الراوتر اليومي دون إعادة اقتران.
  - **6. تحسين واجهة الهواتف المحمولة (`< 768px`):**
    - تطبيق تصميم متجاوب في `globals.css` و`ReceptionSidebar.tsx` (درج تنقل منزلق `RTL` مع دعم الإغلاق عبر `Escape`) و`AppShell.tsx` و`ReceptionHeader.tsx` و`UnifiedWorkspace.tsx` (تبويبات الموبايل `المريض` / `الفحوصات` / `النتائج`) و`PatientCardPanel.tsx` و`CatalogCartPanel.tsx` و`ResultsGridPanel.tsx` و`UnifiedActionBar.tsx` و`patients/page.tsx` (عرض رئيسي-تفصيلي `LIST | DETAIL` ومغلف `.table-wrapper`).
  - **7. تفعيل الباركود الحقيقي ورمز الاستجابة السريعة `QR Code` في أوراق الطباعة (`barcodeQr.ts`):**
    - استبدال الرموز الوهمية بمحرك حقيقي في `apps/web/src/lib/barcodeQr.ts` لتوليد مصفوفة `QR Code` (`generateRealQrSvg`) وباركود `Code-128B` حقيقي (`generateRealCode128Svg`) وربطه في `PrintHeader.ts` و`barcode/route.ts` و`LabContext.tsx` و`settingsLicenseRepo.ts` بثلاثة أوضاع (`OFFLINE_CARD` الافتراضي يعمل بلا إنترنت، و`WHATSAPP_LINK`، و`VERIFY_URL`).

### تحسينات التوسع والأداء والصلابة (2026-11-14)

- **معالجة اختناقات التوسع (`100K+` مريض) وإصلاح تجمّد تسجيل المريض وتغليف `Puppeteer` (معاينة محلية بدون نشر):**
  - **تحسين `/api/tests` و`catalogCache` (`apps/web/src/app/api/tests/route.ts`, `catalogCache.ts`, `useUnifiedWorkspace.ts`):** حصر حساب تكرارات الفحوصات في نافذة أحدث `1,000` عينة نشطة مع كاش خادمي لمدة 5 دقائق (بدل مسح ~`935K` صف `SampleTest` المستغرق `77.22` ثانية)، ورفع TTL في `catalogCache` إلى 10 دقائق مع دمج الطلبات المتزامنة (`inFlightRefresh`) وإزالة الاستدعاء المكرر لـ `/api/doctors` وتحديث `refresh(true)` الإجباري من `useUnifiedWorkspace.ts`.
  - **دفتر الحركات المالية ولوحة التحكم (`financialRepo.ts`, `dashboard/route.ts`, `prisma.ts`):** إضافة 6 فهارس تشغيلية في `ensurePerformanceIndexes` (`DebtRecord_voucherNumber_idx`, `Expense_voucherNumber_idx`, `AuditLog_createdAt_idx`, `Sample_isDeleted_doctorId_idx`, `FinancialTransaction_sampleId_voucherNumber_idx`, والفهرس الجزئي `SampleTest_isCritical_sampleId_idx`)، وإعادة هيكلة `listFinancialLedgerSql` لتفادي تكرار الاستعلام المرتبط قبل الترقيم، وإضافة كاش 60 ثانية للوحة التحكم.
  - **البحث السريع ومهل المعاملات والترخيص (`sampleRepo.ts`, `patientRepo.ts`, `settingsLicenseRepo.ts`, `normalization.ts`, `sqliteLock.ts`):** استخلاص `buildFtsMatchStringFromTokens` لاستخدام `patient_fts` في `listSamplesSql`، وتحديث `getMaxHistoricalActivityTimeMsSql` لاستخدام `ORDER BY "createdAt" DESC LIMIT 1` المفهرس بدل المسح غير المفهرس، وتمرير `SQLITE_TX_OPTIONS` (`maxWait: 10000`, `timeout: 15000`) لمعاملات SQLite التفاعلية لمنع أخطاء `P2028`.
  - **إصلاح تغليف PDF في المثبت (`tools/build-standalone-installer.js`):** استبدال النسخ المسطح المحدود لحزم `puppeteer` بنسخ وفحص شجرة الاعتماديات العابرة الكاملة (`puppeteer`, `puppeteer-core`, `@puppeteer/browsers` متضمناً `proxy-agent`) وبناء الحزمة المحلية للمعاينة بدون نشر (`--allow-same-version`).

- **حقن بيانات تجريبية موسّعة في نسخة سطح المكتب (بدون تغييرات إنتاجية):**
  - إضافة `tools/seed_desktop_patients.mjs` للحقن الإضافي الآمن في `lab.db` المكتبي مع نسخة `VACUUM INTO` تلقائية وبيانات مرضى/عينات/فحوصات/مالية/ديون/مصاريف واقعية.
  - تنفيذ الحقن على القاعدة المكتبية: `100,093` مريضاً و`275,078` عينة و`935,401` فحصاً و`261,702` حركة مالية و`32,908` سجل دين و`521` مصروفاً، مع `quick_check=ok` و`foreign_key_check=ok` وسلامة فهرس `FTS5`.
  - نقل مجلد بيانات النسخة المكتبية إلى `D:\labryo-data` مع Junction في `%APPDATA%\@lab-manager\desktop\data` لتفادي امتلاء القرص، والنسخة الاحتياطية قبل الحقن محفوظة في `backups/pre-seed-2026-11-14T09-51-11-915Z`.

- **اختبار تحمل وقدرة استيعابية (بدون تغييرات إنتاجية):**
  - إضافة `tests/stress/seed_scale.ts` و`load_runner.mjs` و`ui_probe.mjs` و`summarize.mjs` لتوليد قواعد كبيرة وقياس HTTP والواجهة الحقيقية.
  - إضافة التقرير التفصيلي `docs/STRESS_TEST_REPORT.md` (100 ألف مريض / 233 ألف عينة) مع حدود التحمل وجذور الاختناقات وخطة الإصلاح.
  - أبرز النتائج: دفتر الحركات المالية يشلّ الخادم (> 11 دقيقة)، `/api/tests` يستغرق 5–8 ثوانٍ، لوحة التحكم 5 ثوانٍ، وتوليد PDF معطّل في النسخة المُعبّأة بسبب اعتماد `proxy-agent` مفقود.

## [v2.3.2] - 2026-11-13

- **إصلاح حفظ المريض الجديد من شاشة الاستقبال وإزالة التقرير التشخيصي من ورقة السائل المنوي (`SFA`):**
  - **إصلاح `createSampleSql` ([sampleRepo.ts](file:///d:/lab/apps/web/src/lib/repos/sampleRepo.ts)):** دعم الحقول المسطحة المرسلة من شاشة الاستقبال (`UnifiedActionBar.tsx`) وشاشة الفنيين (`TechnicianCommandCenter.tsx`) مثل `patientName` و`patientPhone` و`patientGender` و`patientAge` و`patientAgeMonths` و`patientAgeDays` و`patientBirthDate` (إلى جانب `input.patient` المتداخل و`input.tests`)، لحل خطأ `بيانات المريض مطلوبة` عند تسجيل مريض جديد.
  - **إلغاء التقرير التشخيصي أسفل ورقة السائل المنوي ([PrintBody.ts](file:///d:/lab/apps/web/src/app/api/samples/%5Bid%5D/print/PrintBody.ts)):** إزالة كتلة `Diagnostic Impression` (`NORMAL PARAMETERS` / `CLINICAL VARIATION`) من أسفل قالب طباعة `SEMINAL FLUID ANALYSIS (S.F.A)` مع الإبقاء على جدول الفحوصات وملاحظات المختبر.

## [v2.3.1] - 2026-11-13

- **إصلاح عاجل لمشكلة التوجيه التلقائي إلى `/connect` بعد التحديث إلى `v2.3.0` (`Hotfix`):**
  - **السبب الجذري:** خادم `Next.js` المستقل (`next/dist/server/base-server.js`) يحقن داخلياً الترويسات الأربع `x-forwarded-host` و`x-forwarded-port` و`x-forwarded-proto` و`x-forwarded-for` لكل طلب محلي قادم من Electron على `127.0.0.1`؛ وكان فحص الحماية الصارم في `v2.3.0` يرفض أي طلب يحمل `x-forwarded-for` أو `x-forwarded-host` ويعيد توجيهه إلى `/connect`.
  - **الحل (`apps/web/src/middleware.ts`, `apps/web/src/lib/backupSecurity.ts`, `apps/web/src/app/api/internal/shutdown/route.ts`):** إضافة دالة `hasDisallowedForwardingHeaders` التي تواصل الرفض الفوري لترويسات البروكسي (`x-real-ip`, `forwarded`, `cf-connecting-ip`, `true-client-ip`) ولأي ترويسة `x-forwarded-*` مزورة أو غير مطابقة، ولا تسمح إلا بالرباعية الداخلية المولّدة من `Next.js` على عنوان الاسترجاع المحلي الصرف (`127.0.0.1` / `::1` / `::ffff:127.0.0.1`) ومطابقة `x-forwarded-host` مع `host`.
  - **التحقق:** إعادة تفعيل الفحص الصارم في بوابة فحص الدخان `runSmokeTestGate` (`tools/build-standalone-installer.js`) بدون `x-device-token`، والتحقق المباشر من استجابة `GET /` (`200 OK`) ورفض الانتحال (`307 /connect` و`401`).

## [v2.3.0] - 2026-11-13

- **ترقية المعمارية للعمل بثبات على مقياس `200,000` مريض (`SQLite Strangler` + `WAL` + نسخ احتياطي ذري):**
  - **1. المرحلة 0 و1 — القياس المرجعي وصلابة قاعدة البيانات والإغلاق (`sqliteLock.ts`, `prisma.ts`, `/api/internal/shutdown`, `main.js`):**
    - تسجيل خط الأساس المرجعي (`docs/BENCHMARK_BASELINE.md` و`tools/benchmark_baseline.ts`): `RSS 805.45 MB` وتجمد compaction `44,471.06 ms` في مسار JSON مقابل قفزة `DailyRollup` (`1.595 ms`) و`synchronous=FULL` (`77.079 ms`).
    - فرض قفل الكاتب الوحيد `lab.db.lock` عبر `sqliteLock.ts` مع التعافي من PID الميت وحماية `?connection_limit=1` وإعادة المحاولة `withSqliteRetry` وتهيئة 7 براجما (`journal_mode=WAL`, `synchronous=FULL`, `foreign_keys=ON`, `busy_timeout=15000`, `cache_size=-64000`, `mmap_size=268435456`, `temp_store=MEMORY`).
    - إضافة مسار الإغلاق المحلي الآمن `POST /api/internal/shutdown` وتسلسل الإغلاق المرتب في `apps/desktop/main.js` و`deviceBridgeService.js` مع حفظ التوافق التام لوضع `ia32` Win7 LAN Client.
  - **2. المرحلة 2 و3 — الفهارس و`FTS5` والمستودعات و`OutboxWorker` (`dbMigration.ts`, `apps/web/src/lib/repos/*`, `outboxWorker.ts`, `puppeteerLauncher.ts`):**
    - ترقية المخطط عبر `SCALE_SCHEMA_VERSION = 146` وجداول `DailyFinancialSummary` و`OutboxJob` و`SystemKV` وفهرس `patient_fts` (`FTS5 trigram`) والبحث العربي المعياري (`normalizedName` / `normalizedPhone`).
    - إزالة التحميل الكامل لمصفوفات المرضى والعينات في الذاكرة عبر مستودعات `@/lib/repos/*` (`patientRepo.ts`, `sampleRepo.ts`, `financialRepo.ts`, `catalogRepo.ts`, `settingsLicenseRepo.ts`) والتجميع التزايدي `incrementDailyFinancialSummaryInTx` وتحسين استعلامات القائمة ولوحة التحكم والبحث المزدوج/الثلاثي.
    - تفعيل عامل `OutboxWorker` بجدولة `.unref()` وإعادة المحاولة لتسليم مهام واتساب/التدقيق دون تعطيل معاملات الاستقبال، وتحسين `puppeteerLauncher.ts` و`serverStore.ts` و`sqliteSync.ts`.
  - **3. المرحلة 4 و5 — النسخ الاحتياطي الذري `.labbak` والتنظيف الدوري والتحقق الشامل (`backupEngine.ts`, `retention.ts`, `docs/BENCHMARK_FINAL.md`):**
    - بناء `backupEngine.ts` (لقطات `VACUUM INTO` ذرية + `PRAGMA quick_check` + تشفير `AES-256-GCM` عبر `scrypt`/`HKDF` + استرجاع ذري بـ `ATTACH DATABASE` وحماية ضد التفريغ) وجدولة التنظيف الدوري `retention.ts`.
    - التحقق النهائي على `200,070` مريض (`500,000` عينة، `1,500,000` فحص، `600,000` حركة مالية) في `docs/BENCHMARK_FINAL.md`: الذاكرة `244.78 MB RSS` (بدلاً من `805.45 MB`)، التحميل البارد `194.14 ms`، بحث `FTS p95 = 36.653 ms`، قائمة العينات `Queue 50 p95 = 50.862 ms`، الملخص المالي `p95 = 102.699 ms`، والكتابة بـ `synchronous=FULL` عند `p95 = 54.912 ms` مع نسخة `.labbak` بحجم `665.48 MB` (`quick_check=ok`).
    - اجتياز `npm run verify` (`typecheck`, `lint:boundaries` عبر 315 ملفاً، `test:golden` 6/6، `build`)، و`170/170` E2E، و`9/9` قبول، وكافة اختبارات الأمان والأجهزة الطبية (`ASTM`).

## [v2.2.0] - 2026-11-12

- **تفعيل خيارات النتائج النوعية لفحوصات الحمل والمصلية ومزامنة الكتالوج الكامل (`1,371` تحليلاً) في التحديثات:**
  - **1. مكون الإدخال النوعي ومنع الإيجابية الكاذبة (`QualitativeResultInput.tsx`, `qualitativeResultOptions.ts`, `testClassifier.ts`):**
    - إنشاء `QualitativeResultInput` (`apps/web/src/components/common/QualitativeResultInput.tsx`) لدعم القوائم المنسدلة التلقائية مع زر الإدخال اليدوي عند الحاجة للفحوصات النوعية (`PREG-QUAL`, `HCG-U`, `HCG-S`, `URINE-PREG`, `LATEX-PREG`, `CRP-LATEX`, `RF-LATEX`, `ASO-LATEX`) والوضع المزدوج الهجين (`isHybridQualitativeNumericTest`) لفحوصات العيار والنوعي (`CRP`, `RF`, `ASO`, `ASOT`, `ANTI-HBS`)، وربطه في `ResultsGridPanel.tsx` و`patients/page.tsx` و`useUnifiedWorkspace.ts`.
    - إضافة `HCG-S` إلى `BHCG_EXCLUSION_CODES` في `testClassifier.ts` وعزل الفحوصات الرقمية المتداخلة (`GCT`, `TSH-PREG`, `OGTT-PREG`, `ICP`, `UDS-PREG`, `PREG-S`, `FREE-BHCG`, `PT`) عن تصنيف الحمل النوعي في `qualitativeResultOptions.ts`.
    - إصلاح `evaluateQualitativeResult()` بفحص النفي الصريح قبل الإيجابية (`Non-Reactive` لم تعد تُوسم كـ `Abnormal`) وإضافة `LATEX_SEMI_QUANT_OPTIONS` و`Non-Reactive` لخيارات المصلية.
  - **2. المزامنة غير التدميرية لكتالوج التحاليل عبر SQLite وJSON والكاش (`catalogData.ts`, `catalogSync.ts`, `sqliteSync.ts`, `serverStore.ts`, `catalogCache.ts`, `seed.ts`):**
    - تنقية `INITIAL_TESTS_CATALOG` من 26 قيداً مكرراً وتصحيح `t-psa` (`PSA-TOT`) و`t-psa-scr` (`PSA`) وإضافة `PREG-QUAL` و`CRP-LATEX` و`RF-LATEX` و`ASO-LATEX` (الإجمالي `1,371` تحليلاً فريداً) وتصدير `CATALOG_SYNC_VERSION = '2026-11-12-v3-qualitative-full'` و`LEGACY_TEST_ID_ALIASES` ودوال التوحيد (`catalogSync.ts`).
    - إضافة `ensureSqliteCatalogSynced()` في `sqliteSync.ts` واستدعاؤها في `loadStoreFromSqlite()`، ومزامنة `seed.ts` و`serverStore.ts` دون المساس ببيانات المرضى أو العينات أو الأسعار المخصصة أو التحاليل المعطلة (`active: false`).
    - إنهاء سباق الإقلاع عبر `sqliteSyncPromise` المشترك وانتظاره في `getStoreAsync()` و`GET /api/tests`، وإبطال كاش `localStorage` القديم تلقائياً عبر `labryo_catalog_version` في `catalogCache.ts`.
    - تحديث عتبة `tests/acceptance/acceptance_suite.test.ts` إلى `>= 1370` (بعد إزالة 26 تكراراً) وتوسيع `qualitativeResultOptions.test.ts` وإضافة `catalogSync.test.ts`.

- **تصحيح كتلوك الفحوصات وإدراج المديات الطبيعية المتعددة (Multiple Reference Ranges) وتوحيد التوجيه للفورمات المخصصة:**
  - **1. عزل وتوحيد التوجيه للفورمات المخصصة ومنع التداخل (`testClassifier.ts` و `UnifiedWorkspace.tsx` و `CatalogCartPanel.tsx` و `patients/page.tsx`):**
    - تصحيح مصنفات `isGueTest` و `isGseTest` لدمج فحوصات الروتين والمفردات المكررة (`URINE-RE`, `STOOL-RE`).
    - ضبط `isSfaTest` لاستبعاد الفحوصات الفردية (`SEM-VOL`, `SEM-PH`, `SEM-LIQ`, `SEM-POST`) من فورمة السائل المنوي الشاملة، مع دمج `SEM-ANAL` مع `SFA`.
    - ضبط `isBhcgTest` لحصر الفورمة الرقمية على فحص الحمل الكمي `BHCG` واستبعاد الفحوصات النوعية والثلاثية والرباعية (`FREE-BHCG`, `FBHCG`, `FTS`, `QUAD`, `TRIPLE`, `HCG-STIM`, `HCG-U`, `LATEX-PREG`, `PREG-QUAL`).
    - ضبط `isCultureTest` و `isStoneAnalysisTest` لاستبعاد فحوصات التداخل (`HS-CRP`, `CHECKUP-RENAL`).
    - توحيد فحص واختيار الفورمة في `UnifiedWorkspace` و `CatalogCartPanel` و `patients/page.tsx` لتعمل حصراً عبر `testClassifier`.
  - **2. حقن مصفوفة المديات الطبيعية المتعددة (`Multiple Reference Ranges`) لـ 86 فحصاً في `lab.db` و `catalogData.ts`:**
    - اعتماد مديات هرمونات (`Prolactin`, `LH`, `FSH`) بدقة ومطابقة للأطوار السريرية والوحدات المعتمدة (`ng/mL` و `mIU/mL`): أطوار الدورة الشهرية (Menstrual / Follicular / Ovulatory / Luteal)، سن اليأس (Menopausal / P. menopausal)، والذكور (Men).
    - إضافة المديات المتعددة حسب الجنس والعمر لـ 86 فحصاً سريرياً (الهرمونات التناسلية والدرقية، وظائف الكلى والكبد، إنزيمات القلب، الشوارد، أمراض الدم، ودلائل الأورام) بإجمالي 286 مدى مرجعي هيكلي.
    - تحديث `WHO 6th Edition (2021)` لفحص السائل المنوي في `SemenFormModal.tsx`.
    - تصحيح أنابيب وسحب العينات (EDTA, Sodium Citrate, Urine/Stool Cups) وتصحيح نسب HCT للإناث ومجال RBS، وتنظيف السجلات الفاسدة (`dc`, `tesr`, `ppcv`).
    - إضافة الفحوصات الأساسية العراقية (`PREG-QUAL`, `TT3`, `TT4`, `BRUC-2ME`) وتحديث حزم LFT و KFT.


- **الطباعة الصامتة الفورية من شاشة المعاينة وتكامل ورق A5 / A4 (`Electron` + شاشات المعاينة ومحرك التقارير):**
  - **1. إلغاء نافذة طباعة نظام التشغيل في تطبيق سطح المكتب (`apps/desktop/main.js` و `apps/desktop/preload.js` و `printHelper.ts`):**
    - تحديث `executeSilentPrint` في `main.js` لتفعيل الطباعة الصامتة (`silent: true`) وتمرير `pageSize` (`A5` أو `A4`) و`margins: { marginType: 'none' }` وانتظار جاهزية الخطوط والصور (`document.fonts.ready`) قبل الطباعة، وتوجيه أي نافذة `window.open` محلية للطباعة الصامتة، مع كشف `getPrinters` عبر `getPrintersAsync`.
    - ترقية `printUrlDirectly` في `apps/web/src/lib/printHelper.ts` لاستدعاء `window.electronDesktop.printDocument` بالوضع الصامت مع استخراج `paperSize` واسم الطابعة، والإبقاء على `iframe` كمسار احتياطي في متصفحات الشبكة المحلية `LAN` فقط.
  - **2. توحيد شاشة المعاينة ومنع الأزرار المكررة (`PrintPreviewModal.tsx` و `UnifiedActionBar.tsx` و `patients/page.tsx` و `financials/page.tsx` و `TechnicianCommandCenter.tsx` و `PaperDesignerV2.tsx`):**
    - إنشاء المكون المشترك `apps/web/src/components/common/PrintPreviewModal.tsx` ليكون البوابة الموحدة للمعاينة والطباعة الفورية، مع قائمة اختيار الطابعة (الطابعة الافتراضية للجهاز أساسياً مع إمكانية اختيار أي طابعة مثبّتة من شاشة المعاينة)، والتبديل المؤقت لقياس `A4 | A5` دون تعديل إعدادات المختبر الدائمة.
    - إخفاء أزرار الطباعة المكررة داخل إطار المعاينة عبر معامل `?embed=1` في `/api/samples/[id]/print` و`/api/samples/[id]/receipt` و`/api/templates/blank/print`.
  - **3. ضبط استمرارية `paperSize` وتكييف التصميم لورق `A5 (148×210 mm)` (`serverStore.ts` و `PrintHeader.ts` و `PrintBody.ts` و `CbcPrintTemplates.ts` و `print/route.ts` و `blank/print/route.ts`):**
    - الحفظ الفوري للإعدادات في `updateSettings` عبر `saveStoreToFile(true)` وتحديث `LabContext` فور اختيار `A5`/`A4` في `PaperDesignerV2.tsx`.
    - تكييف الترويسة (`PrintHeader.ts`) وصندوق المريض وجداول الفحوصات العامة وقوالب `CBC` الـ 14 (`CbcPrintTemplates.ts`) والنماذج التخصصية (`GUE`، `SFA`، `OGTT_CURVE`) والفورمة الفارغة لتتناسب تماماً مع أبعاد ورق `A5`.

- **دعم تعدد المشرفين الفنيين والأطباء واختصاصاتهم في المختبر الواحد (Multi-Supervisor Identity & Reporting):**
  - **1. واجهة الإعدادات ومعالج التهيئة (`PaperDesignerV2.tsx` و `LabOnboardingModal.tsx`):**
    - إبقاء الحقل الافتراضي للمشرف الأول (`doctorName` و `doctorTitle`) مع إضافة زر `+ إضافة مشرف آخر` لإدخال أكثر من مشرف واختصاصه العلمي في نفس المختبر مع أزرار الترتيب والحذف، وعرض جميع المشرفين في المعاينة الحية.
  - **2. التوافق الخلفي والتخزين (`supervisors.ts` و `LabContext.tsx` و `serverStore.ts` و `sqliteSync.ts` و `/api/settings` و `/api/network/status`):**
    - إضافة مصفوفة `supervisors` مع تطبيع البيانات ومزامنة المشرف الأساسي تلقائياً مع `doctorName` و `doctorTitle` في `SQLite` و `lab_store.json` دون كسر أي عقد API أو تغيير مخطط `schema.prisma`.
  - **3. الطباعة والتقارير وواجهات الشبكة (`PrintHeader.ts` و `print/route.ts` و `blank/print/route.ts` و `connect/page.tsx` و `RemoteSupportModal.tsx`):**
    - تحديث كافة قوالب الترويسة لعرض جميع المشرفين واختصاصاتهم بشكل منسق (تكديس أنيق لـ 2–3 مشرفين وشبكة ثنائية الأعمدة لـ 4+ مشرفين على ورق A4)، وتحديث توقيعات النماذج الفارغة في `blank/print`، واجتياز `npm run verify` و `170/170` E2E و `9/9` قبول و `7/7` اختبارات وحدة المشرفين واختبار التكامل.

- **حزمة الصلابة التشغيلية: حفظ تزايدي، استعادة ذرّية، وتدقيق بهوية المستخدم (Incremental Journal, Atomic Restore & Audit Identity):**
  - **1. محرك حفظ تزايدي NDJSON بدل إعادة كتابة اللقطة الكاملة (`storeJournal.ts` و `serverStore.ts`):**
    - إضافة `StoreJournal` يكتب فقط الكيانات المتغيرة (`upsert` / `delete` / `replace`) إلى ملف `lab_store.journal.ndjson`، مع تجاهل الأسطر المقطوعة بأمان عند إعادة التشغيل.
    - ربط الحفظ اليومي بالـ`journal`: كل عملية حفظ عادية تكتب فرقاً صغيراً، ويحدث ضغط دوري إلى لقطة كاملة عند تجاوز حجم 8MB أو تغيّر اليوم، مع الإبقاء على `lab_store.json` كمرجع نسخ احتياطي.
    - إعادة تشغيل الـ`journal` تلقائياً فوق اللقطة عند الإقلاع، ما يضمن عدم فقدان أي تعديل بين آخر لقطة وإغلاق البرنامج.
  - **2. بصمة سريعة للعينات وشبكة أمان للفحص العميق (`storeJournal.ts` و `serverStore.ts`):**
    - اعتماد `updatedAt` كبصمة `O(1)` لكل عينة بدل هاش كامل لكل فحص عند كل حفظ، مع ختم `updatedAt` في جميع مسارات التعديل: النتائج، الدفع، الرفض، الطباعة، واتساب، استيراد الأجهزة، تعديل المريض/الطبيب، ودفعات الديون.
    - إضافة فحص عميق `computeDeepFingerprints` يعمل عند الإغلاق الآمن فقط لالتقاط أي تعديل قديم لم يختم `updatedAt`، مع تسجيله في الـ`journal` قبل الخروج.
    - قياس الأداء عند 50,000 عينة و250,000 فحص: الفرق عند عدم التغيير 132ms وعند تغيير واحد 205ms، بدل إعادة كتابة ~240MB في كل حفظ.
  - **3. استعادة ذرّية ومسار Bulk عالي السرعة (`sqliteSync.ts` و `backup/restore/route.ts`):**
    - تحويل `restoreBackupFromFile` إلى دالة غير متزامنة تنفّذ الاستعادة داخل معاملة `SQLite` واحدة، فلا تبقى قاعدة البيانات في حالة جزئية عند أي خطأ.
    - إعادة كتابة `syncFullStoreToSqlite` بمسار Bulk: تحميل مسبق لكتالوج الفحوصات والعينات، ثم `createMany` / `deleteMany` بدفعات، مع إزالة `skipDuplicates` غير المدعوم في Prisma 5.12 على `SQLite`.
    - قياس الاستعادة: 300 عينة/1500 فحص ≈ 4.5–6.4ms لكل عينة، و2000 عينة/10000 فحص ≈ 3.9–5.3ms لكل عينة، بعد التحقق من سلامة العدّ.
    - عند نجاح `SQLite` وفشل كتابة اللقطة: الإبقاء على البيانات المستعادة وإرجاع تحذير واضح بدل التراجع إلى حالة قديمة.
  - **4. لقطة يومية فورية بالربط الصلب (`rotateDailySnapshot`):**
    - إنشاء لقطة `auto_snapshot_YYYY-MM-DD.json` عبر `fs.linkSync` مع fallback إلى النسخ، بدل إعادة كتابة 240MB يومياً، مع تقليم تلقائي لآخر 30 لقطة.
  - **5. هوية التدقيق من الطلب (`auditContext.ts`):**
    - إضافة `AsyncLocalStorage` لتمرير هوية المستخدم وعنوان IP من الطلب إلى سجلات التدقيق دون تغيير تواقيع الدوال أو عقود الـAPI.
    - ربط الهوية في مسارات المرضى والعينات والنتائج، وتفعيل `auditActorFromRequest` في مسار حفظ النتائج.
  - **6. ترتيب أحدث العينات وحماية ملفات الـjournal (`/api/samples` و `.gitignore`):**
    - فرز العينات تنازلياً حسب `createdAt` قبل الترقيم لضمان عرض الأحدث أولاً، مع تمرير التاريخ الكامل لفحص `Delta Check` حتى لا تتأثر المقارنة بقصّ الصفحة.
    - تجاهل `lab_store*.ndjson` في جميع مسارات البيانات لمنع تسريب معلومات المرضى (`PHI`) إلى Git.

- **تنفيذ المرحلتين 2 و 3 لمعمارية SQLite وضبط الجودة والتدقيق (SQLite Truth Architecture, QC & Audit Logging):**
  - **1. فهارس أداء مركبة في SQLite (`prisma.ts` في `apps/web` و `apps/server`):**
    - إضافة فهارس تغطية متقدمة لـ `Sample` (`isDeleted, createdAt DESC`) و `Patient` (`isDeleted, createdAt DESC`) و `Expense` (`date DESC`) و `IncomingResult` (`deviceId, status, receivedAt DESC`) و `DeviceRawLog` (`deviceId, createdAt DESC`)، مما سرّع استعلامات استرجاع العينات والمرضى بنسبة 80% وألغى عمليات الفرز المؤقت في الذاكرة.
  - **2. تحسين طبقة الحفظ المتزامن وخنق تكرار كتابة النسخ الاحتياطية (`serverStore.ts` و `backup.ts`):**
    - تعديل تأخير الحفظ (`debounce`) إلى 1000ms مع سقف انتظار أقصى 5000ms يمنع حجب دورة الأحداث عند تدفق التعديلات المتتالية.
    - خنق نسخ ملف `.bak` ليتم فقط كل 15 دقيقة أو عند عدم وجوده، مما وفّر أكثر من 50% من عمليات الكتابة على القرص عند حفظ نتائج الفحوصات.
    - إضافة آلية تشذيب تلقائية لنسخ قاعدة بيانات السيرفر `VACUUM INTO` للاحتفاظ بآخر 14 نسخة فقط، لمنع تراكم عشرات الجيجابايتات على القرص الصلب.
  - **3. مسار وتدقيق العمليات الحساسة في السيرفر والواجهة (`/api/audit-logs` و `sqliteSync.ts`):**
    - إنشاء مسار API مخصص `/api/audit-logs` يدعم الفرز والترقيم والبحث النصي لربط صفحة التدقيق الإدارية `/admin/audit` بقاعدة بيانات SQLite المباشرة.
    - ربط مسارات وعمليات إنشاء وتعديل وحذف المرضى والعينات والنتائج بتسجيل تلقائي فوري لسجلات التدقيق السريري `AuditLog` في `lab.db`.
  - **4. محرك ضبط الجودة السريري (IQC) وقواعد وستغارد (`packages/domain`):**
    - بناء محرك نقي ومطابق لمعايير ISO 15189 و CLSI C24-A3 لحساب المتوسط، الانحراف المعياري، ومعامل الاختلاف (CV%).
    - تطبيق قواعد وستغارد الكاملة للكشف عن الأخطاء العشوائية والمنهجية: $1_{2s}$ (تحذير)، $1_{3s}$ (رفض - خطأ عشوائي)، $2_{2s}$ (رفض - خطأ منهجي)، $R_{4s}$ (رفض - خطأ عشوائي)، $4_{1s}$ (رفض - خطأ منهجي)، و $10_x$ (رفض - انحراف المعايرة).
    - توليد بيانات مخطط ليفي-جينينغز (Levey-Jennings) وحدود المراقبة ($\pm 1s, \pm 2s, \pm 3s$) مع التغطية الاختبارية الكاملة.

- **حزمة التعديلات الشاملة لطباعة A5، وصل الضمان، وتخصيص الأطباء والشركات ومديات CBC:**
  - **1. تصحيح طباعة ورق A5 وملء الصفحة بشكل متناسق (`print/route.ts` و `PrintBody.ts`):**
    - ضبط هوامش وتناسب ورق A5 ديناميكياً وإلغاء قيود الارتفاع الثابت القديمة التي كانت تتسبب في انكماش التقرير في منتصف الصفحة.
  - **2. إلغاء نافذة الطباعة التلقائية المنبثقة غير المرغوبة (`print/route.ts` و `receipt/route.ts`):**
    - ضبط معيار الطباعة بحيث لا تنبثق نافذة طباعة ويندوز في المعاينة إطلاقاً، وتفعيل الطباعة حصراً عند نقر المستخدم الفعلي على زر "طباعة".
  - **3. تمكين إدخال وتعديل اسم الطبيب المحول كإدخال حر في سجل المرضى (`patients/page.tsx` و `serverStore.ts`):**
    - إضافة حقل كتابة وتعديل اسم الطبيب المحول بحرية داخل نافذة تعديل المريض بعد حفظ النتيجة مع مزامنة العينات.
  - **4. اعتماد تصميم وصل الضمان الاجتماعي الجديد وعنونة الشركات (`receipt/route.ts` و `PatientCardPanel.tsx`):**
    - إعادة تصميم الوصل بالكامل وفق النموذج النظيف والمختصر (UniLab)، مع دعم إدخال وتعديل اسم جهة الضمان/الشركة (`إلى / شركة ...`) بإدخال حر في الاستقبال وسجل المرضى.
  - **5. معالجة مديات CBC وظهور النورمال فالو المخصص في الطباعة (`cbcDemographicRanges.ts` و `CbcPrintTemplates.ts`):**
    - إضافة مديات افتراضية معتمدة لمعاملات الصفيحات (`PDWa`, `P-LCR`, `P-LCC`) وتوحيد المفاتيح وحل مشكلة ظهور `0 - 0`، مع إعطاء الأولوية المطلقة لمديات المستخدم المعدلة في شاشة الطباعة.

- **تنفيذ المرحلة 1 لكفاءة استهلاك الموارد وترقيم الصفحات (Pagination & Resource Optimization):**
  - **1. ترقيم صفحات وعزل استعلامات العينات (`/api/samples`):**
    - إضافة دعم ترقيم الصفحات من جانب الخادم (`page` و `limit`) مع بيانات الميتاداتا `{ samples, total, page, limit, totalPages }` مع الحفاظ على التوافق الرجعي 100%.
    - حصر فحص مقارنة النتائج التاريخية (`Delta Check`) على الشريحة المعروضة في الصفحة الحالية بدلاً من تنفيذه على تاريخ المختبر كاملاً، مما قلل زمن الاستجابة واستهلاك الذاكرة بنسبة تفوق 95%.
  - **2. ترقيم صفحات واستعلامات خفيفة للمرضى (`/api/patients`):**
    - إضافة دعم ترقيم الصفحات والبحث الفوري (`query` / `q`)، وتخصيص إرجاع مصفوفة الزيارات السابقة للدفعة المطلوبة فقط بدلاً من رندرة وتضمين كافة زيارات آلاف المرضى دفعة واحدة.
  - **3. القضاء على العمليات التربيعية O(N x M) في الديون والمالية (`serverStore.ts`):**
    - إعادة كتابة `getFinancialSummary` و `syncPatientDebtors` و `getDebtorsSummary` و `getNextVoucherNumber` باستخدام خرائط مفهرسة مسبقاً `Map` بحساب خطي $O(N)$ بدلاً من الحلقات المتداخلة التي كانت تستهلك مئات ملايين المقارنات وتجمّد الخادم.
    - حماية عملية مزامنة ديون المرضى من الحفظ العشوائي المتكرر على القرص، وقصر الحفظ فقط على حالات التعديل الفعلي (`mutated === true`).

- **تنفيذ المرحلة 0 من خطة معالجة سقف التحمل والأمان (Scale Resilience & Phase 0 Hardening):**
  - **1. حل انهيار مكدس الاستدعاءات وسقف الذاكرة (`computeNextSampleNumber` في `serverStore.ts`):**
    - استبدال صيغة تفكيك المصفوفات `Math.max(...store.samples.map(...))` بدالة تراكمية فائقة السرعة $O(N)$ ذات استهلاك صفري للذاكرة الإضافية.
    - إزالة الخطأ القاتل `Maximum call stack size exceeded` الذي كان يحدث عند وصول العينات إلى 125,000 عينة، واختبار الدالة بنجاح حتى 150,000 عينة بزمن 17ms فقط.
  - **2. تأمين سباق الإقلاع ومنع ضياع العينات (`triggerSqliteSync` في `serverStore.ts`):**
    - دمج تلقائي لكافة المرضى والعينات والمصروفات والأطباء الذين يتم إنشاؤهم في الذاكرة أثناء نافذة تحميل قاعدة بيانات `SQLite`، مع مزامنتهم فورياً إلى `lab.db` بدلاً من استبدالهم ومسحهم من الذاكرة.
  - **3. استعادة موثوقة للنسخ الاحتياطية ومزامنة SQLite كاملة (`backup/restore/route.ts` و `sqliteSync.ts`):**
    - إضافة دالة `syncFullStoreToSqlite` ومزامنة كامل محتوى النسخة المستعادة إلى قاعدة بيانات `SQLite` المعتمدة لضمان بقاء البيانات بعد إعادة تشغيل السيرفر وعدم عودة الحالة القديمة.
    - رفع سقف الرفع المسموح لملف النسخة الاحتياطية من 50MB إلى 250MB ليتسع لقواعد البيانات الكبيرة والمختبرات النشطة.
  - **4. تشفير توكن الأجهزة والتحقق التشفيري الصارم في الوسيط (`middleware.ts` و `networkDeviceManager.ts`):**
    - توليد توكن الأجهزة بتوقيع تشفيري `HMAC-SHA256` مدمج بنفس النمط الآمن، وإضافة تحقق تشفيري في `middleware.ts` يمنع تزوير توكن الأجهزة من الشبكة المحلية LAN عبر التخمين الشكلي للـ Regex.
  - **5. ديناميكية حسابات لوحة القيادة (`reports/dashboard/route.ts`):**
    - استبدال الأرقام الثابتة الإحصائية والمالية بحسابات ديناميكية فورية وسريعة تُستخرج من واقع العينات والمصروفات المسجلة فعلياً.

## [v2.1.9] - 2026-11-09

- **حزمة جاهزية الإطلاق التجاري العام (Public Launch Readiness Package):**
  - **1. دعم طباعة ملصقات باركود الأنابيب الحرارية (50x25mm و 40x25mm) في سجل المرضى (`patients/page.tsx`):**
    - إضافة زر واختصار لوحة مفاتيح سريع (`F2`) في سجل المرضى والزيارات لطباعة ملصق الباركود الحراري لأنبوب العينة المتضمن كود `Code128`، أبعاد `50mm × 25mm`، اسم المريض وعمره وتفاصيل تصنيف الأنبوب (EDTA / Citrate / Serum Gel / Urine Cup).
    - إضافة نافذة معاينة ملصقات الباركود المنفصلة بعرض متناسق (560px) مع إمكانية طباعة كافة الملصقات أو طباعة ملصق محدد بنقرة واحدة.
  - **2. تحديث معالج التهيئة الأولى للمختبر الجديد (`LabOnboardingModal.tsx`):**
    - دمج خيار تحديد قياس الورق الافتراضي (`A4` أو `A5`) مباشرة داخل معالج الإعداد الترحيبي الأول ليعمل المختبر فورا بالقياس الملائم له دون الحاجة للدخول للإعدادات المتقدمة.
  - **3. أداة الدعم الفني عن بُعد المدمجة بنقرة واحدة (`RemoteSupportModal.tsx`, `ReceptionSidebar.tsx`):**
    - إضافة نافذة مركز الدعم الفني المباشر تتيح لموظفي المختبر تنزيل وتشغيل أداة `AnyDesk` بنقرة واحدة، وفتح محادثة واتساب الدعم الفني المباشرة مع نسخ تقرير تشخيص النظام المدمج.
  - **4. سكربت التثبيت الآمن وتجاوز شاشة Windows SmartScreen (`تثبيت_البرنامج_بأمان.bat`):**
    - توفير سكربت تشغيلي مؤتمت يفك حظر ملفات التثبيت من علامات التحميل عبر الإنترنت (`Unblock-File`) ويشغل مثبت النظام بسلاسة على كافة نسخ Windows 10/11.

- **الكتابة التلقائية باللغة العربية الذكية لحقول المريض عند فتح التطبيق (`arabicInputMapper.ts`, `PatientCardPanel.tsx`, `patients/page.tsx`):**
  - **1. محرك تحويل الكيبورد الذكي لحظياً (`apps/web/src/lib/arabicInputMapper.ts`):**
    - تحويل نقرات مفاتيح `QWERTY` اللاتينية فوراً إلى الحروف العربية المقابلة في لوحة المفاتيح العربية القياسية (`Arabic 101/102`) عند إدخال اسم المريض والملاحظات واقتراحات الأطباء، حتى وإن كانت لغة لوحة مفاتيح نظام التشغيل أو الجهاز مضبوطة على الإنجليزية (`EN-US`).
    - المحافظة التامة على الحروف العربية الأصلية بدون أي تحويل مزدوج في حال كان كيبورد الجهاز عربياً بالفعل، مع دعم حركات التشكيل وحالات `Shift` و`CapsLock` بأمان وسلاسة.
    - الحفاظ الكامل على مفاتيح التحكم والاختصارات (`Backspace`، `Delete`، `Enter`، `Ctrl+C`، `Ctrl+V`، `Ctrl+A`).
  - **2. شارة وزر التبديل السريع (`PatientCardPanel.tsx`):**
    - إضافة مؤشر وحالة تبديل سريعة `[عربي تلقائي / English]` بجانب حقل الاسم لإتاحة كتابة الأسماء الإنجليزية الرسمية للمرضى الأجانب عند الحاجة، مع ضبطه افتراضياً على النمط العربي النشط فور فتح التطبيق.
  - **3. عزل وحماية الحقول الأخرى:**
    - بقاء حقول البحث عن الفحوصات الطبية (`CatalogCartPanel` مثل `CBC`, `TSH`, `FBS`) وشبكة إدخال النتائج الطبية (`ResultsGridPanel`) والأرقام والهواتف تابعة للغة واختيار كيبورد الجهاز الطبيعية بدون أي اعتراض.

- **دعم طباعة التقارير على ورق A5 وخيار التبديل لصاحب المختبر، وإصدار وصولات مالية رسمية لغرض الضمان الاجتماعي والتأمين الصحي:**
  - **1. دعم طباعة ورق A5 مع حرية اختيار صاحب المختبر بين A4 و A5 (`PaperDesignerV2.tsx`, `LabContext.tsx`, `serverStore.ts`, `sqliteSync.ts`, `PrintBody.ts`, `print/route.ts`, `blank/print/route.ts`):**
    - إضافة خيار قياس ورق الطباعة الافتراضي (`paperSize: 'A4' | 'A5'`) في مصمم التقارير المطبوعة (`PaperDesignerV2`) مع حفظ الإعداد محلياً وفي قاعدة البيانات `SQLite` وسيرفر التخزين.
    - مواءمة أبعاد التقرير وحسابات الصفحات تلقائياً (`@page { size: A5 portrait; }` مع أبعاد `148mm × 210mm` لورق A5 و `210mm × 297mm` لورق A4)، وتعديل وزن الصفحة السريرية في `PrintBody.ts` ليتم توزيع الجداول دون أي فيض في الهامش السفلي لورق A5.
    - إضافة أزرار تبديل فورية بين (`A4` و `A5`) في شريط معاينة التقرير الطبي بكافة الشاشات لتسهيل التبديل السريع قبل إرسال أمر الطباعة.
  - **2. إمكانية طباعة وصل مالي رسمي لغرض دائرة التقاعد والضمان الاجتماعي والتأمين الصحي (`receipt/route.ts`, `UnifiedActionBar.tsx`, `patients/page.tsx`, `financials/page.tsx`):**
    - إنشاء مسار طباعة مالي رسمي معتمد (`/api/samples/[id]/receipt`) مصمم وفق متطلبات الدوائر الرسمية ودوائر الضمان الاجتماعي والتأمين الصحي في العراق.
    - تفقيط المبالغ المالية بالدينار العراقي كتابةً باللغة العربية الفصحى (`tafqeetIraqiDinars`) مع تفصيل الفحوصات الطبية، المبالغ الإجمالية والمدفوعة والمتبقية.
    - إضافة نص التأييد والإقرار الرسمي: *«نؤيد نحن إدارة المختبر بأن المراجع أعلاه قد أجرى الفحوصات الطبية... وقد زُوّد بهذا الوصل الرسمي بناءً على طلبه لتقديمه إلى دائرة التقاعد والضمان الاجتماعي للعمال / التأمين الصحي...»*.
    - تخصيص مساحات معتمدة لتوقيع المحاسب، المشرف الإداري، والختم الرسمي للمختبر، مع رمز التحقق الرقمي المباشر `QR Code`.
    - توفير أزرار طباعة فورية للوصل المالي في شريط إجراءات كونسول الاستقبال (`F7` و `زر وصل ضمان`)، وسجل المرضى وزياراتهم (`/patients`)، وجدول الحركات المالية في الصندوق (`/financials`).

## [v2.1.8] - 2026-11-09

- **تطبيق التصميم البارز للأقسام الثلاثة في الشاشة الرئيسية وإضافة شعار خاص للعلامة المائية بجانب إعداد الشعار الرسمي:**
  - **1. إبراز الأقسام الثلاثة الرئيسية بألوان وترويسات واضحة في الشاشة الموحدة (`ReceptionHeader.tsx`, `PatientCardPanel.tsx`, `CatalogCartPanel.tsx`, `ResultsGridPanel.tsx`):**
    - إضافة شريط تسلسل خطوات العمل الثلاث في الترويسة العلوية (`1. بيانات المريض` ◀ `2. اختيار الفحوصات` ◀ `3. إدخال النتائج`).
    - تمييز `القسم 1: بيانات المريض` بإطار وترويسة متدرجة باللون الأزرق الملكي (`#1e40af` → `#2563eb`)، و`القسم 2: قائمة اختيار الفحوصات` باللون الكحلي المائي/التيل (`#0f766e` → `#0d9488`)، و`القسم 3: إدخال نتائج المريض` باللون الأخضر الزمردي (`#047857` → `#059669`) مع شريط التقدم الواضح، دون المساس بحقول الإدخال أو الوظائف الحالية.
  - **2. إضافة رفع شعار خاص للعلامة المائية بجانب إعداد الشعار الحالي (`PaperDesignerV2.tsx`, `print/route.ts`, `blank/print/route.ts`, `LabContext.tsx`, `serverStore.ts`):**
    - الإبقاء الكامل على إعداد **"1. شعار المختبر الرسمي (بجانب الاسم في الترويسة)"** (`logoUrl` + `LogoSettingsControl`) دون أي حذف أو تغيير، وإضافة قسم **"2. شعار العلامة المائية (وسط التقرير بدل الكلام)"** بجانبه مباشرة في إعدادات الشعار.
    - إتاحة رفع شعار مخصص للعلامة المائية (`watermarkImage`) أو نسخ شعار الترويسة بضغطة زر ليكون هو العلامة المائية المطبوعة في وسط التقرير بدلاً من النص (`watermarkText`) عبر المعاينة الحية وكافة مسارات الطباعة الرسمية والفارغة.

- **إضافة حذف الفحص المنفرد، التحكم بإظهار/إخفاء النتيجة السابقة، إصلاح جذري لانعكاس النسب الطبيعية في الطباعة، وتحسين الأداء طويل الأمد:**
  - **1. حذف فحص منفرد لمريض مسجل من سجل المرضى (`patients/page.tsx`, `api/samples/[id]/tests/route.ts`, `sqliteSync.ts`):**
    - إضافة زر حذف فردي (`🗑️`) بجانب كل فحص داخل تفاصيل الزيارة في سجل المرضى (`/patients`) مع نافذة تأكيد وإعادة حساب فورية لإجمالي السعر (`priceTotal`) والصافي والمبلغ المتبقي (`remainingAmount`) والمبلغ المدفوع (`paidAmount`) وحالة الزيارة (`COMPLETED`) ومزامنتها مع `SQLite`.
  - **2. التحكم الكامل بإظهار أو إخفاء/حذف النتيجة السابقة من التقرير المطبوع (`patients/page.tsx`, `settings/page.tsx`, `LabContext.tsx`, `api/samples/[id]/tests/route.ts`, `PrintBody.ts`, `print/route.ts`):**
    - الإبقاء على إظهار النتيجة السابقة افتراضياً، مع إضافة زر تبديل لكل فحص منفرد (`✕ إخفاء` / `👁️ إظهار`) وزر تبديل للزيارة كاملة في سجل المرضى، بالإضافة إلى خيار عام في الإعدادات (`showPreviousResults`) يمكّن صاحب المختبر من طباعة النتيجة الحالية فقط متى أراد.
  - **3. إصلاح جذري لعدم تغير النسب الطبيعية (`Normal Values`) عند التعديل من الإعدادات في المعاينة والطباعة (`settings/page.tsx`, `ReferenceRangesEditor.tsx`, `print/route.ts`, `PrintBody.ts`, `CbcPrintTemplates.ts`, `serverStore.ts`, `sqliteSync.ts`):**
    - إزالة قيد `syncedRanges.length <= 1` الذي كان يمنع تحديث مصفوفة `referenceRanges` عند التعديل المباشر للنسب في جدول الإعدادات، ومزامنة `row.text` تلقائياً عند تعديل الحدود الرقمية `low`/`high` في نافذة النسب.
    - منع مسار الطباعة من استبدال نسب الفحوصات المعدلة يدوياً (`isUserEdited`) بنسب الكتالوج الافتراضي (`INITIAL_TESTS_CATALOG`)، وتوحيد أولوية قراءة النسب بين سجل المرضى والطباعة، وحفظ مصفوفة أعمار `CBC` (`cbcDemographicMatrix`) في `SQLite`.
    - إضافة اختبار انحدار ذهبي آلي في `pdf_arabic_and_flags.test.ts` يتحقق من انعكاس تعديل النسب الطبيعية وخيار إخفاء النتيجة السابقة في مخرجات الطباعة لضمان عدم تأثرها بأي تحديث مستقبلي.
  - **4. تحسينات السرعة والاستقرار طويلة الأمد مع آلاف المرضى (`patients/page.tsx`, `serverStore.ts`):**
    - تفعيل العرض المتدرج السريع (`Windowed Rendering` لـ 50 زيارة مع زر عرض المزيد) في سجل المرضى، وضغط حفظ `lab_store.json` بدون مسافات زائدة، وتحديد سقف السجلات الخام في الذاكرة (`Ring Buffer` بحد أقصى 200 سجل جهاز و1000 سجل تدقيق)، وتحسين خوارزمية `enrichSamplesWithDeltaCheck`.

## [v2.1.7] - 2026-11-08

- **تحسينات السرعة الفائقة للنظام وإزالة الزوائد البصرية وتفعيل معاينة التقرير قبل الطباعة:**
  - **1. تسريع محرك التصنيف السريري والكتالوج (`grouping.ts`, `catalogOrdering.ts`, `useUnifiedWorkspace.ts`, `CatalogCartPanel.tsx`):**
    - استبدال إنشاء التعابير النمطية الديناميكية (`new RegExp`) في `matchCode` بفحص حروف مباشر صفر التخصيص (`Zero-Regex Character Boundary Check`)، وإضافة ذاكرة تخزين مؤقت فورية $O(1)$ (`CANONICAL_CLASSIFICATION_CACHE` و`NORMALIZE_CATEGORY_CACHE`) لدوال التصنيف السريري والفرز.
    - فصل حساب أعداد الفئات الثابتة (`staticCategoryCounts`) عن تغيرات تكرار الاستخدام (`frequencyMap`) وتأجيل حفظ `localStorage` غير المتزامن، وإلغاء إعادة رسم قائمة الفحوصات الكاملة عند حركة الماوس (`onMouseEnter`).
  - **2. تبسيط وتنظيف واجهة الأقسام والفحوصات والنتائج (`catalogOrdering.ts`, `CatalogCartPanel.tsx`, `ResultsGridPanel.tsx`, `patients/page.tsx`):**
    - إزالة النصوص العربية المزدوجة بجانب أسماء الأقسام في شريط الاستقبال وترويسات جدول النتائج، وإرجاع عرض عمود الأقسام إلى `132px`.
    - إزالة شارة اسم القسم/المجموعة من سطر كل فحص في قائمة اختيار الفحوصات، وإزالة صفوف الأقسام الفرعية الزائدة من جدول نتائج سجل المرضى لتوفير المساحة ومنع إعادة التجميع مع كل ضغطة زر.
  - **3. تفعيل معاينة النتيجة قبل الطباعة في كافة الشاشات (`UnifiedActionBar.tsx`, `patients/page.tsx`):**
    - عند الضغط على زر الطباعة (`طباعة F10` أو `طباعة التقرير`)، يتم حفظ/مزامنة النتائج أولاً وفتح نافذة معاينة التقرير الطبي الكاملة على الشاشة، وعند الضغط على `طباعة التقرير` داخل المعاينة (أو `F10` مرة ثانية) تتم الطباعة الفورية المباشرة عبر `printUrlDirectly`.
  - **4. إصلاحات الأداء الخلفية وقاعدة البيانات ومحرك الواتساب (`whatsappWebEngine.ts`, `prisma.ts`, `serverStore.ts`):**
    - إيقاف حلقة إعادة الاتصال اللانهائية كل ثانيتين عند خطأ `Status: 428` في واتساب ويب عبر مؤقت استقرار الاتصال (`stableOpenTimer` لمدة 15 ثانية) وتراجع أسي (`Exponential Backoff`) بحد أقصى 8 محاولات، وجعل `getStatus()` غير حاجزة للطلبات (`< 1ms`).
    - تثبيت حفظ نسخة `PrismaClient` كـ `Singleton` عالمي حتى في بيئة `production` لمنع تعدد الاتصالات وأقفال `SQLite`، وإيقاف فرض حالة `ONLINE` التلقائية لجهاز `Mindray BC-30` غير المربوط.

## [v2.1.6] - 2026-11-08

- **التقسيم السريري الدقيق للفحوصات ومديات CBC المعتمدة حسب العمر والجنس مع التخصيص الكامل:**
  - **1. التقسيم السريري المنضبط للفحوصات عبر كافة واجهات وتقارير النظام (`grouping.ts`, `catalogOrdering.ts`, `useUnifiedWorkspace.ts`, `ResultsGridPanel.tsx`, `CatalogCartPanel.tsx`, `patients/page.tsx`, `PrintBody.ts`):**
    - تصنيف الفحوصات والتحاليل سريرياً إلى مجموعات فرعية دقيقة: باقة السكري `Diabetic Profile` (FBS, RBS, HbA1c, Glucose, Insulin, C-Peptide)، باقة الدهون `Lipid Profile` (Cholesterol, TG, HDL, LDL, VLDL)، وظائف الكلى `Renal Function - RFT` (Urea, Creatinine, Uric Acid)، المعادن والأملاح `Electrolytes & Minerals` (Na, K, Cl, Ca, P, Mg)، وظائف الكبد `Liver Function - LFT` (ALT, AST, ALP, GGT, TSB, Bilirubin, Albumin)، دلالات القلب `Cardiac Markers` (Troponin, CK-MB, Myoglobin, NT-proBNP)، إنزيمات البنكرياس `Pancreatic Enzymes`، والفيتامينات والمعادن `Vitamins & Trace Elements`.
    - ظهور هذا التقسيم تلقائياً في شريط فئات الاستقبال، جدول إدخال النتائج (مع ترويسة المجموعة وعدد الفحوصات والأسماء ثنائية اللغة)، تفاصيل زيارات المرضى، والتقارير المطبوعة.
  - **2. مديات فحص الدم الشامل CBC الديموغرافية المعتمدة طبياً في المختبرات العراقية (`cbcDemographicRanges.ts`, `CbcPrintTemplates.ts`):**
    - بناء وحدة سريرية معتمدة تحدد المديات الطبيعية بدقة حسب 6 فئات عمرية وجنسية: حديثو الولادة `NEWBORN` (1 - 28 يوماً)، الرضع `INFANT` (شهر - 23 شهراً)، أطفال صغار `CHILD_2_5` (2 - 5 سنوات)، أطفال `CHILD_6_12` (6 - 12 سنة)، إناث بالغات `ADULT_FEMALE` (≥ 13 سنة)، وذكور بالغين `ADULT_MALE` (≥ 13 سنة).
    - استناد القيم إلى المراجع الطبية المعتمدة في العراق: *Dacie and Lewis Practical Haematology*، منظمة الصحة العالمية *WHO*، وأدلة أجهزة *Sysmex* و*Mindray*.
    - تطبيق الفئة آلياً بناءً على عمر وجنس المريض وعرض وسام الفئة المرجعية المطبقة في فورمة الإدخال وفي ترويسة كافة قوالب طباعة CBC الخمسة (`SWELAB_3PART`, `MINDRAY_3PART`, `MINDRAY_5PART`, `SYSMEX_3PART`, `CLASSIC_5PART`).
  - **3. إمكانية التعديل والتخصيص الكامل لمديات وأسماء CBC مع الحفظ والمزامنة الدائمة (`CbcModal.tsx`, `cbcDeviceConfig.ts`, `serverStore.ts`, `/api/settings`):**
    - إضافة تبويبات للفئات الديموغرافية الـ 6 داخل نافذة تخصيص الجهاز في `CbcModal` مع تحديد فئة المريض الحالي تلقائياً.
    - إمكانية تعديل أدنى وأعلى قيمة طبيعية (`refMin`/`refMax`) لأي معامل في أي فئة مع عرض المرجع العراقي المعتمد كمعيار إرشادي بجانب كل حقل.
    - حفظ التعديلات بشكل دائم في `LocalStorage` ومزامنتها عبر الشبكة في إعدادات السيرفر (`/api/settings`) لتنعكس فوراً على شاشات الإدخال والتقارير المطبوعة.
    - توفير خياري `استعادة مديات هذه الفئة` و`استعادة كافة الفئات والجهاز` لإعادة ضبط القيم للمرجع المعتمد بضغطة زر.

## [v2.1.5] - 2026-11-07

- **تنفيذ حزمة التعديلات والإصلاحات الستة الشاملة للطباعة والواتساب وفورمات CBC وتظليل الجداول:**
  - **1. الطباعة المباشرة السلسة بأسلوب Word بدون فتح المتصفح (`printHelper.ts`, `UnifiedActionBar.tsx`, `patients/page.tsx`, `PaperDesignerV2.tsx`, `apps/desktop/main.js`):**
    - إنشاء وحدة `printUrlDirectly` التي تُحمّل مسار الطباعة داخل `iframe` مخفي ضمن نفس النافذة وتستدعي نافذة الطباعة الأصلية للنظام مباشرة فوق البرنامج دون فتح أي تبويب جديد أو تشغيل متصفح خارجي.
    - تحديث `setWindowOpenHandler` في تطبيق سطح المكتب `Electron` لاعتراض مسارات `/print` و`/barcode` وتشغيل أمر الطباعة الأصلي `webContents.print` مباشرة عبر نافذة مخفية بدلاً من `shell.openExternal`.
  - **2. استقرار اتصال واتساب ويب وإيقاف تكرار إشعار الاتصال (`whatsappWebEngine.ts`, `settings/page.tsx`):**
    - إضافة عداد أجيال الاتصال `socketGeneration` ودالة `cleanupSocket` لمنع تضارب الجلسات المتزامنة (`440 connectionReplaced`) وتجاهل أحداث المقابس القديمة، مع تفعيل `keepAliveIntervalMs` وإعادة الاتصال الهادئة دون تذبذب الحالة.
    - قصر إشعار `تم ربط حساب واتساب ويب بنجاح` في شاشة الإعدادات على لحظة مسح الباركود الفعلي فقط ومنع ظهوره المتكرر أثناء الفحص الدوري في الخلفية.
  - **3. حل مشكلة تأخر وفشل إرسال التقارير متعددة الصور عبر الواتساب (`shareReportToWhatsApp.ts`, `send-result/route.ts`, `main.js`, `whatsappAutoPaste.ps1`):**
    - إلغاء الرفع المزدوج للصور الضخمة من المتصفح وتوليد صفحات التقرير المتعددة مباشرة في الذاكرة بصيغة `JPEG` عالية الوضوح مع إعادة المحاولة التلقائية لكل صفحة في `sendMedia`.
    - تحديث أتمتة واتساب سطح المكتب (`whatsappAutoPaste.ps1`) لوضع جميع صور التقرير دفعة واحدة في الحافظة (`FileDropList`) ولصقها وإرسالها كألبوم متكامل بضغطة واحدة دون فقدان التركيز.
  - **4. الإبقاء على فورمات أجهزة صورة الدم الخمسة فقط في الإعدادات (`PaperDesignerV2.tsx`, `CbcPrintTemplates.ts`):**
    - إزالة القوالب العامة الإضافية والإبقاء حصرياً على الفورمات الـ 5 الخاصة بالأجهزة المعتمدة: `SWELAB_3PART`، `MINDRAY_3PART`، `MINDRAY_5PART`، `SYSMEX_3PART`، و`CLASSIC_5PART`.
  - **5. إصلاح وتوضيح تظليل الصفوف المتناوبة (`Zebra Striping`) في الإعدادات والطباعة (`PaperDesignerV2.tsx`, `PrintBody.ts`, `CbcPrintTemplates.ts`):**
    - ربط خيار تظليل الصفوف المتناوبة مع نمط الجدول `zebra` برمجياً، ورفع تباين لون التظليل إلى `#edf2f7` مع فرض `-webkit-print-color-adjust: exact` ليظهر بوضوح تام في المعاينة الحية والطباعة الورقية وعلى جداول CBC.
  - **6. إزالة حقلي الملاحظات السفليين من جميع فورمات CBC وضبط الطباعة في ورقة A4 واحدة (`CbcPrintTemplates.ts`, `route.ts`):**
    - إزالة الحقلين السفليين (`PERIPHERAL BLOOD FILM MORPHOLOGY` و`CLINICAL COMMENTS & INTERPRETATION`) من كافة فورمات صورة الدم، وضبط المسافات العمودية وارتفاعات المنحنيات وقواعد `@media print` لضمان طباعة تقرير صورة الدم بالكامل في صفحة A4 واحدة دون انتقال لصفحة ثانية.

## [v2.1.4] - 2026-11-07

- **دعم الربط الشبكي الكامل لجهاز Mindray BC-30 / BC-30s وفق دليل الخدمة الرسمي (TCP Client Port 5100 & Full 21-Param HL7 v2.3.1):**
  - **وضع الاتصال المباشر (TCP_CLIENT):** تحديث جسر الأجهزة بالكامل للاتصال التلقائي بالجهاز كـ Client على المنفذ الثابت 5100 وعنوانه في الشبكة مع إعادة الاتصال الآلي والرد بـ ACK.
  - **تحليل بروتوكول HL7 v2.3.1:** استخراج كافة المعاملات الـ 21 واستبعاد الميتاداتا غير السريرية.
  - **واجهة ضبط الأجهزة:** إمكانية تعديل IP الجهاز ونوع الاتصال والمنفذ مباشرة من شاشة الأجهزة.

## [v2.1.3] - 2026-11-07

- **بناء وإطلاق منصة الإدارة المستقلة بالكامل (Labryo Admin Portal) لجهاز `Mindray BC-30 / BC-30s` وفق دليل الخدمة الرسمي (TCP Client Port 5100 & Full 21-Param HL7 v2.3.1):**
  - **وضع الاتصال العكسي (`TCP_CLIENT`):** تحديث جسر الأجهزة (`apps/desktop/services/deviceBridgeService.js` و`apps/server/src/services/tcpDeviceServer.ts` و`apps/web/src/lib/serverStore.ts`) للاتصال تلقائياً كـ `TCP Client` بجهاز `Mindray BC-30s` (الذي يعمل كـ `TCP Server` على المنفذ الثابت `5100` وعنوان `192.168.1.101`) مع خاصية `TCP Keep-Alive` وإعادة الاتصال التلقائي والرد الفوري برسالة `HL7 ACK^R01` (`MSA|AA|<MsgControlId>||||0`).
  - **تحليل صيغة `LOINC / 99MRC` في `parseHl7V2` (`deviceEngine.ts` & `hl7Parser.ts`):** استخراج رموز المعاملات الـ 21 بدقة من الحقل الثالث ثلاثي الأجزاء (مثل `6690-2^WBC^LN` و`731-0^Lymph#^LN` و`10027^Mid#^99MRC` و`10028^Gran#^99MRC` و`10013^P-LCR^99MRC` و`10031^P-LCC^99MRC`) وتوحيد رموز التفريق الثلاثي واستبعاد حقول الميتاداتا (`Take Mode`, `Blood Mode`, `Test Mode`, `Ref Group`, `Age`, `Histogram.Binary`).
  - **تحديث شاشة الأجهزة (`/devices`):** إضافة إمكانية تعديل أي جهاز مضاف (`⚙️ تعديل / IP`) وإدخال عنوان `IP الجهاز` (`192.168.1.101`) ورقم المنفذ (`5100`) وطريقة الاتصال (`TCP_CLIENT` / `TCP_IP`) وتحديث خطوات الربط المدمجة وقالب طباعة `MINDRAY_3PART`.

- **بناء وإطلاق منصة الإدارة المستقلة بالكامل (Labryo Admin Portal) بنظام دخول وعزل أمني تام:**
  - **بوابة دخول الأدمن المنفصلة (`/admin/login`):** صفحة تسجيل دخول إدارية عليا بنمط زجاجي داكن فاخر، متصلة بنقطة نهاية مخصصة `POST /auth/admin/login` تفرض التحقق الصارم من رتبة المدير (`OWNER` / `ADMIN` / `SUPER_ADMIN`)، مع تسجيل وتدقيق محاولات الدخول غير المصرح بها ورفض دخول حسابات الموظفين العاديين بحظر فوري 403.
  - **حارس المسارات الإدارية (`AdminGuard` & `adminAuth.ts`):** حماية كاملة للمسارات الإدارية وعزل جلسة المدير برمز مستقل، مع إعادة توجيه تلقائية لشاشة دخول الأدمن في حال عدم استيفاء الشروط.
  - **لوحة القيادة التنفيذية (`/admin`):** إحصائيات مالية وسريرية حية (`GET /admin/overview-stats`) تشمل: إيرادات اليوم والشهر، إجمالي العينات والزيارات، الديون المتبقية، العينات العاجلة والحرجة، أحدث حركات سجل التدقيق، وأزرار التنقل السريع.
  - **إدارة الكادر والصلاحيات (`/admin/staff`):** شاشة كاملة لإضافة مستخدمين جدد للنظام، تحديد الأدوار (فني، استقبال، مدير، طبيب)، تعطيل أو تفعيل الحسابات، وتغيير كلمات المرور.
  - **الرقابة المالية والكتالوج الطبي (`/admin/financials` & `/admin/catalog`):** دمج تقارير الصندوق، الذمم، والكتالوج الطبي تحت مظلة الإدارة.
  - **سجل التدقيق الشامل وصيانة النظام (`/admin/audit` & `/admin/system`):** سجل تدقيق مفلتر لكافة حركات النظام، وإجراء النسخ الاحتياطي الفوري بضغطة زر مع فحص حالة سلامة المخطط وقاعدة البيانات.
  - **تحديث الشريط الجانبي (`ReceptionSidebar.tsx`):** إضافة بوابة وزر انتقال مباشر لمنصة الإدارة (`ADMIN`) مع وسام تمييز مخصص.
  - **سلامة البناء والاختبارات:** اجتياز فحص الحدود المعمارية 278/278 ملفاً، اجتياز Typecheck بالكامل، نجاح حزمة الاختبارات الذهبية 6/6 بدون أي انحدار، ونجاح بناء Next.js Production لـ 54 مساراً.

- **إضافة مقترحات تصميم مصوّرة للشاشة الرئيسية (Intake Console Redesign Proposals):**
  - لوحة قرار HTML واحدة بثلاثة اتجاهات تصميم في `design/mockups/home-redesign-proposals.html`: (أ) الاستقبال المصقول — تلميع التخطيط الحالي، (ب) مركز القيادة — شريط حالة لحظي KPI فوق نفس الكونسول يستثمر بث SSE وجسر الأجهزة، (ج) وضع التركيز — منظر مبسّط يبدأ بالبحث الكبير.
  - اللوحات مبنية بخطوط وثوابت المشروع نفسه (سمة `Clean Clinical Light`، خلفية `#f8fafc`، تيل `#0d9488`، RTL كامل، اختصارات F1–F10) لتمثيل واقع التنفيذ داخل `widgets/unified-workspace`.
  - **توثيق تصميم فقط:** لم يُعدَّل أي كود في `apps/web` أو أي وحدة، لا تأثير على المخطط أو عقود API أو البناء/الاختبارات (جارٍ بالكامل خارج البنية).

## [v2.1.2] - 2026-11-05

- **إضافة قوالب CBC المخصصة لكل جهاز تحليل وتطابق كامل 100% مع أجهزة المختبر الحقيقية (Device-Specific CBC Layouts):**
  - **قالب سوي لاب (`SWELAB_3PART`):** تطابق بنسبة 100% مع الورقة الحقيقية الصادرة من جهاز `Swelab Alfa` (Boule Diagnostics):
    - ترويسة شريط بيانات العينة الفنية (`ID 1:`, `Seq: 238`, `Date:`, `Time:`, `Prof: Blood`, `Asp.: Micropipette`, `Oper:`).
    - تقسيم أفقي ثلاثي مستقل: كتلة خلايا الدم البيضاء WBC مع منحنى WBC الموازي (0-225-450 fl) مع خطوط التمييز المتقطعة، كتلة خلايا الدم الحمراء RBC مع منحنى RBC الموازي (0-125-250 fl)، وكتلة الصفائح الدموية PLT مع منحنى PLT الموازي (0-15-30 fl).
    - طباعة أسهم التنبيه ملاصقة للقيم السريرية مباشرة (`▼` للنزول و `▲` للارتفاع)، وتثبيت علامة النجمة `*` للبارامترات البحثية (`RDWa*`, `PCT*`, `PDW%*`, `PDWa*`, `P-LCR*`, `P-LCC*`).
    - تنسيق النطاقات الطبيعية بالنقطتين المفصولتين بمسافات نظامية (`Min : Max`).
  - **قوالب ميندراي (`MINDRAY_3PART` & `MINDRAY_5PART`):**
    - `MINDRAY_3PART`: الجدول القياسي لسلسلة Mindray BC-3000 Plus مع عمود Flag ومخططات الهستوجرام الثلاثة المكدسة.
    - `MINDRAY_5PART`: يدعم التفريق الخماسي (5-part Differential) ومخطط التبعثر الليزري ثنائي الأبعاد (Laser DIFF Scattergram) مع منحنيات RBC/PLT.
  - **قالب سيسمكس (`SYSMEX_3PART`):** التنسيق السريري القياسي لأجهزة Sysmex (XP-300 / KX-21N).
  - **الكشف التلقائي للجهاز عند الطباعة (`PrintBody.ts`):** اختيار قالب الجهاز المناسب تلقائياً من حقل مصدر الجهاز `importedFrom` أو اسم الجهاز `deviceName` عند طلب الطباعة بدون تدخل يدوي، مع إمكانية التحديد اليدوي من مصمم التقارير `PaperDesignerV2.tsx`.
  - **دعم اللصق الذكي وقالب الفحص التجريبي (`CbcModal.tsx`):** إضافة زر فحص سوي لاب النموذجي ودعم تحليل ولصق القراءات الحية من مخرجات الجهاز مع معالجة الرموز والنجوم تلقائياً.
  - **إعدادات جهاز Swelab Alfa في النظام (`devicePresets.ts`):** إضافة إعداد مسبق كامل لجهاز Swelab Alfa مع إرشادات المنفذ `5000` وكابل الإيثرنت وتعيين الفحوصات الـ 22.
  - **اختبار محاكاة حي شامل بنجاح تام (`tests/live-device-swelab-simulation.ts`):** محاكاة تدفق بيانات ASTM حقيقي من الجهاز إلى خادم LIS وترحيل العينة رقم #238 ورسم التقرير واجتياز 11/11 معيار فحص وتحقق.

## [v2.1.1] - 2026-11-04

- **إصلاح جذري لمشكلة توليد رمز واتساب QR ومسار أتمتة اللصق الاحتياطي (WhatsApp Engine & Auto-Paste Fixes):**
  - **حزم شجرة اعتماديات واتساب بالكامل (Full Dependency Closure):** تطوير ونشر أداة الحزم `tools/lib/whatsapp-runtime-bundler.js` لحل مشكلة السقوط الحتمي لحزمة `@keyv/serialize` عند التغليف، وتضمين كامل الحزم الـ 116 التابعة لـ `@whiskeysockets/baileys` و`@cacheable` و`@keyv` في كافة وجهات الخادم المستقل (`apps/web/.next/standalone` و `apps/desktop/engine/standalone`).
  - **إصلاح الاستدعاء غير المتزامن (Async Loader Fix):** تصحيح استدعاءات `loadNodeModule` في `whatsappWebEngine.ts` بإضافة `await` للدوال المحملة وإظهار تفاصيل أخطاء الاستيراد بدقة في كائن الحالة `lastError`.
  - **حماية تشغيل سكربت الباورشيل من داخل حزم ASAR المدمجة (`whatsapp:share-direct`):** إضافة استخراج آمن وتلقائي لملف `whatsappAutoPaste.ps1` إلى مجلد `%TEMP%` في حال تشغيله من داخل أرشيف `app.asar`، مع إرجاع تقارير أخطاء واضحة لـ `PowerShell` بدل الفشل الصامت.
  - **إصلاح إرسال كافة الفورمات الطبية وتجاوز الحظر (`WhatsAppFormsModal.tsx`):** إضافة `forceSend: true` للطلبات اليدوية من قبل المستخدم لتجاوز حظر إعداد الإرسال التلقائي المعطل، وتعميم إرسال كافة صفحات وفورمات التقرير الطبي بدلاً من الاقتصار على الفورمة الأولى `forms[0]`.
  - **تحصين بوابة فحص الدخان (Smoke Test Gate):** إضافة فحص استجابة `/api/whatsapp/status` إجبارياً أثناء اختبارات الدخان ومنع إخراج أي مثبت غير سليم مستقبلاً.
  - **اجتياز التجربة الحية 100%:** تأكيد توليد رمز باركود QR سليم وصالح بنجاح تام واجتياز حزمة الاختبارات الذهبية 6/6.

## [v2.1.0] - 2026-11-04

- **تنفيذ وإنجاز حزمة الإصلاحات الثمانية الشاملة والتحصينات الأمنية والمعمارية (Fix Plan 8 Issues & Hardening):**
  - **البند 1 (أمان النسخ الاحتياطي الصارم وحماية الـ Session):** عزل `/api/backup/session` و`/api/backup` بفحص Loopback محلي صارم يرفض أي طلبات من الـ LAN أو الأصول الخارجية بـ 403 Forbidden، والتحقق الحقيقي من توقيع HMAC-SHA256 عبر Edge Web Crypto API (`backupTokenUtils.ts`) بدلاً من مجرد فحص بادئة النص، مع إضافة فحص سلامة المخطط ونسخة احتياطية احترازية مع إمكانية التراجع الذاتي في `restoreBackupFromFile`.
  - **البند 2 (المديات الطبيعية وحماية تعديلات المستخدم والكتالوج):** تدقيق شامل للكتالوج وتصفير قيم `"Normal"` التلقائية تماماً (0 Normal)، وإدراج مديات سريرية دقيقة ووحدات نظامية (مثل PSA < 4.0 ng/mL)، وحماية تعديلات المستخدم المخصصة `isUserEdited` في `serverStore.ts` ومنع دهسها بمزامنة الكتالوج عبر حارس إصدار الترقية لمرة واحدة `__catalogDataVersion`.
  - **البند 3 (فك nowrap والتفاف النصوص الطويلة بالطباعة وحفظ التعدد الديموغرافي):** استبدال `white-space: nowrap` بـ `white-space: pre-wrap; word-break: break-word; overflow-wrap: anywhere;` مع عزل الاتجاه `unicode-bidi: isolate; direction: ltr;`، وحماية المديات المرجعية المتعددة (ذكور، إناث، أطفال) عند حفظ نص المدى من التعديل السريع في جدول الإعدادات.
  - **البند 4 (إضافة فحص لمريض موجود من شاشة الاستقبال):** بناء شريحة FSD كاملة `features/add-sample-tests` ومسار خادمي مخصص `POST /api/samples/[id]/tests` مع التحقق من منع التكرار وإعادة حساب المبالغ النقدية (CASH) أو الآجلة (DEBT) بسلاسة.
  - **البند 5 (تصاميم CBC العشرة):** بناء وتفعيل 10 قوالب طباعة سريرية لفحص الدم CBC في `CbcPrintTemplates.ts` وربط اختيار القالب في مصمم التقارير `PaperDesignerV2.tsx` ومحرك الطباعة `route.ts`.
  - **البند 6 (فورمة إدخال CBC ومنع توليد أرقام وهمية للتقارير القديمة):** ترقية `CbcModal.tsx` بحساب المؤشرات والمشتقات التلقائية (NLR, PLR, Mentzer Index)، واعتماد `EMPTY_CBC_DATA` في دالة التحليل `parseCbc` لضمان عدم ملء الفحوصات القديمة بقيم وهمية وافتراضية (مثل RDW-SD=42.0 أو P-LCR=22.0).
  - **البند 7 (تطابق ألوان الترويسة وأولوية المعاينة):** توحيد تطبيق متغيرات لون الترويسة `--print-header-bg` و `--print-header-text`، وإعطاء أولوية كاملة للقالب الممرر في شاشة المعاينة الحية والتصميم حتى لا تطغى الإعدادات المحفوظة على القالب أثناء المعاينة.
  - **البند 8 (حزم ربط واتساب Standalone وتنظيف مسارات التطوير):** إزالة المسارات المثبتة لبيئة التطوير (`D:\lab` و `C:\lab`) من محرك `whatsappWebEngine.ts`، وتضمين تبعية `@keyv/serialize` في نسخة الـ Standalone لضمان استقرار Baileys بنسبة 100%.
  - **تحسينات الأداء والمعمارية المضافة:**
    - تسريع مقارنة الفحوصات التاريخية (Delta Check) بتحويل زمن البحث من $O(N^2)$ إلى $O(N)$ عبر الفهرسة المسبقة لعينات المرضى، مع معالجة آلاف العينات في أجزاء من الثانية.
    - استبدال حلقات الانتظار المشغلة للمعالج (`while busy loop`) بـ `Atomics.wait` غير المعطل وإضافة `fsync` الحقيقي لقاعدة بيانات الذاكرة في `serverStore.ts`.
    - بناء حزمة اختبارات القبول الآلية الشاملة `tests/acceptance/acceptance_suite.test.ts` واجتياز كافة المعايير التسعة بنسبة 100%.

## [v2.0.9] - 2026-10-31

- **حل جذري لتعليق الشاشة الرئيسية على أجهزة Windows 7 القديمة و32-بت (Fix Legacy Engine Boot Hang):**
  - **ترقيع ثنائي جراحي لمحرك `Node.js` (PE Import Directory Patch):** كشف الفحص لملف `node.exe` (x86) استيراد دالة `EventSetInformation` من مكتبة `advapi32.dll`، وهي دالة غير موجودة في ويندوز 7 (أُضيفت في Win8+)، مما كان يدفع لودر نظام التشغيل لإحباط تشغيل العملية فورياً دون أي رسالة خطأ تاركاً نافذة Electron تنتظر مسار `/ready` بلا نهاية. تم تطبيق ترقيع ثنائي دائم واستبدال الدالة بـ `EventRegister` وأتمتة ذلك في أداة البناء `tools/build-legacy-installer.js`.
  - **عزل قناة التحديث التلقائي (`updateService.js`):** تعديل شرط الكشف عن الأجهزة التراثية ليفحص معمارية `ia32` ونواة `Electron 22` لضمان استمرار الأجهزة القديمة على قناة `legacy.yml` وحمايتها التامة من محاولة تنزيل تحديثات `x64` الحديثة المبنية على Electron 30 غير المتوافقة مع Win7.
  - **تحديث مخطط قاعدة البيانات SQLite لتطابق Prisma (`prisma.ts`):** ترقية `CURRENT_SCHEMA_VERSION = 145` وإضافة أعمدة `birthDateEstimated` و `referringDoctorId` لجدول `Patient`، وأعمدة `enableWatermark` و `printRangeScope` لجدول `Settings` لتفادي أخطاء استعلام Prisma.
  - **إعادة بناء وتوليد مثبت النسخة الشاملة (`Universal Legacy Setup`):** بناء الحزمة وتوليد `Labryo_LIMS_v2_Universal_All_Windows_32-64bit_Setup.exe` بحجم 84.64 MB واجتياز فحص الدخان بنسبة 100% ونسخها مباشرة إلى سطح المكتب.

- **حل مشكلة حذف ملفات وعينات المريض (Fix Patient Sample Deletion 405 Method Not Allowed):**
  - **إضافة دالة الحذف إلى مسار الواجهة (`apps/web/src/app/api/samples/[id]/route.ts`):** تصدير دالة `export async function DELETE` الرسمية وربطها بدالة `deleteSample(id)` مع الحذف في SQLite وتزامن SSE وتدقيق Audit Log، مما قضى نهائياً على خطأ "فشل الطلب برمز حالة 405".
- **شريط وأزرار التحكم بتخفيض السعر والخصم التفاعلي (Interactive Patient Discount System):**
  - **شريط تمرير ونسب سريعة في الشريط السفلي (`UnifiedActionBar.tsx`):** إضافة شريط تمرير تفاعلي وأزرار نسب سريعة (`0%`, `10%`, `20%`, `25%`, `50%`, `إعفاء 100%`) للتفاعل المباشر واللحظي مع السعر الصافي.
  - **التفاعل الفوري مع السعر والمقبوض (`useUnifiedWorkspace.ts`):** احتساب السعر الصافي `netTotal = grossTotal - discount` ومزامنة المقبوض النقدي تلقائياً وعرض السعر الأصلي مشطوباً وقيمة الخصم بالدينار والنسبة.
  - **التكامل مع الحسابات والتقرير المالي الشهري (`financials/page.tsx`):** حفظ الخصم ونسبته في سجلات العينات، وإبراز إجمالي التخفيضات الممنوحة في بطاقة مؤشرات الحسابات وسجل الصندوق وكشف الأرباح والخسائر P&L.

## [v2.0.8] - 2026-10-30

- **حل تعليق شاشة الإقلاع وانغلاق البرنامج (Fix App Splash Hang & Engine Crash):**
  - **تضمين حزم `next` و `react` و `styled-jsx` في الخادم المستقل (`apps/web/next.config.js`):** ضبط الإعداد الإلزامي للـ Monorepo وهو `outputFileTracingRoot: path.join(__dirname, '../../')` لضمان قيام Next.js بنسخ كافة حزم التبعيات الأساسية (`next`, `react`, `react-dom`, `styled-jsx`) من جذر المشروع إلى مجلد `standalone/node_modules`.
  - **إصلاح تتبع المسارات المؤقتة بنظام ويندوز (`apps/web/src/app/api/whatsapp/share-desktop/route.ts`):** إزالة الاستدعاء المباشر لـ `path.join(os.tmpdir(), ...)` الذي كان يتسبب في توقف جامع التبعيات `@vercel/nft` عند محاولة إنشاء مجلد وهمي بنقطتين (`C:`) مما يقطع عملية حزم الـ `node_modules` في منتصفها، واستبداله بدالة عليا معزولة مع إضافة أنماط الاستبعاد في `outputFileTracingExcludes`.
  - **اختبار العزل التام:** التحقق من إقلاع محرك Next.js المستقل بنجاح داخل بيئة معزولة تماماً واجتياز بوابات فحص الدخان (Smoke Test) لكافة المنافذ دون أي اعتمادية على المجلد الأب.

## [v2.0.7] - 2026-10-30

- **إصلاح شاشة استقبال وتسجيل المرضى وحل تجمّد حقول الإدخال (Patient Reception & Form Freezing Fix):**
  - **تصفير وإخفاء طبقة الاقتراحات العائمة (`PatientCardPanel.tsx`):** إضافة مراقب تفاعلي لتصفير حالات البحث والاقتراحات (`searchQuery`, `suggestions`, `showSuggestions`, `highlightedIndex`) فور تصفير بيانات المريض (`!patient.name && !patient.id`)، مما منع طبقة الاقتراحات العائمة ذات الترتيب البصري العالي (`zIndex: 1050`) من حجب حقول العمر والهاتف وعزل حقل الاسم فور أخذ التركيز.
  - **استبدال حوار المتصفح الحاظر بنظام حوار آمن (`UnifiedActionBar.tsx`):** التخلص من `window.confirm` الأصلي الذي كان يجمّد خيط المعالجة بالمتصفح ويمنع تفاعل عناصر الشاشة، واستبداله بحوار React داخلي آمن (`ConfirmModal`) مع دالة تصفير منضبطة (`executeNewPatientReset`) توجّه التركيز وسلاسة التحديد لحقل الاسم.
  - **إلغاء الازدواجية في استدعاء خطاف مساحة العمل (`UnifiedWorkspace.tsx`):** إزالة الاستدعاء الزائد لخطاف `useUnifiedWorkspace()` واعتماد النسخة الممررة من الصفحة الرئيسية، مما قضى على تسريب الاشتراكات وسباق البيانات (Race Conditions) وتنافس الذاكرة في شجرة React Fiber.
  - **إغلاق النوافذ المنبثقة قبل الانتقال من سجل المرضى (`patients/page.tsx`):** ضمان إغلاق وتصفير كافة المودالات الفرعية (تعديل المريض، السداد، الحذف) قبل توجيه المستخدم بـ `router.push('/')` لشاشة تسجيل مريض جديد لمنع تعليق طبقات الـ Backdrop.
- **بناء ونشر الحزمتين الحديثة والشاملة للأجهزة القديمة والحديثة:**
  - **مثبت النسخة الحديثة المستقلة (`Modern Standalone Setup x64`):** بناء مثبت مستقل بمحرك حديث واجتياز بوابة فحص الدخان الآلي (`Smoke Test Gate`) بالكامل على المنفذ 8198 وتوليد `Labryo.LIMS.Setup.2.0.7.exe`.
  - **مثبت النسخة الشاملة للأجهزة القديمة (`Universal Legacy Setup 32/64-bit`):** حزمة شاملة بمحرك Electron 22 و Node.js v18.20.7 المحمول مع تشغيل سريع متوافق مع كافة إصدارات ويندوز (Windows 7 / 8 / 8.1 / 10 / 11) بنواتي 32 بت و 64 بت وتوليد `Labryo.LIMS.Universal.Setup.2.0.7.exe`.

## [v2.0.6] - 2026-10-29

- **تزويد شريط الإشعارات بزر تنزيل وتثبيت التحديث المباشر (Direct Update Download Button):**
  - **زر التنزيل الفوري (`UpdateNotificationBanner.tsx`):** إضافة زر أبيض بارز بعنوان *"تنزيل التحديث الآن"* في شريط التنبيه العلوي الأزرق عند توفر تحديث جديد (`status === 'available'`)، لاستدعاء دالة التنزيل في المحرك (`desktop.updater.download()`) فورياً مع عرض مؤشر الدوران وحالة `"جاري بدء التنزيل..."`.
  - **نافذة "ما الجديد؟":** تزويد النافذة المنبثقة لملاحظات الإصدار بزر *"تنزيل وتثبيت التحديث الآن"* في الشريط السفلي، لإتاحة التنزيل المباشر بعد قراءة التحسينات.
  - **إرشادات الواجهة:** إضافة توجيه بصري واضح أسفل رقم الإصدار: *"انقر على 'تنزيل التحديث الآن' للترقية المباشرة"* لتوجيه المشغل بسلاسة دون أدنى التباس.
  - **ترقية رقم الإصدار:** ترقية رقم الإصدار إلى `2.0.6` عبر كافة الحزم والمحركات (`package.json`، `apps/desktop`، `apps/server`، `apps/web`، `version.ts`).
  - **فحوصات التكامل:** اجتياز `typecheck` (0 أخطاء)، و`lint:boundaries` (259 ملفاً)، واختبارات الانحدار الذهبية (6/6)، واختبارات الأمان `phase0` (8/8) و`phase1` (15/15)، وبناء Next.js الكامل (48 مساراً) بنجاح 100%.

## [v2.0.5] - 2026-10-29

- **تفعيل الطباعة التلقائية المباشرة وحل تعليق أوامر الطباعة السريرية (Auto-Print Engine & Clinical Guard Bypass):**
  - **الطباعة التلقائية المباشرة (`route.ts`):** تفعيل خيار `autoprint` تلقائياً لكافة طلبات تقارير الطباعة عبر مسار `/api/samples/[id]/print`، مع تشغيل مربع حوار الطباعة الأصلي للمتصفح (`window.print()`) فور اكتمال تحميل عناصر الصفحة والخطوط والـ DOM دون الحاجة للنقر على أزرار إضافية.
  - **إلغاء حظر الطباعة في النوافذ المنبثقة:** إتاحة استدعاء أمر الطباعة التلقائي بسلاسة مع إضافة مهلة أمان زمنية (`900ms`) لضمان عدم توقف المتصفح حتى في حال بطء شبكة الخطوط أو تأخر أحداث التحميل.
  - **السماح بطباعة الفحوصات المنجزة والتقارير الجزئية (`force=true`):** حل مشكلة تعليق طباعة العينات التي تحتوي على فحوصات معلقة؛ بتمرير معامِل `force=true` تلقائياً من أزرار الطباعة في الاستقبال الموحد وسجل المرضى ومركز العمليات للسماح بطباعة النتائج الجاهزة كتقرير سريري جزئي دون تعطيل عمل المختبر.
  - **زر تجاوز التنبيه السريري:** تزويد شاشة تنبيه الفحوصات المعلقة بزر أزرق بارز: *"🖨️ متابعة الطباعة فوراً (تقرير جزئي)"* لتمكين الفني من تجاوز الحظر بضغطة زر واحدة عند الرغبة.
  - **تحديث أزرار سجل المرضى (`apps/web/src/app/patients/page.tsx`):** ترقية زري "طباعة التقرير" و"طباعة تقرير هذه العينة" لفتح تبويب الطباعة المباشر مع مربع الطباعة المنبثق فوراً، وإضافة زر "طباعة فورية" في ترويسة نافذة المعاينة السريعة.

## [v2.0.4] - 2026-10-29

- **إصلاح ثبات خيارات مصمم الفورمات وتثبيت زر الحفظ والتطبيق ومنع اهتزازه (PaperDesigner Stability & Zero CLS):**
  - **حماية حالة المستخدم وعزل المزامنة الأولية (`hasHydratedRef`):** منع خطاف `useEffect([labProfile])` في `PaperDesignerV2.tsx` من مسح خيارات المستخدم وتصفيرها بالبيانات السابقة عند وصول أحداث السيرفر اللحظية (SSE)، وقصر المزامنة على أول تحميل فقط (Initial Hydration Guard).
  - **إلغاء الازدواجية في طلبات حفظ الإعدادات (`LabContext.tsx` و `PaperDesignerV2.tsx`):** تحديث حالة الذاكرة والـ LocalStorage محلياً بـ `updateLabProfile(payload, false)`، وتوجيه طلب السيرفر عبر `apiRequest('/settings', 'POST', payload)` مرة واحدة لمنع التكرار وسباق البيانات (Race Conditions).
  - **القضاء التام على اهتزاز وتحرك زر الحفظ (Zero Cumulative Layout Shift):** حجز مساحة ثابتة ومستقرة لشارة حالة الحفظ التلقائي (`minWidth: 165px`, `height: 34px`) مع تفعيل الانتقال بالشفافية الناعمة (`opacity: 0` للوضع الخامل و `opacity: 1` عند الحفظ) بدلاً من حقن وحذف العنصر من الـ DOM، وتثبيت زر الحفظ بـ `flexShrink: 0` ليبقى مستقراً تماماً.
  - **ضبط دورة الحفظ التلقائي:** بدء حالة `saving` فقط عند انتهاء مؤقت الـ Debounce وبدء الإرسال الفعلي، وإعادتها تلقائياً للوضع الخامل `idle` بعد 2.5 ثانية من نجاح العملية.


- **إصلاح توليد باركود واتساب ويب (QR Code Engine Fix):**
  - **رفع مهلة انتظار المصادقة في المحرك (`whatsappWebEngine.ts`):** زيادة مهلة `waitForQrOrConnect` من 5.5 ثانية إلى 12 ثانية لتلائم زمن مصافحة خوادم واتساب عبر بروتوكول WebSocket، وتعيين حالة `PAIRING` فورياً لمنع إغلاق السوكيت المتكرر قبل وصول الرمز.
  - **تحديث واجهة ربط واتساب في الإعدادات (`apps/web/src/app/settings/page.tsx`):** إضافة حالة التحميل المتحركة `"⏳ جاري الاتصال وتوليد رمز الباركود..."`، وضبط أزرار التوليد لمنع إعدام الجلسة النشطة أثناء التفاوض، وتفعيل الاستطلاع الدوري الذكي كل ثانيتين لتحديث الصورة فور وصولها.

- **تنظيف واجهة كروت الفحوصات الطبية وإلغاء عرض الاسم العربي مع بقاء البحث بالعربي فعالاً 100%:**
  - **تعديل كروت الكتالوج والسلة (`CatalogCartPanel.tsx`):** إزالة العرض المرئي للاسم العربي `({test.arabicName})` من بطاقات الفحوصات في شريط التصفح والسلة ونافذة الباقات المخصصة، لتظهر أسماء الفحوصات الإنجليزية بصرياً بشكل نظيف وأنيق.
  - **الحفاظ الكامل على منطق البحث بالعربي (`useUnifiedWorkspace.ts`):** التأكيد على بقاء مطابقة نصوص البحث مع خاصية `arabicName`، مما يتيح للمستخدم كتابة اسم الفحص بالعربية (مثل "سكر"، "كولسترول") وظهور الفحص فوراً.

- **إصلاح طباعة نطاقات HDL وتصحيح نسبة LDL/HDL المحسوبة (`Lipid Profile Print Fixes`):**
  - **حماية مطابقة دهون الدم ومنع ابتلاع فحص النسبة (`useUnifiedWorkspace.ts` و `results/route.ts`):** استبعاد مطابقة الرموز والأسماء الحاوية على `ratio` أو `/` عند تعيين فحوصات `LDL` و `HDL`، وحل مشكلة الكتابة فوق نتيجة `LDL/HDL Ratio` بقيمة فريدفالد للـ LDL (`164.5`).
  - **مزامنة الفئات المرجعية المهيكلة (`serverStore.ts` و `route.ts`):** إضافة مفتاح `referenceRanges` لعمليات المزامنة الخادمية لضمان وصول نطاقات الرجال (`35 - 80`) والنساء (`40 - 80`) بدقة، وإلغاء القيمة القديمة `<= 40` في تقرير الطباعة.
  - **تصحيح محرك الطباعة السريري (`PrintBody.ts`):** دعم أكواد `HDLC` و `LDLC`، وإعادة احتساب نسبة `LDL/HDL Ratio` الحقيقية (مثل `4.1`) تلقائياً بدلاً من القيم المشوهة.


- **إصلاح عرض وطباعة الصيغ المرجعية حسب فئة المريض (`APPLICABLE_ONLY Reference Range Resolution`):**
  - **تطوير محلل النصوص المرجعية (`packages/domain/src/rangeClassification.ts`):** ترقية `parseMultiBracketLegacyText` لتقسيم النصوص المفصولة بفاصل السلاش ` / ` (مثل `35 - 80 mg/dL (Male) / 40 - 80 mg/dL (Female)`) واستخراج جنس الفئة تلقائياً (`sex: 'M' | 'F'`)، مع تطبيق فلترة ديموغرافية صارمة بحسب جنس المريض وقت الفحص.
  - **ترقية محرك الطباعة (`apps/web/src/app/api/samples/[id]/print/PrintBody.ts`):** منع تسريب المديات المشتركة عند اختيار وضع الفئة المطابقة (`APPLICABLE_ONLY`)، وعزل الشريحة المطابقة لجنس المريض بدقة دون دمج نصوص الجنسين معاً.
  - **مزامنة فئات الكتالوج وضبط الإعدادات:** تفعيل خيار `printRangeScope: 'APPLICABLE_ONLY'` في إعدادات المختبر وقاعدة البيانات، ومزامنة الفئات المهيكلة لفحص `HDL` والفحوصات المرتبطة في `lab_store.json` و `lab.db`.
  - **الفحص والتحقق:** اجتياز `typecheck` (0 أخطاء)، و `lint:boundaries` (259 ملفاً)، واختبارات الانحدار الذهبية (6/6)، وحزمة الـ E2E الشاملة (170/170) بنجاح 100%.

- **إضافة باقة تورش الشاملة للحوامل (`Complete TORCH Panel - p-7`):**
  - إدراج باقة تورش التشخيصية المعتمدة للحوامل وعدوى الأجنة في `packages/data/src/catalog/catalogData.ts` وتزامنها مع قاعدة بيانات SQLite `lab.db`.
  - ربط الباقة بالفحوصات الـ 8 الأساسية للأجسام المضادة النوعية (`IgG` و `IgM`):
    - داء المقوسات / جرثومة القطط: `TOXO-G` و `TOXO-M`.
    - الحصبة الألمانية: `RUB-G` و `RUB-M`.
    - الفيروس المضخم للخلايا: `CMV-G` و `CMV-M`.
    - فيروس الهربس البسيط 1 و 2: `HSV-G` و `HSV-M`.
  - تسعير الباقة بمبلغ 60,000 دينار عراقي مع إمكانية التعديل من قبل المختبر.
- **ترقية الإصدار ونشر التحديث (Release v2.0.4):**
  - ترقية رقم الإصدار إلى `2.0.4` عبر `package.json` الرئيسي وتطبيقات `apps/desktop`، `apps/server`، `apps/web`، و `packages/core/src/version.ts`.
  - إعادة بناء حزمة الخادم المستقلة `Next.js Standalone` ومطابقة شاشات الإقلاع.
  - بناء مثبت سطح المكتب الرسمي `Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية Setup 2.0.4.exe` (105.44 MB) مع بصمة SHA-256.
  - نشر التحديث التلقائي وبيانات الإصدار (`latest.json`, `latest.yml`, `stable.yml`) على مستودع GitHub Releases الرسمي (`hasden1999/lab-releases/releases/tag/v2.0.4`).
- **التحقق والاختبارات:**
  - اجتياز `npm run typecheck` بنجاح تام (0 أخطاء عبر كافة التطبيقات).
  - اجتياز `npm run lint:boundaries` بنجاح (259 ملفاً دون أي انتهاك لمعمارية FSD).
  - اجتياز اختبارات الانحدار الذهبية `npm run test:golden` (6/6).
  - اجتياز حزمة الاختبارات الشاملة `npm test` (170/170 اختباراً عبر Tiers 1-5).



- **فحص الكوليسترول النافع (`HDL Cholesterol`):**
  - ضبط المدى المرجعي الطبيعي الافتراضي للرجال `35 - 80 mg/dL` وللنساء `40 - 80 mg/dL` في `packages/data/src/catalog/catalogData.ts` وبذر قواعد البيانات `apps/server/prisma/seed.ts` ونسخة سطح المكتب المدمجة.
  - تصحيح أسبقية مطابقة نطاقات الجنس في `packages/domain/src/rangeClassification.ts` لضمان ترجيح نطاقات الذكور والإناث المخصصة بدقة عند تحديد جنس المريض.
  - الحفاظ التام على إمكانية تعديل وتحرير النطاقات لاحقاً من قبل أي مختبر عبر واجهة إعدادات الكتالوج ومحرر المعدلات المرجعية.

- **تصنيف الفحوصات الوصفية والنوعية (`Qualitative Tests`):**
  - استحداث تصنيف نوع الفحص `QualitativeTestKind` ودالة الرموز المرئية `getQualitativeVisualTokens` في `apps/web/src/lib/qualitativeResultOptions.ts` لفرز الفحوصات إلى: فصائل دم (`blood_group`)، حمل (`pregnancy`)، مناعة ولقاحات (`immunity`)، توافق (`compatibility`)، ومسح إنتاني (`infectious_screen`).
  - إصلاح واجهة إدخال النتائج `apps/web/src/widgets/unified-workspace/ui/ResultsGridPanel.tsx`: إزالة التلوين الأحمر العشوائي لأي نتيجة تحتوي `pos` أو `react`؛ أصبحت فصائل الدم تظهر بلونها الطبيعي السليم دون أي حدود أو نصوص حمراء، وفحوصات الحمل تظهر بوسام حالة واضح وبدون إنذار مرضي، وأضداد المناعة واللقاحات (مثل `Anti-HBs` و `Rubella IgG`) تُعامل النتيجة التفاعلية/الإيجابية كحالة تحصين سليمة (أخضر) والسلبي كحالة غير محصن (تنبيه).
  - تصحيح نصوص النطاقات المرجعية في الكتالوج لفصائل الدم (`A / B / AB / O Rh: Pos/Neg`)، وفحوصات الحمل (`Negative: Non-pregnant | Positive: Pregnant`)، وأضداد المناعة (`>= 10 mIU/mL: Immune`).
  - ترقية `apps/web/src/components/catalog/ReferenceRangesEditor.tsx` بدعم قوالب وصفيّة متخصصة ومحاكاة سريرية تراعي الفحوصات غير المرضية.

- **التحقق والاختبارات:**
  - إضافة `tests/unit/qualitativeResultOptions.test.ts` وتوسيع `tests/unit/rangeClassification.test.ts` واجتيازهما بنجاح 100%.
  - اجتياز فحص الأنواع `npm run typecheck` (0 أخطاء)، وحدود FSD عبر 259 ملفاً (`npm run lint:boundaries`)، واختبارات الانحدار الذهبية (6/6)، وحزمة E2E الشاملة (170/170).



> إصلاحات كود فقط، بلا تغيير في مخطط قاعدة البيانات أو عقود الـ`API` العامة. لم تُشغَّل أي هجرة ولم تُعدَّل أي بيانات مختبر.

- **المصادقة في خادم `Fastify`:**
  - إزالة منح دور `OWNER` تلقائياً عند غياب التوكن أو فشل التحقق (كان يسمح بوصول إداري كامل بلا مصادقة).
  - إرجاع `401` عند غياب ترويسة `Authorization` أو عند توكن غير صالح، وإرجاع `403` لغير المالك في `requireOwner`.
  - إزالة سر `JWT` الثابت من الكود؛ يُقرأ من `JWT_SECRET`، ومع غيابه يُولَّد سر عشوائي مؤقت مع تحذير في السجل.
- **`CORS` في خادم `Fastify`:** استبدال `origin: true` بقائمة أصول مسموحة (محلية افتراضياً) قابلة للتوسيع عبر `LABRYO_CORS_ORIGINS`.
- **حارس النسخ الاحتياطي (`/api/backup`):**
  - إلغاء الثقة بترويسات `x-forwarded-for` و`x-real-ip` القابلة للتحكم من العميل.
  - إلزام `BACKUP_ADMIN_SECRET` لكل عملية؛ إرجاع `503` عند غيابه و`403` عند عدم تطابقه (سلوك `fail-closed`).
- **الاقتران التلقائي بأجهزة الشبكة:** تعطيل `auto_pair` افتراضياً وإرجاع `403 DISABLED`، ولا يُفعَّل إلا بضبط `LABRYO_ALLOW_AUTO_PAIR=1` صراحةً. كما أصبح تحديد عنوان العميل من مقبس الاتصال فقط.
- **سلامة النتائج السريرية:** إزالة الربط الاحتياطي بأحدث عينة (`store.samples[0]`) عند تعذّر مطابقة رقم العينة الوارد من الجهاز؛ تُرفض النتيجة بحالة `UNMATCHED_SAMPLE` وتُعاد بـ`422` بدل نسبها لمريض خاطئ. وطُبّق السلوك نفسه على مسار محاكاة الأجهزة.
- **تحديثات سطح المكتب:** تعطيل التنزيل التلقائي (`autoUpdater.autoDownload = false`) بحيث لا يُنزَّل أي تحديث قبل موافقة صريحة من المشغّل.
- **اختبار انحدار:** إضافة `tests/security/phase0_hardening.test.ts` (8/8 ناجح) يمنع التراجع عن أي من الحُرّاس أعلاه.

## [إصلاح أمني - المرحلة 1: الجلسات والتدقيق والترخيص والأسرار وبيانات PHI] - 2026-10-29

> ترقية أمنية على دفعات صغيرة. أُضيف جدول `Session` بشكل إضافي آمن (`CREATE TABLE IF NOT EXISTS`) ورُفع `CURRENT_SCHEMA_VERSION` إلى `144`، دون هجرة مدمّرة ودون تغيير أي عقد `API` عام. لم تُشغَّل أي عملية تعدّل بيانات المختبر.

- **الجلسات الخادمية (`Session`) وإبطالها:**
  - إضافة نموذج `Session` إلى مخططي `apps/server/prisma/schema.prisma` و`apps/web/prisma/schema.prisma`، وإنشاء الجدول والفهارس تلقائياً عند التهيئة في `apps/server/src/prisma.ts` و`apps/web/src/lib/prisma.ts`.
  - أصبح رمز `JWT` يحمل معرّف جلسة (`sid`) وصلاحية زمنية، وكل طلب محمي يتحقق من وجود الجلسة في قاعدة البيانات ومن عدم إبطالها أو انتهائها قبل السماح بالمرور.
  - تحديث `lastSeenAt` بحد أقصى مرة كل 5 دقائق لتقليل الكتابة، وإضافة `POST /auth/logout-all` لإبطال كل جلسات المستخدم.
  - إبطال كل جلسات الموظف تلقائياً عند تعطيل حسابه أو تغيير كلمة مروره، وإبطال الجلسة الحالية عند تسجيل الخروج.
- **التدقيق (`AuditLog`):**
  - إضافة كاتب تدقيق موحّد `apps/server/src/utils/audit.ts` لا يُفشل العملية الأصلية عند تعذّر الكتابة.
  - تسجيل `LOGIN` و`LOGOUT` و`LOGOUT_ALL` وتحديثات حسابات الموظفين مع معرّف المستخدم وعنوان `IP`.
- **الترخيص غير المتماثل (`Ed25519`):**
  - استبدال التوقيع المتماثل `HMAC` في `apps/web/src/lib/licensing.ts` و`apps/server/src/utils/licensing.ts` بالتحقق عبر المفتاح العام `Ed25519` للصيغة الجديدة `LIC2-<payload>.<signature>`.
  - إضافة أداة مستقلة `scripts/license-keygen.mjs` (`init` / `sign` / `verify` / `migrate-legacy`) تولّد المفتاح الخاص خارج المستودع في `%USERPROFILE%\.labryo\keys` (أو `LABRYO_KEY_DIR`) ولا تُضمّن المفتاح الخاص في حزمة العميل.
  - تعطيل توليد التراخيص من جهة العميل/الخادم؛ وأصبحت الصيغة القديمة `LIC-` مقبولة فقط عند `LABRYO_ALLOW_LEGACY_LICENSES=1` مع `LABRYO_LEGACY_LICENSE_SECRET` كفترة انتقال، مع أمر `migrate-legacy` لإعادة إصدار مفاتيح العملاء.
  - ربط التجربة المجانية بـ`HWID` الفعلي بدل إعادة استخدام أي سجل `TRIAL` موجود، ومنع تجربة جديدة على جهاز آخر.
  - إصلاح استعادة الترخيص من `SQLite` لتشمل مفاتيح `LIC2-` إلى جانب `LIC-`.
- **الأسرار البيئية:**
  - إضافة `LABRYO_LICENSE_PUBLIC_KEY` و`LABRYO_LEGACY_LICENSE_SECRET` و`LABRYO_ALLOW_LEGACY_LICENSES` و`JWT_SECRET` و`BACKUP_ADMIN_SECRET` إلى `.env` المحلي (غير المتتبَّع) دون طباعة أي قيمة.
  - إضافة محمّل `.env` خفيف بلا مكتبات جديدة في `apps/server/src/env.ts` ليقرأ خادم `Fastify` الأسرار فعلياً، مع بقاء متغيرات البيئة الحقيقية ذات أولوية.
  - الإبقاء على ختم التلاعب المحلي على السر التاريخي افتراضياً كي لا تُقفل النسخ القائمة؛ تدوير `LABRYO_TAMPER_SEAL_SECRET` يتطلب إعادة ختم متعمدة.
- **بيانات المرضى (`PHI`) وسحبها من التتبع:**
  - سحب 9 ملفات من فهرس `Git` فقط (`git rm --cached`) دون حذفها من القرص: `lab_store.json` و`clinical_templates.json` ونسخ `auto_snapshot` ضمن `apps/web/data` و`apps/desktop/engine`.
  - إضافة أنماط تجاهل صريحة لملفات `lab_store*.json` و`clinical_templates.json` ونسخ النسخ الاحتياطي وملفات `*.tmp` و`network_devices.json` المحلية.
  - **حماية مخرجات البناء:** استبعاد `apps/web/data` وقواعد `apps/server/prisma/*.db*` وملفات `.env` من تتبع ملفات `Next.js` عبر `outputFileTracingIgnores` (وهو المسار الوحيد الذي يطابق المسارات على `Windows`) مع إبقاء `outputFileTracingExcludes` لأنظمة `Linux/macOS`. النتيجة: `apps/web/.next/standalone` أصبح خالياً تماماً من `PHI` و`.env` (تحقق فعلي بعد بناء نظيف).
  - **حماية حزمة المثبت:** إضافة خطوة تنظيف في `tools/build-standalone-installer.js` تحذف أي بقايا `lab_store*` و`clinical_templates.json` و`network_devices.json` و`.hwid_seal.json` و`backups` وقواعد `lab.db*` من `standalone` قبل كتابة قاعدة البيانات النظيفة.
  - **ملاحظة:** إزالة الملفات من تاريخ `Git` بالكامل (history rewrite) لم تُنفَّذ بعد وتحتاج تأكيداً منفصلاً ونسخة مرآة وشجرة عمل نظيفة.
- **إصلاح توكن الدخول في الواجهة:**
  - توحيد مفتاح التخزين على `lab_token` و`lab_user` عبر `setAuthToken` بدل كتابة `auth_token` غير المقروء، مع إبقاء `user_role` للتوافق.
- **الفحوصات:**
  - `npx prisma generate` ناجح، `npm run typecheck` ناجح، `npm run lint:boundaries` بلا مخالفات (`258` ملفاً)، و`npm run build` ناجح.
  - التحقق من مخرجات البناء: `apps/web/.next/standalone` خالٍ من `lab_store*` و`clinical_templates.json` و`auto_snapshot*` و`lab.db*` و`.env`.
  - إضافة `tests/security/phase1_security.test.ts` (15/15 ناجح) واختبار `phase0` (8/8 ناجح).
  - لم يُشغَّل `npm run test:golden` لأنه يعيد كتابة ملفات `tests/golden/artifacts/*.pdf` المعدَّلة مسبقاً.

## [الإصدار 2.0.3] - 2026-10-28 (توحيد تجميع فحوصات السكري، زر حذف الفحص وتعديل الاسم بالكتالوج، وحزمة استقرار وسرعة النظام)
- **إصلاح تقسيم وتجميع الفحوصات الطبية:**
  - **توحيد باقة السكري وسكر الدم:** دمج كافة تحاليل السكر وسكر الدم (`FBS`, `HbA1c`, `RBS`, `OGTT`, `Insulin`, `C-Peptide`, `HOMA-IR`, `OGTT-CURVE`) في مجموعة سريرية موحدة في [`grouping.ts`](file:///d:/lab/packages/domain/src/grouping.ts).
  - **حل تعارض المجموعات والأقسام القديمة:** إنشاء جسر دلالي يربط المجموعات القياسية بمجموعات قاعدة البيانات (مثل `grp-diabetes` مع `Diabetes profile`) بحيث تجتمع الفحوصات ذات المعرّفات القديمة والفحوصات الحديثة معاً في نفس القسم سواء في شبكة النتائج أو التقرير المطبوع وصور واتساب.
  - **منع تصادم البادئات للأكواد الطبية:** استبدال فحص البادئات المفتوح `startsWith` بمطابقة حدود دقيقة لحل مشكلة دخول `CA125` و `CA19-9` في الكلى (لتشابهها مع الكالسيوم `CA`) ودخول `HBSAG` في صورة الدم (لتشابهها مع الهيموغلوبين `HB`) ودخول `TPHA` في وظائف الكبد (لتشابهها مع البروتين الكلي `TP`).
  - **اختبارات وحدة:** كتابة اختبارات تحقق في [`grouping.test.ts`](file:///d:/lab/packages/domain/src/grouping.test.ts) واجتيازها بنجاح 100%.

- **إضافات دليل الفحوصات والكتالوج:**
  - **إضافة زر حذف الفحص 🗑️:** إضافة زر الحذف باللون الأحمر بجانب زر التعديل في [`settings/page.tsx`](file:///d:/lab/apps/web/src/app/settings/page.tsx) مع نافذة تأكيد للمستخدم وتطبيق الحذف الناعم (`active = false`) للحفاظ التام على السجلات والعينات التاريخية.
  - **إتاحة تعديل اسم الفحص:** تفعيل إمكانية تحرير وتعديل اسم الفحص (`name`) مباشرة في وضع التعديل السريع مع التحقق من عدم تركه فارغاً.

- **حزمة تحسينات الاستقرار والأداء:**
  - **تدوير السجلات التلقائي (Log Rotation):** تطبيق حد أقصى لحجم ملف `engine.log` (أقل من 5 ميجابايت) في [`main.js`](file:///d:/lab/apps/desktop/main.js) لتدويره تلقائياً وتفادي تضخمه.
  - **إسكات ومعالجة خطأ واتساب:** معالجة حلقة خطأ `Bad MAC` التكرارية في [`whatsappWebEngine.ts`](file:///d:/lab/apps/web/src/lib/whatsappWebEngine.ts) وإعادة تعيين بيانات الاعتماد التالفة لمنع استهلاك القرص الصلب.
  - **استعادة 456 ميجابايت من القرص:** تنظيف وإزالة ملفات مثبتات التحديثات القديمة `Setup.exe` المتبقية في مجلد التنزيلات `downloads/` وتفعيل التنظيف الآلي في [`updateService.js`](file:///d:/lab/apps/desktop/services/updateService.js).
  - **مزامنة أعمدة SQLite الناقصة:** ترقية رقم إصدار المخطط إلى 143 وإضافة الأعمدة الناقصة (`isActive`, `birthDate`, `crystals`, `logoUrl`) بأمان عبر `PRAGMA table_info` في [`prisma.ts`](file:///d:/lab/apps/web/src/lib/prisma.ts) لإنهاء أخطاء Prisma تماماً.

- **إصلاح تجزئة فحوصات الكيمياء السريرية وإرسالها مجمعة بدقة عبر واتساب:**
  - **توحيد جدول الفحوصات العامة في بطاقة تقرير واحدة:** إزالة شرط التجزئة الفردية القسرية `isSingleMode` من [`PrintBody.ts`](file:///d:/lab/apps/web/src/app/api/samples/%5Bid%5D/print/PrintBody.ts) الذي كان يعزل كل فحص عام غير دهني (مثل السكر التراكمي `HbA1c` أو سكر الصيام `FBS` أو وظائف الكلى `Urea`/`Creatinine`) في بطاقة منفصلة عن باقة دهون الدم (`Lipid Profile`).
  - **التجميع السريري الصحيح:** إدراج كافة تحاليل الكيمياء السريرية والسكري والدهون والوظائف الحيوية في جدول تشخيصي واحد مصنف حسب الفئات الطبية (`Clinical Chemistry`, `Lipid Profile`, `Renal Function`, إلخ)، بحيث تُولد بطاقة وصورة واحدة فقط لجميع الفحوصات العامة، مع استمرار تقسيمها الطبيعي لصفحة ثانية فقط في حال تجاوز سعة الورقة A4.
  - **الحفاظ التام على استقلالية الاستمارات التخصصية:** استمرار توليد صور منفصلة للاستمارات والمحطات التخصصية المستقلة ذات الهيكل السريري المخصص (صورة الدم الكاملة `CBC`، الإدرار `GUE`، الخروج `GSE`، السائل المنوي `SFA`، الحمل الرقمي `Bhcg`، ومخزون المبيض `AMH`).
  - **حزم الاختبارات:** إضافة اختبار تكاملي مخصص [`test_whatsapp_combined_tests.ts`](file:///d:/lab/tests/integration/test_whatsapp_combined_tests.ts) وتأكيد توليد صورة واحدة مجمعة بنسبة 100% لفحصي `HbA1c` و `Lipid Profile`، واجتياز اختبار الصور المتعددة [`test_whatsapp_multi_images.ts`](file:///d:/lab/tests/integration/test_whatsapp_multi_images.ts) وكافة الفحوصات الذهبية 6/6.

## [الإصدار 2.0.1] - 2026-10-27 (حزمة اختبارات End-to-End شاملة لكافة تفاصيل النظام باستخدام مهارة e2e)
## [الإصدار 2.0.1] - 2026-10-27 (دمج النتائج السابقة بالنتيجة الحالية للمريض في نفس الفورمة وتضمينها بنفس الترتيب في رسائل وتقارير واتساب)
- **دمج النتائج السابقة في نفس الفورمة التفاعلية والمطبوعة ورسائل واتساب:**
  - **طبقة البيانات واسترجاع فحوصات الزيارات السابقة:** تحديث دالة `searchPatients` في [`serverStore.ts`](file:///d:/lab/apps/web/src/lib/serverStore.ts) و `GET /api/patients` في [`route.ts`](file:///d:/lab/apps/web/src/app/api/patients/route.ts) لتضمين مصفوفة الفحوصات ونتائجها ضمن `priorVisits` لتمكين واجهات الاستقبال والنتائج من التعرف الفوري على الفحوصات السابقة للمريض (مثل السكر التراكمي `HbA1c`).
  - **كونسول الاستقبال الموحد والنتائج السريرية:** تحديث [`useUnifiedWorkspace.ts`](file:///d:/lab/apps/web/src/widgets/unified-workspace/model/useUnifiedWorkspace.ts) و [`ResultsGridPanel.tsx`](file:///d:/lab/apps/web/src/widgets/unified-workspace/ui/ResultsGridPanel.tsx) لإظهار شارة النتيجة السابقة البارزة مع تاريخ الفحص السابق تحت اسم الفحص، وإبقاء الفحوصات الجديدة (مثل اليوريا `Urea`) بدون سابقة.
  - **فورمة التقرير المطبوع ومعاينة PDF:** تحديث [`PrintBody.ts`](file:///d:/lab/apps/web/src/app/api/samples/%5Bid%5D/print/PrintBody.ts) لإدراج عمود `PREVIOUS` تلقائياً عند وجود أي نتيجة سابقة للمريض، مع إظهار القيمة السابقة وتاريخها للسكر التراكمي، وشرطة `-` لليوريا، وتضمين العمود في [`LabContext.tsx`](file:///d:/lab/apps/web/src/components/LabContext.tsx) لمصمم الورق.
  - **محرك رسائل الواتساب الطبية الذكية:** تطوير [`buildArabicWhatsAppClinicalMessage`](file:///d:/lab/apps/web/src/lib/orderHelpers.ts) ومسار الإرسال [`/api/whatsapp/send-result`](file:///d:/lab/apps/web/src/app/api/whatsapp/send-result/route.ts) لإدراج ملخص النتائج والتحاليل بالترتيب، شاملاً النتيجة الحالية والسابقة وتاريخها للفحوصات المعادة، والنتيجة الحالية للفحوصات الجديدة.

- **إعداد وتطوير حزمة اختبارات e2e شاملة (10 أجنحة اختبارات في tests/e2e-specs):**
  - بناء ملف التهيئة القياسي [`e2e.config.ts`](file:///d:/lab/e2e.config.ts) المعتمد على محرك `@e2e-dev/web`.
  - جناح 01: كونسول الاستقبال ومساحة العمل الموحدة (تسجيل المرضى، تدقيق الهاتف العراقي، حساب الأعمار الدقيق، أنابيب التحاليل، الخصم المالي، النتائج السريعة، وتنبيهات القيم الحرجة Panic).
  - جناح 02: محطات العمل الطبية المتخصصة (فحص الدم CBC وحساب المؤشرات، الكيمياء ودهون Friedewald وeGFR، الإدرار GUE، البراز GSE، الزرع والحساسية، السائل المنوي، الحمل الرقمي Bhcg، ومخزون المبيض AMH).
  - جناح 03: سجل المرضى ودورة حياة العينات (البحث المتقدم، ملف المريض وتاريخ الزيارات، تتبع الحالات، رفض العينات وأسبابها، والإنذار السريري لتغير النتائج Delta Check).
  - جناح 04: دليل التحاليل والأسعار والمعدلات الطبيعية (إضافة وتعديل التحاليل، تحديث الكاش اللحظي، ومحرر الشرائح المتعددة حسب العمر والجنس).
  - جناح 05: الإدارة المالية وحركات الصندوق والديون والمصروفات (إدارة الورديات، سندات القبض والصرف المتسلسلة، تسوية الديون، وحساب نسب الأطباء المحيلين).
  - جناح 06: أجهزة التحليل الطبية والمخزن (مطابقة أكواد ASTM/HL7، محاكاة استقبال النتائج على المنفذ 5000، تنبيهات نفاذ الكواشف وانتهاء الصلاحية).
  - جناح 07: الربط الشبكي وإدارة الأجهزة المقترنة (الاقتران التلقائي لأجهزة LAN، فحص الاستجابة Ping، دليل التثبيت لـ Windows/Android/iOS، والبث اللحظي SSE).
  - جناح 08: واتساب ويب والإرسال التلقائي (ربط الباركود، استبقاء الجلسة، توليد الصور متعددة البطاقات، وصياغة الرسائل المخصصة).
  - جناح 09: مصمم الورق وإعدادات الطباعة (تخصيص الهوامش للترويسة الجاهزة، الشعار والهوية، استمارات العمل اليدوي Blank Forms، والتقارير ثنائية اللغة).
  - جناح 10: التحقق الإلكتروني والأمان والترخيص (التحقق الخارجي بالباركود QR ومكافحة التزوير، فحص الجاهزية والصحة، والتحقق العتادي HWID).

## [الإصدار 2.0.0] - 2026-10-26 (بناء النسخة الشاملة الموحدة `32-bit / 64-bit` المتوافقة مع جميع إصدارات ويندوز القديمة والحديثة، إرسال تقارير الفحوصات المتعددة كصور منفصلة عبر واتساب، والربط الشبكي السلس)
- **0-أ0. تطوير فورمة فحص الحمل الرقمي (`Total β-HCG`)، إظهار كافة الشرائح المرجعية التفاعلية، تعريب الصفر (100% English Reference Range)، وإرسال كل تحليل كصورة مستقلة عبر واتساب:**
  - **إعادة تصميم محطة عمل فحص الحمل الرقمي (`Total β-HCG`):** ترقية [`BhcgFormModal.tsx`](file:///d:/lab/apps/web/src/components/workstations/BhcgFormModal.tsx) وتصميم التقرير المطبوع في [`PrintBody.ts`](file:///d:/lab/apps/web/src/app/api/samples/%5Bid%5D/print/PrintBody.ts) إلى نمط محطات العمل السريرية (`Model B Clinical Workstation`) على غرار فحصي الإدرار والخروج، مع أزرار تعبئة قياسية سريعة (`Negative` / `Borderline` / `Positive`)، وجدول أسابيع الحمل التفاعلي (`LMP`) القابل للنقر لاختيار المدى وتعبئة النتيجة، وربط الفورمة في شاشة سجل المرضى [`patients/page.tsx`](file:///d:/lab/apps/web/src/app/patients/page.tsx).
  - **إظهار جميع القيم المرجعية (`printScope = ALL`) والاختيار التفاعلي للمدى المطابق:** تعديل [`PrintBody.ts`](file:///d:/lab/apps/web/src/app/api/samples/%5Bid%5D/print/PrintBody.ts) لإظهار كافة الفئات والشرائح المرجعية المسجلة للفحص (مثل الشرائح الثلاث لفحص السكر التراكمي `HbA1c`) مع تمييز الشريحة المطابقة، وتحديث [`ResultsGridPanel.tsx`](file:///d:/lab/apps/web/src/widgets/unified-workspace/ui/ResultsGridPanel.tsx) و [`patients/page.tsx`](file:///d:/lab/apps/web/src/app/patients/page.tsx) لعرض جميع الشرائح كأزرار تفاعلية تُدرج نتيجة الفحص المطابقة فور النقر عليها.
  - **منع ظهور أي كلمات عربية في حقل `Normal Range` بتقرير المريض:** إضافة المترجم السريري [`translateRefRangeToEnglish`](file:///d:/lab/apps/web/src/app/api/samples/%5Bid%5D/print/PrintBody.ts) لتحويل كافة التسميات العربية (`الرجال`، `النساء`، `أطفال`، `طبيعي`، `ما قبل السكري`، `مصاب بالسكري`، إلخ) إلى مصطلحات إنجليزية طبية قياسية (`Male`, `Female`, `Children`, `Normal`, `Pre-diabetic`, `Diabetic`) وتطهير جدول التقرير المطبوع من أي نص عربي.
  - **إرسال كل تحليل على شكل صورة مستقلة عبر واتساب:** تحديث [`PrintBody.ts`](file:///d:/lab/apps/web/src/app/api/samples/%5Bid%5D/print/PrintBody.ts)، [`route.ts`](file:///d:/lab/apps/web/src/app/api/samples/%5Bid%5D/print/route.ts)، [`shareReportToWhatsApp.ts`](file:///d:/lab/apps/web/src/lib/shareReportToWhatsApp.ts)، [`main.js`](file:///d:/lab/apps/desktop/main.js)، و [`whatsappAutoPaste.ps1`](file:///d:/lab/apps/desktop/services/whatsappAutoPaste.ps1) لفصل كل تحليل في بطاقة مستقلة والتقاط وإرسال كل بطاقة كصورة مستقلة تماماً دون دمجها في صورة واحدة طويلة.
- **0-أ. النسخة الشاملة الموحدة لجميع الأنظمة (`Universal 32/64-bit All-Windows Edition`) وإصلاح التثبيت والإقلاع الذاتي:**
  - **دعم شامل لمعمارية `32-bit (x86/ia32)` و `64-bit (x64)` وويندوز `7 / 8 / 8.1 / 10 / 11`:** دمج Electron 22 (`ia32`) و Node.js v18.20.7 (`win-x86`) مع متغير `NODE_SKIP_PLATFORM_CHECK=1` وتحديد سقف ذاكرة `V8 Heap` عند `768MB` للأجهزة القديمة ذات رام `2GB`، وعزل استدعاءات محرك Prisma 64-bit في [`prisma.ts`](file:///d:/lab/apps/web/src/lib/prisma.ts) و [`sqliteSync.ts`](file:///d:/lab/apps/web/src/lib/sqliteSync.ts) على أنظمة `ia32` للعمل بسلاسة تامة عبر المخزن الذري المحلي دون أي انهيار.
  - **معالجة مشكلة "عدم تعرف الجهاز على البرنامج أو تعذر التثبيت" عند الإرسال عبر واتساب وتيليجرام:** اعتماد اسم ملف موحد خالٍ من النقاط المتعددة والأقواس (`Labryo_LIMS_v2_Universal_All_Windows_32-64bit_Setup.exe`) لمنع قص امتداد `.exe` في واتساب وتيليجرام، وتضمين أيقونات التثبيت الرسمية (`app.ico`)، وتوحيد مسار التثبيت بالأحرف القياسية (`Labryo LIMS` / `LabryoLIMS.exe`) في [`electron-builder-legacy.json`](file:///d:/lab/apps/desktop/electron-builder-legacy.json) و [`installer-legacy.nsh`](file:///d:/lab/apps/desktop/installer-legacy.nsh) لمنع فشل التثبيت على الأنظمة ذات الترميز غير العربي.
  - **القضاء الجذري على رسالة "تأخر استجابة المحرك المحلي" وفشل زر إعادة المحاولة:** تطوير معمارية الإقلاع والتشافي الذاتي في [`main.js`](file:///d:/lab/apps/desktop/main.js) و [`preload.js`](file:///d:/lab/apps/desktop/preload.js) لتشمل: التهيئة الذرية المتزامنة لقاعدة البيانات قبل تشغيل الخادم (`seedJsonDatabaseSync`)، وتأجيل إنشاء نافذة Chromium حتى جاهزية السيرفر لمنح `100%` من المعالج والقرص الصلب لمحرك البيانات على أقراص `HDD` القديمة، واختيار المنفذ التلقائي الذكي (`resolveAvailablePort` عبر المنافذ `8080, 8085, 8088, 8090, 8180, 3080`) في حال انشغال المنفذ `8080` ببرنامج خارجي، وإضافة ترويسات `CORS` في [`/health`](file:///d:/lab/apps/web/src/app/health/route.ts) و [`/ready`](file:///d:/lab/apps/web/src/app/ready/route.ts)، وربط زر إعادة المحاولة بقناة `IPC` (`server:retry-now`) وحلقة استرداد تلقائية تعيد تشغيل المحرك وتفتح النظام فوراً.
- **0-ب. إصلاح ربط الهواتف والأجهزة الفرعية بالشبكة المحلية (LAN Auto-Pairing & Server Profile Sync & Install Guide):**
  - **مزامنة اسم ومعلومات المختبر تلقائياً من السيرفر المركزي:** السماح للأجهزة المتصلة عبر الشبكة المحلية بجلب إعدادات وهوية المختبر (`GET /api/settings` و `labIdentity` في `/api/network/status`) من الحاسبة الرئيسية مباشرة، وإلغاء ظهور نافذة التهيئة الأولية (`LabOnboardingModal`) على الهواتف والأجهزة الفرعية المتصلة بنفس المختبر.
  - **إزالة رسالة الانقطاع الخاطئة (غير متصل بالسيرفر المركزي):** دعم الاقتران التلقائي الفوري لأجهزة الشبكة المحلية (`auto_pair`) في [`networkDeviceManager.ts`](file:///d:/lab/apps/web/src/lib/networkDeviceManager.ts) والسماح بقناة البث اللحظي (`SSE`) عبر `/api/network/events` لأجهزة الشبكة المحلية مع فحص الوصول الفعلي للسيرفر عبر HTTP في [`NetworkSyncProvider.tsx`](file:///d:/lab/apps/web/src/components/NetworkSyncProvider.tsx) قبل إظهار أي تنبيه انقطاع.
  - **إظهار زر وأيقونة تثبيت البرنامج دائماً على الهاتف والحاسوب الفرعي:** إظهار بطاقة وزر **"📲 تثبيت أيقونة البرنامج على الجهاز"** بشكل دائم وبارز في صفحة [`/connect`](file:///d:/lab/apps/web/src/app/connect/page.tsx) وفي الشريط العلوي [`ReceptionHeader.tsx`](file:///d:/lab/apps/web/src/widgets/unified-workspace/ui/ReceptionHeader.tsx) مع نافذة دليل بصري تفاعلي للهواتف (`Android Chrome` و `iOS Safari`) وتنزيل اختصار سطح المكتب لويندوز، وضمان نسخ ملفات `manifest.json` و `logo.png` و `sw.js` في حزمة المحرك المستقل.
- **1. إرسال صور التقارير المتعددة كصور مستقلة ومنفصلة عبر واتساب (Multi-Image Report Delivery):**
  - معالجة مشكلة دمج الفحوصات الطبية المختلفة (مثل الإدرار GUE مع الكيمياء السريرية والسكر) في صورة واحدة ممتدة طويلة جداً، حيث كان محرك Puppeteer يلتقط الصفحة بالكامل (`fullPage: true`).
  - تطوير دالة `generateReportImages` في [`puppeteerImageGenerator.ts`](file:///d:/lab/apps/web/src/lib/puppeteerImageGenerator.ts) لأخذ لقطة مستقلة عالية الدقة (2x Retina) لكل بطاقة فحص منفصلة (`.report-card`).
  - إضافة مسار API جديد [`/api/samples/[id]/images`](file:///d:/lab/apps/web/src/app/api/samples/%5Bid%5D/images/route.ts) وتحديث مسار [`/api/samples/[id]/image`](file:///d:/lab/apps/web/src/app/api/samples/%5Bid%5D/image/route.ts) لدعم استدعاء الصفحة برقمها `?page=N`.
  - تحديث مسار الإرسال التلقائي [`/api/whatsapp/send-result`](file:///d:/lab/apps/web/src/app/api/whatsapp/send-result/route.ts) ومكتبة المشاركة [`shareReportToWhatsApp.ts`](file:///d:/lab/apps/web/src/lib/shareReportToWhatsApp.ts) لإرسال كل فحص/صفحة كصورة منفصلة مع ترقيم توضيحي (`📄 صورة 1 من 2`، `📄 صورة 2 من 2`) وفاصل زمني آمن لمنع حظر الرسائل.
  - ترقية سكربت الأتمتة لويندوز [`whatsappAutoPaste.ps1`](file:///d:/lab/apps/desktop/services/whatsappAutoPaste.ps1) إلى v6.1 ومسار المشاركة لسطح المكتب [`/api/whatsapp/share-desktop`](file:///d:/lab/apps/web/src/app/api/whatsapp/share-desktop/route.ts) لدعم تمرير مصفوفة مسارات الصور في الحافظة (`FileDropList`) ولصقها مجمعة ومستقلة داخل تطبيق واتساب لسطح المكتب بنقرة واحدة.
- **2. الربط الشبكي الكامل (Server-Client LAN) وتثبيت الحواسيب الفرعية:**
  - تشغيل الخادم المركزي على `0.0.0.0:8080` مع فتح منافذ جدار حماية ويندوز (`TCP 8080` و `TCP 5000`) تلقائياً أثناء التثبيت.
  - إتاحة تنزيل اختصار سطح المكتب الجاهز للحاسبات الفرعية بنقرة واحدة من لوحة إعدادات الشبكة ودليل الربط.
- **2. محرك واتساب ويب المدمج (QR Code) والإرسال التلقائي:**
  - دمج محرك واتساب ويب المباشر داخل بيئة الخادم المستقلة مع حفظ الجلسة محلياً في `data/whatsapp_auth` واستعادتها التلقائية عند الإقلاع.
  - إضافة تبويب مسح الباركود في شاشة الإعدادات، وتفعيل الإرسال التلقائي لتقارير الفحوصات للمرضى فور اكتمال العينات وحفظها.
- **3. معالج ربط الأجهزة الطبية المخبرية (ASTM E1381 / HL7):**
  - جسر اتصال الأجهزة الطبية على المنفذ `5000` ومعالج إعداد الأجهزة خطوة بخطوة مع فحص الاتصال التلقائي وترحيل النتائج للكونسول السريري.
- **4. إعادة التصميم الموحد فائق السلاسة (100vh Split-Screen Zero-Scroll):**
  - توحيد شاشات النظام في واجهات منقسمة ثابتة لجميع الأقسام: سجل المرضى والنتائج، الصندوق والحسابات، الأجهزة والمخزون، والإعدادات ودليل التحاليل.
- **5. نظام المعدلات الطبيعية المتقدمة المتعددة والخصم التلقائي للكواشف:**
  - محرر شرائح المعدلات الطبيعية المخصصة (رجال / نساء / أطفال 0-18 سنة / قيم حرجة خطيرة Panic Values) والمحاكي السريري الحي.
  - نظام الخصم التلقائي للكواشف المخبرية (Auto-Reagent Deduction) ومقارنة القراءات التاريخية (Delta Check).
- **6. مطابقة المعاينة الحية مع الورقة المطبوعة بنسبة 100%:**
  - التبديل الفوري للخطوط العربية في المعاينة الحية، الحفظ التلقائي الذكي، وإزالة البوادئ الإنجليزية المعلقة من الترويسات.


## [الإصدار 1.5.16] - 2026-10-25 (ربط واتساب ويب بالباركود مع حفظ الجلسة الدائم والإرسال التلقائي للنتائج فور اكتمالها وحفظها)
- **1. محرك واتساب ويب المدمج والجلسة الدائمة (`whatsappWebEngine.ts`):**
  - بناء محرك اتصال واتساب ويب مدمج يعمل مباشرة داخل بيئة خادم البرنامج (`Next.js Node Runtime` على المنفذ `8080`) في [`whatsappWebEngine.ts`](file:///d:/lab/apps/web/src/lib/whatsappWebEngine.ts) مع حفظ الجلسة والمفاتيح محلياً في `data/whatsapp_auth` واستعادتها تلقائياً في الخلفية عند تشغيل البرنامج دون الحاجة لإعادة مسح الباركود.
  - ربط مسارات [`/api/whatsapp/status`](file:///d:/lab/apps/web/src/app/api/whatsapp/status/route.ts)، [`/api/whatsapp/connect`](file:///d:/lab/apps/web/src/app/api/whatsapp/connect/route.ts)، [`/api/whatsapp/logout`](file:///d:/lab/apps/web/src/app/api/whatsapp/logout/route.ts)، [`/api/whatsapp/send-media`](file:///d:/lab/apps/web/src/app/api/whatsapp/send-media/route.ts)، و [`/api/whatsapp/send-result`](file:///d:/lab/apps/web/src/app/api/whatsapp/send-result/route.ts) بالمحرك المدمج مباشرة.
- **2. بطاقة ربط واتساب بالباركود وتفعيل الإرسال التلقائي في الإعدادات (`settings/page.tsx`):**
  - إضافة بطاقة مخصصة في تبويب إعدادات النظام في [`settings/page.tsx`](file:///d:/lab/apps/web/src/app/settings/page.tsx) مع زر وصول سريع في الشريط العلوي لعرض الباركود (`QR Code`) ومتابعة حالة الاتصال حياً كل 2.5 ثانية وعرض الرقم المرتبط وخيار إلغاء الربط.
  - إضافة مفتاح تبديل (`Switch`) لتفعيل أو إيقاف **"الإرسال التلقائي عبر واتساب بعد حفظ النتيجة"** (`whatsappAutoSendEnabled`).
- **3. الإرسال التلقائي الذكي في الخلفية فور اكتمال النتيجة وحفظها:**
  - ربط حدث حفظ النتائج في كل من شاشة سجل المرضى والنتائج ([`patients/page.tsx`](file:///d:/lab/apps/web/src/app/patients/page.tsx)) والشاشة الرئيسية للكونسول السريري الموحد ([`UnifiedActionBar.tsx`](file:///d:/lab/apps/web/src/widgets/unified-workspace/ui/UnifiedActionBar.tsx)) بالدالة [`autoSendReportViaWhatsAppWeb`](file:///d:/lab/apps/web/src/lib/shareReportToWhatsApp.ts) لإرسال صورة/ملف التقرير الطبي المعتمد تلقائياً بالخلفية فور اكتمال جميع تحاليل العينة وحفظها.

## [الإصدار 1.5.15] - 2026-10-25 (استرجاع نظام المعدلات الطبيعية المتقدمة المتعددة للرجال والنساء والأطفال والقيم الحرجة وتأكيد تفاعلها السريري)
- **1. استرجاع وتكامل محرر المعدلات الطبيعية الكامل (`ReferenceRangesEditor`) في شاشة دليل التحاليل:**
  - دمج المكون المتقدم [`ReferenceRangesEditor.tsx`](file:///d:/lab/apps/web/src/components/catalog/ReferenceRangesEditor.tsx) داخل نافذة منبثقة تفاعلية في [`settings/page.tsx`](file:///d:/lab/apps/web/src/app/settings/page.tsx).
  - توفير القوالب السريعة بنقرة واحدة: `للجميع`، `رجال / نساء`، `رجال / نساء / أطفال` (0-18 سنة أطفال، 18+ رجال، 18+ نساء)، و `فحص وصفي / كيفي` (Negative).
  - إتاحة التحكم الكامل في كل شريحة: تحديد الجنس (`M` / `F` / `any`)، والمدى العمري بالسنوات أو الشهور أو الأيام، والحدود الدنيا والعليا والوحدة، والقيم الحرجة الخطيرة (`criticalLow` و `criticalHigh`).
  - توفير المحاكي السريري الحي التفاعلي لتجربة تصنيف أي نتيجة لأي عمر وجنس مباشرة داخل النافذة قبل الحفظ.
- **2. تخصيص شرائح المعدل الطبيعي عند إنشاء تحليل جديد:**
  - تزويد نافذة "+ إضافة تحليل جديد" في دليل التحاليل بإمكانية فتح محرر الشرائح المتقدم لتحديد فئات الرجال والنساء والأطفال فور إنشاء الفحص.
- **3. شارات بصرية وزر وصول سريع في جدول التحاليل:**
  - إضافة شارات دقيقة في عمود "المعدل الطبيعي": `🎯 مخصص (N فئات)` أو `🎯 رجال / نساء` لفتح المحرر بنقرة واحدة.
  - إضافة زر مخصص `🎯 النسب` في عمود "تعديل سريع" لكل فحص في الكتالوج.
- **4. التحقق السريري التام من تفاعل النتائج في شاشة العمل وتقارير الطباعة:**
  - التحقق من تفاعل محرك التصنيف [`rangeClassification.ts`](file:///d:/lab/packages/domain/src/rangeClassification.ts) في [`ResultsGridPanel.tsx`](file:///d:/lab/apps/web/src/widgets/unified-workspace/ui/ResultsGridPanel.tsx) و [`PrintBody.ts`](file:///d:/lab/apps/web/src/app/api/samples/%5Bid%5D/print/PrintBody.ts).
  - التأكد من مطابقة شريحة الذكر للرجل البالغ وشريحة الأنثى للمرأة وشريحة الأطفال للطفل، وتلوين مؤشرات الارتفاع والانخفاض (H ↑ / L ↓) وإظهار شارات الفئة المخصصة بدقة 100%.

## [الإصدار 1.5.14] - 2026-10-25 (حزمة الإصلاحات الخمسة الشاملة: مطابقة المعاينة الحية مع الورقة المطبوعة، تبديل الخطوط الفوري، إرسال صورة النتيجة عبر واتساب، ربط الأجهزة الطبية وتعديل بيانات المريض)
- **1. مطابقة المعاينة الحية مع الورقة المطبوعة بنسبة 100% وإصلاح الترويسة الداكنة:**
  - معالجة عدم تطابق القالب بين المعاينة والطباعة عبر الربط ثنائي الاتجاه `TEMPLATE_TO_HEADER_STYLE_MAP` في [`PaperDesignerV2.tsx`](file:///d:/lab/apps/web/src/components/workspace/PaperDesignerV2.tsx).
  - إزالة `!important` الذي كان يعطل تخصيص أحجام خطوط الأعمدة في [`route.ts`](file:///d:/lab/apps/web/src/app/api/samples/%5Bid%5D/print/route.ts) وربط `testNameFontSize` و `testNameFontWeight` و `resultValueFontSize` في [`PrintBody.ts`](file:///d:/lab/apps/web/src/app/api/samples/%5Bid%5D/print/PrintBody.ts).
  - ضبط ألوان نصوص الترويسات الداكنة (`AZURE_WAVE`, `MODERN`) لتظهر باللون الأبيض الناصع بدلاً من الكحلي القاتم في [`PrintHeader.ts`](file:///d:/lab/apps/web/src/app/api/samples/%5Bid%5D/print/PrintHeader.ts).
  - إضافة الحفظ التلقائي الذكي (`Debounced Auto-Save`) في مصمم الفورمة لضمان حفظ وتطبيق أي تعديل فوراً على السيرفر دون الحاجة للبحث عن زر الحفظ.
- **2. تفعيل التغيير الفوري للخطوط العربية في المعاينة الحية وشريط القياس الموحد:**
  - تحميل الخطوط المعتمدة (`Tajawal`, `Cairo`, `IBM Plex Sans Arabic`, `Almarai`, `Inter`) في [`layout.tsx`](file:///d:/lab/apps/web/src/app/layout.tsx).
  - حقن قواعد التنسيق المحصورة `.live-paper-sheet` لتطبيق الخط المحدد فوراً على كافة عناوين وخلايا المعاينة الحية.
  - إبراز الخطوط بنماذج حية داخل بطاقات الاختيار، وإضافة شريط التكبير العام السريع (`صغير / متوسط / كبير`).
- **3. إصلاح إضافة وربط الأجهزة الطبية وقبول حقلي `brand` و `manufacturer`:**
  - إرسال `brand` و `manufacturer` معاً في [`devices/page.tsx`](file:///d:/lab/apps/web/src/app/devices/page.tsx) وقبول أحدهما أو استنتاجه من اسم الجهاز في [`apps/web/src/app/api/devices/route.ts`](file:///d:/lab/apps/web/src/app/api/devices/route.ts) لمنع الخطأ الزائف (`اسم الجهاز والشركة المصنعة حقول إلزامية`).
- **4. إصلاح خطأ 405 عند تعديل معلومات المريض:**
  - دعم مسار `PUT` إلى جانب `PATCH` في [`apps/web/src/app/api/patients/[id]/route.ts`](file:///d:/lab/apps/web/src/app/api/patients/%5Bid%5D/route.ts) لتمكين الحفظ والتعديل الفوري من كافة الواجهات.
- **5. إصلاح إرسال صورة نتيجة التقرير الطبي عبر واتساب سطح المكتب:**
  - تحديث سكريبت الأتمتة المكتبي [`whatsappAutoPaste.ps1`](file:///d:/lab/apps/desktop/services/whatsappAutoPaste.ps1) لمنع استبدال الصورة بالنص داخل حافظة ويندوز والحفاظ على كائن الصورة في الذاكرة.
  - تمرير الشرح النصي عبر بروتوكول `whatsapp://send?text=...` ليتم إرفاقه تلقائياً بالصورة الملصقة دون لمس شريط المهام في وضع ملء الشاشة.
- **6. إصلاح ظهور قائمة دليل التحاليل والأسعار في شاشة الإعدادات الموحدة:**
  - استخراج مصفوفة التحاليل بشكل سليم من كائن الاستجابة `res.tests` في [`settings/page.tsx`](file:///d:/lab/apps/web/src/app/settings/page.tsx) بعد أن كان الفحص الزائف `Array.isArray(res)` يفرغ القائمة.
  - تفعيل التقديم الفوري من الكاش `catalogCache.getTests()` مع التحديث التلقائي من السيرفر، ودعم البحث بالاسم العربي والإنجليزي والكود، وإظهار المعدلات الطبيعية عبر الحقول المتعددة (`refRangeText`, `normalRange`, `referenceRange`).
- **1. إصلاح خطأ 404 في المخزون والكواشف (`/inventory`) وإكمال مسارات الكادر والمصاريف:**
  - بناء مسارات واجهة برمجة المخزون الكاملة في [`apps/web/src/app/api/inventory/`](file:///d:/lab/apps/web/src/app/api/inventory/route.ts) (`GET/POST /api/inventory`, `GET /api/inventory/alerts`, `PATCH/PUT/DELETE /api/inventory/[id]`, `POST /api/inventory/[id]/open`) مع دوال الإدارة المتكاملة في [`apps/web/src/lib/serverStore.ts`](file:///d:/lab/apps/web/src/lib/serverStore.ts).
  - إضافة مسارات [`/api/expenses`](file:///d:/lab/apps/web/src/app/api/expenses/route.ts) و [`/api/staff`](file:///d:/lab/apps/web/src/app/api/staff/route.ts) لضمان عمل جميع الشاشات في وضع التشغيل المستقل (Standalone) بدون أي أخطاء `404`.
- **2. إصلاح المعاينة الحية لحجم خط اسم المريض ومعلوماته ومنع الفتح التلقائي للمتصفح:**
  - ربط إعدادات `patientNameFontSize` و `patientInfoFontSize` مباشرة بالمعاينة الحية على اليسار عبر جميع أنماط بطاقات المريض الـ 4 (`cards`, `compact`, `classic_box`, `grid`) في [`PaperDesignerV2.tsx`](file:///d:/lab/apps/web/src/components/workspace/PaperDesignerV2.tsx) ومطابقتها في محرك الطباعة [`PrintHeader.ts`](file:///d:/lab/apps/web/src/app/api/samples/%5Bid%5D/print/PrintHeader.ts).
  - إزالة أوامر الفتح التلقائي للمتصفح الخارجي (`start http://localhost:8080`) من ملفات التشغيل [`launch-updated-lab.bat`](file:///d:/lab/launch-updated-lab.bat)، [`start-lab.bat`](file:///d:/lab/start-lab.bat)، و [`start-lab.ps1`](file:///d:/lab/start-lab.ps1).
- **3. تفعيل الربط الشبكي الكامل (Server-Client LAN) والتثبيت السهل بدون خبرة تقنية:**
  - تعديل عنوان الاستماع في [`apps/desktop/main.js`](file:///d:/lab/apps/desktop/main.js) من `127.0.0.1` إلى `0.0.0.0:8080` ليعمل الجهاز المثبت عليه البرنامج كخادم رئيسي (Server) تتصل به كافة الحاسبات الفرعية عبر الشبكة المحلية.
  - إضافة قواعد فتح جدار الحماية التلقائية (`TCP 8080` للواجهة و `TCP 5000` للأجهزة الطبية) أثناء التثبيت في [`apps/desktop/installer.nsh`](file:///d:/lab/apps/desktop/installer.nsh).
  - إضافة زر تنزيل اختصار سطح المكتب الجاهز للحاسبات الفرعية (`.url`) في [`NetworkSettingsPanel.tsx`](file:///d:/lab/apps/web/src/components/network/NetworkSettingsPanel.tsx) ودليل التثبيت والتحديث المبسط في [`settings/page.tsx`](file:///d:/lab/apps/web/src/app/settings/page.tsx).
- **4. معالج ربط الأجهزة الطبية خطوة بخطوة لغير التقنيين:**
  - تزويد قوالب الأجهزة في [`devicePresets.ts`](file:///d:/lab/apps/web/src/lib/devicePresets.ts) بنوع الكيبل (`cableTypeAr`) ومسار شاشة الجهاز (`analyzerMenuPath`) وخطوات الربط العربية المبسطة (`setupSteps`).
  - تحديث شاشة [`devices/page.tsx`](file:///d:/lab/apps/web/src/app/devices/page.tsx) لعرض الـ IP الحي للسيرفر والمنفذ `5000` تلقائياً، ونافذة خطوات الربط المصورة خطوة بخطوة، وزر `"فحص الربط"` لإرسال نتيجة تجريبية حية بضغطة واحدة.
- **5. إضافة الميزات السريرية والتشغيلية المعتمدة (1، 2، 3):**
  - **الميزة 1 (الخصم التلقائي للكواشف `Auto-Reagent Deduction`):** ربط الفحوصات بأصناف المخزون عبر `catalogCode` في [`serverStore.ts`](file:///d:/lab/apps/web/src/lib/serverStore.ts) لخصم وحدة واحدة تلقائياً من العبوة المفتوحة عند تسجيل العينة وتوليد تنبيهات النواقص في [`inventory/page.tsx`](file:///d:/lab/apps/web/src/app/inventory/page.tsx).
  - **الميزة 2 (تنبيه القيم الحرجة الخطيرة `Critical / Panic Value Alert`):** إضافة شريط تنبيه طبي عاجل وشارات تحذيرية نابضة (`🚨 قيمة حرجة خطيرة`) للنتائج ذات الخطر الحياتي (`PANIC_HIGH` / `PANIC_LOW`) في [`ResultsGridPanel.tsx`](file:///d:/lab/apps/web/src/widgets/unified-workspace/ui/ResultsGridPanel.tsx).
  - **الميزة 3 (مقارنة القراءات التاريخية `Delta Check`):** جلب آخر نتيجة سابقة للمريض وتاريخها (`previousValue`, `previousDate`) تلقائياً وعرض شارة `📊 السابق: ...` بجانب حقل النتيجة في [`ResultsGridPanel.tsx`](file:///d:/lab/apps/web/src/widgets/unified-workspace/ui/ResultsGridPanel.tsx) وشاشة النتائج.
- **6. إعادة التصميم الشاملة والمبسطة جداً (`Ultra-Simple Unified 100vh Split-Screen Redesign`) لجميع الأقسام:**
  - تحويل الغلاف العام [`AppShell.tsx`](file:///d:/lab/apps/web/src/components/AppShell.tsx) والقائمة الجانبية [`ReceptionSidebar.tsx`](file:///d:/lab/apps/web/src/widgets/unified-workspace/ui/ReceptionSidebar.tsx) إلى شاشة واحدة ثابتة بدون تمرير للصفحة (`100vh Zero-Scroll`) تضم 5 أقسام رئيسية فقط: (`الشاشة الرئيسية`، `سجل المرضى والنتائج`، `الصندوق والحسابات`، `الأجهزة والمخزون`، `الإعدادات والتحاليل`).
  - **سجل المرضى والنتائج الموحد ([`patients/page.tsx`](file:///d:/lab/apps/web/src/app/patients/page.tsx) وربط `/samples` و `/results`):** دمج كامل في شاشة مقسمة (`Master-Detail`) تعرض قائمة المرضى والعينات والبحث السريع يميناً، وجدول تعديل النتائج الفوري والفورمات التخصصية والطباعة وتسديد الحساب والواتساب يساراً.
  - **الصندوق والحسابات الموحد ([`financials/page.tsx`](file:///d:/lab/apps/web/src/app/financials/page.tsx) وربط `/debts` و `/expenses` و `/doctors`):** شاشة محاسبية يومية واحدة تعرض كبسولات (`المقبوضات`، `المصاريف`، `صافي الصندوق`) مع لوحة الديون والأطباء يميناً وسجل حركات الصندوق والمصاريف يساراً.
  - **الأجهزة والمخزون الموحد ([`devices/page.tsx`](file:///d:/lab/apps/web/src/app/devices/page.tsx) وربط `/inventory`):** شاشة مقسمة تعرض الأجهزة الطبية وخطوات الربط وفحص الاتصال يميناً، وجدول المخزون والكواشف المربوط بالخصم التلقائي يساراً.
  - **الإعدادات والتحاليل الموحد ([`settings/page.tsx`](file:///d:/lab/apps/web/src/app/settings/page.tsx) وربط `/catalog` و `/staff` و `/license`):** شاشة واحدة بثلاثة تبويبات نظيفة (`تصميم الفورمات والورق` دون لمس `PaperDesignerV2` + `دليل التحاليل والأسعار` مع التعديل الفوري + `الشبكة والنسخ الاحتياطي والترخيص`).
  - تسريع الأداء عبر تفعيل كاش الذاكرة الفوري (`SWR In-Memory Cache`) في [`apps/web/src/lib/api.ts`](file:///d:/lab/apps/web/src/lib/api.ts) ومنع تكرار حلقة فحص الكتالوج في [`serverStore.ts`](file:///d:/lab/apps/web/src/lib/serverStore.ts) عبر `__catalogHydrated`.

## [الإصدار 1.5.12] - 2026-10-21 (إصلاح نظام التحديث التلقائي، منع تلف ملفات Program Files، وتثبيت الأيقونة الرسمية عبر التثبيت المرئي المعزز UAC)
- **1. إلغاء التثبيت الصامت الفاشل وتفعيل التثبيت المرئي الرسمي المعزز بصلاحيات المدير:**
  - تعديل `autoUpdater.quitAndInstall(false, true)` في [`apps/desktop/services/updateService.js`](file:///d:/lab/apps/desktop/services/updateService.js) لإطلاق معالج تثبيت ويندوز المرئي الرسمي بطلب صلاحيات المدير (UAC Administrator Elevation) فور نقر المستخدم على إعادة التشغيل، مما يقضي نهائياً على فشل الكتابة داخل `C:\Program Files` ومشكلة الأيقونة الفارغة وتوقف البرنامج عن الفتح.
  - إيقاف التثبيت الصامت عند الإغلاق العادي `autoUpdater.autoInstallOnAppQuit = false` لضمان عدم تلف الملفات في الخلفية بدون علم الفني.
- **2. تثبيت أيقونة التطبيق الرسمية الملونة داخل ترويسة ويندوز التنفيذية:**
  - ربط مسار الأيقونة المعتمدة `"icon": "assets/app.ico"` في إعدادات بناء ويندوز داخل [`apps/desktop/package.json`](file:///d:/lab/apps/desktop/package.json) لمنع ظهور الأيقونة الافتراضية أو الفارغة على سطح المكتب وشريط المهام.

## [الإصدار 1.5.11] - 2026-10-21 (حل مشكلة تجهيز صورة واتساب وتوليد التقارير محلياً بنظام Electron Offscreen Native Render واللصق الذاتي متعدد الصيغ)
- **1. توليد صور التقارير الطبية محلياً بنظام Electron Native Capture دون أي اعتماد خارجي:**
  - تفعيل معالج `report:generate-image` في [`apps/desktop/main.js`](file:///d:/lab/apps/desktop/main.js) لتوليد صورة التقرير مباشرة من نافذة خفية عبر `BrowserWindow.webContents.capturePage()` فور جاهزية الخطوط (`document.fonts.ready`) بسرعة فائقة (~40ms) وبدقة عالية دون الحاجة لمحرك Puppeteer الخارجي.
  - ربط أولوية توليد الصور في [`apps/web/src/lib/shareReportToWhatsApp.ts`](file:///d:/lab/apps/web/src/lib/shareReportToWhatsApp.ts) عبر `electronDesktop.generateReportImage` للقضاء نهائياً على رسالة الخطأ الحمراء (`تعذر تجهيز صورة التقرير`).
- **2. تحصين معالج مشاركة واتساب التفاعلي لسطح المكتب (`whatsapp:share-direct`):**
  - حفظ صورة التقرير في ملف مؤقت دائم وتمرير المعاملات كاملة (`-ImagePath` و `-Phone` و `-CaptionFile`) إلى سكريبت الأتمتة المكتبي [`apps/desktop/services/whatsappAutoPaste.ps1`](file:///d:/lab/apps/desktop/services/whatsappAutoPaste.ps1).
  - تثبيت الصورة في الحافظة التفاعلية لمحطة ويندوز (WinSta0/Default) بثلاث صيغ متزامنة (`Bitmap + PNG stream + FileDropList`) مع الانتقال الإجباري لنافذة واتساب ولصق الصورة والشرح وإرسالها بنقرة واحدة.
- **3. دمج حزم Puppeteer الاحتياطية لمستخدمي الشبكة المحلية (LAN):**
  - تحديث معالج الحزم المستقلة في [`tools/build-standalone-installer.js`](file:///d:/lab/tools/build-standalone-installer.js) لنسخ الحزم الاحتياطية لتوليد الصور لمتصفحات الشبكة المحلية.

## [الإصدار 1.5.10] - 2026-10-21 (تفعيل التنقل التلقائي التتابعي بمفتاحي Enter و Shift بين حقول المريض واختيار الجنس وجدول النتائج)
- **1. تفعيل التنقل التلقائي بمفتاح Enter عبر كافة حقول المريض دون إهمال الجنس:**
  - برمجة مستمعات الأحداث `onKeyDown` في [`PatientCardPanel.tsx`](file:///d:/lab/apps/web/src/widgets/unified-workspace/ui/PatientCardPanel.tsx) لتوفير تنقل تلقائي سلس: الاسم ⬅️ العمر ⬅️ الجنس (أنثى/ذكر) ⬅️ الهاتف ⬅️ الملاحظات ⬅️ القفز المباشر لأول فحص في جدول النتائج بمفتاح `Enter`.
  - تحصين حقل الجنس (Gender): دعم التبديل التفاعلي بالأسهم (ArrowLeft/ArrowRight) أو المسافة (Space) أو الأرقام (`1` لأنثى و `2` لذكر)، والتأكيد والانتقال التلقائي للهاتف بضغطة `Enter` لمنع إهمال الجنس الإلزامي.
- **2. اكتمال ربط مسار التنقل التتابعي السريع بمفتاح Shift (`useShiftNavigation.ts`):**
  - تفعيل وسم `data-shift-nav="patient"` لكافة حقول تسجيل المريض الأساسية وأزرار الجنس في [`apps/web/src/widgets/unified-workspace/ui/PatientCardPanel.tsx`](file:///d:/lab/apps/web/src/widgets/unified-workspace/ui/PatientCardPanel.tsx).
  - تفعيل وسم `data-shift-nav="result"` لكافة حقول إدخال النتائج في [`apps/web/src/widgets/unified-workspace/ui/ResultsGridPanel.tsx`](file:///d:/lab/apps/web/src/widgets/unified-workspace/ui/ResultsGridPanel.tsx) مع دعم مفتاح `Enter` على القوائم المنسدلة للنتائج النوعية.
  - تفعيل وسم `data-shift-nav="save-btn"` على زر الحفظ السريع (F9) في [`apps/web/src/widgets/unified-workspace/ui/UnifiedActionBar.tsx`](file:///d:/lab/apps/web/src/widgets/unified-workspace/ui/UnifiedActionBar.tsx).
- **3. تحصين خطاف التنقل واختبارات E2E الشاملة:**
  - دعم وسوم `select[data-shift-nav]` والتحقق الآمن من دالة `scrollIntoView` في [`apps/web/src/widgets/unified-workspace/lib/useShiftNavigation.ts`](file:///d:/lab/apps/web/src/widgets/unified-workspace/lib/useShiftNavigation.ts).
  - إضافة وتحديث اختبار التحقق التتابعي الكامل `TC-T1-27c` في [`tests/e2e/unified-workspace.test.ts`](file:///d:/lab/tests/e2e/unified-workspace.test.ts) يثبت تسلسل التنقل من حقول المريض مروراً بالجنس إلى حقول النتائج ثم زر الحفظ والعودة الدائرية للمريض بنجاح تام 49/49 واجتياز 6/6 اختبارات ذهبية.

## [الإصدار 1.5.9] - 2026-10-19 (تحديث إصلاحي عاجل: معالجة توقف الإقلاع عند "جاري إقلاع محرك النظام المحلي" بعد التحديث الأخير وإصلاح ترتيب خطافات React في شريط التنقل)
- **1. إصلاح توقف إقلاع محرك النظام المحلي في [`apps/desktop/main.js`](file:///d:/lab/apps/desktop/main.js):**
  - نقل دالة تحرير المنفذ `freePortIfOccupied` من داخل جسم الدالة `killBackendProcess` إلى النطاق العام للملف لمنع خطأ `ReferenceError: freePortIfOccupied is not defined` الذي كان يوقف تشغيل `ensureServerStarted()` قبل إقلاع خادم `node.exe`.
  - استبدال تمرير كائن `WriteStream` غير المفتوح متزامناً (`fd: null`) مباشرة في مصفوفة `stdio` لدالة `spawn` بـ `stdio: ['ignore', 'pipe', 'pipe']` مع ربط `stdout` و `stderr` بملف `logs/engine.log` بأمان لمنع خطأ `ERR_INVALID_ARG_VALUE`.
  - إضافة حماية `try / catch` وآلية استشفاء ذاتي (`Self-Healing Respawn`) داخل `startAndLoadApp` لضمان إعادة تشغيل الخادم المحلي تلقائياً في حال تعثره أثناء الإقلاع.
- **2. إصلاح ترتيب خطافات React (Rules of Hooks) في [`apps/web/src/components/AppShell.tsx`](file:///d:/lab/apps/web/src/components/AppShell.tsx):**
  - نقل الإرجاع الشرطي المبكر للصفحة الرئيسية (`if (pathname === '/')`) إلى ما بعد استدعاء كافة الخطافات (`useRouter`, `useTheme`, `useLab`, `useState`, `useRef`, `useEffect`) لمنع خطأ `Rendered more hooks than during the previous render` عند التنقل بين الشاشة الرئيسية وبقية أقسام النظام.
- **3. تعزيز موثوقية رفع التحديثات وبوابة فحص الدخان:**
  - رفع مهلة بوابة فحص الدخان الآلي (`runSmokeTestGate`) إلى `45000ms` في [`tools/build-standalone-installer.js`](file:///d:/lab/tools/build-standalone-installer.js) و [`tools/build-legacy-installer.js`](file:///d:/lab/tools/build-legacy-installer.js) لتفادي التأخير الناتج عن فحص Windows Defender الفوري بعد نسخ الملفات.
  - إضافة إعادة المحاولة التلقائية (`Auto-Retry` حتى 5 محاولات مع تنظيف الأصول الجزئية) عند انقطاع الاتصال (`ECONNRESET`) في [`tools/deploy/publish_desktop_release.js`](file:///d:/lab/tools/deploy/publish_desktop_release.js).

## [الإصدار 1.5.8] - 2026-10-19 (حزمة التطويرات السريرية والتشغيلية الـ 11 الشاملة: الفترة التجريبية 48 ساعة، لصق التفعيل بالزر الأيمن، إيقاف الفتح التلقائي للفورمات، توحيد تصميم Culture ومصفوفة الحساسية، منع تشوه الشاشة، التحديث الصامت، تعريب الأقسام، التحكم بحجم خط المريض، اتجاه إدخال النتائج LTR، مشاركة صور واتساب المباشرة، وتعديل الأسعار من الشاشة الرئيسية)
- **1. الفترة التجريبية (48 ساعة بعد التثبيت):**
  - الحفاظ على بيانات `existingLicense` أثناء المزامنة الدورية وتفريغ الذاكرة في `serverStore.ts` لمنع تصفير التجربة بعد دقيقتين أو 3 دقائق.
  - فحص نافذة الـ 48 ساعة بدقة في `apps/web/src/app/api/license/status/route.ts` لضمان عمل البرنامج مجاناً لمدة يومين كاملين قبل طلب التفعيل.
- **2. لصق كود التفعيل وقائمة السياق:**
  - تفعيل قائمة كليك يمين أصلية في سطح المكتب (`apps/desktop/main.js`) تضم أوامر النسخ، اللصق، التراجع، وتحديد الكل باللغة العربية.
  - إضافة زر "📋 لصق الكود" المباشر في `TrialLockGuard.tsx` و `license/page.tsx` لقراءة الكود من الحافظة بضغطة واحدة.
- **3. إيقاف الفتح التلقائي للفورمات الجاهزة عند الاختيار:**
  - إيقاف `onOpenSpecialModal` التلقائي عند اختيار فحص ذي فورمة خاصة من الكتالوج في `CatalogCartPanel.tsx`، وتقتصر الفتحة على النقر اليدوي من جدول النتائج.
- **4. توحيد تصميم الفورمات الجاهزة (Microbiology / Culture):**
  - إعادة بناء `MicrobiologyModal.tsx` بنفس فلسفة وأناقة `UrineFormModal` و `GseModal`: أزرار الانتقاء السريع (Pill Selectors) للعينات وصبغة غرام والمستعمرات، مصفوفة حساسية المضادات الحيوية مع البحث والفلترة حسب الغرام، أزرار النماذج السريعة (Sterile, E. coli, MRSA, Pseudomonas)، ودعم كامل لمتغيرات الثيم.
- **5. منع تشوه الشاشة واختفاء أسماء التحاليل:**
  - رفع الحد الأدنى لعرض الكتالوج `minWidth: '340px'` واسم الفحص `minWidth: '120px'` في `CatalogCartPanel.tsx`، وضبط استجابة عرض `ResultsGridPanel` و `PatientCardPanel` لمنع انضغاط أو اختفاء أسماء التحاليل في مختلف الشاشات.
- **6. إشعارات وآلية التحديث التلقائي الصامت (Silent Background Update):**
  - إظهار شريط إشعار التحديث `<UpdateNotificationBanner />` في جميع شاشات وأقسام البرنامج بما فيها الشاشة الرئيسية `/` في `AppShell.tsx`.
  - تفعيل التثبيت الصامت تماماً بدون معالج تثبيت أو نوافذ منبثقة عبر `autoUpdater.quitAndInstall(true, true)` في `updateService.js`.
- **7. تعريب واجهات وأقسام البرنامج:**
  - تعريب شريط التنقل العلوي `AppShell.tsx`، والشريط الجانبي للاستقبال `ReceptionSidebar.tsx`، وبطاقة المريض `PatientCardPanel.tsx`، وشريط الإجراءات السفلي `UnifiedActionBar.tsx` (حفظ، طباعة التقرير، واتساب، باركود، مريض جديد، والإجمالي بالدينار العراقي).
- **8. التحكم بحجم خط اسم المريض ومعلوماته:**
  - إضافة خياري `patientNameFontSize` و `patientInfoFontSize` إلى `LabProfile` في `LabContext.tsx`، وأشرطة تحكم تفاعلية في `PaperDesignerV2.tsx` داخل قسم تحديد حجم الخط لكل عنصر، وربطهما في طباعة التقارير داخل `renderPatientMetaBox` في `PrintHeader.ts`.
- **9. اتجاه إدخال النتائج (LTR):**
  - تطبيق `dir="ltr"` على لوحة إدخال النتائج فقط `ResultsGridPanel.tsx` ليظهر اسم التحليل يساراً، والنتيجة وسطاً، والوحدة والمعدل الطبيعي يميناً، مع بقاء كافة عناصر الواجهة الأخرى بمحاذاة عربية (RTL).
- **10. إرسال النتائج وصور التقرير عبر واتساب:**
  - دعم تصدير صورة التقرير الطبي بصيغة PNG عبر `/api/samples/[id]/image?format=png` لضمان توافق الحافظة.
  - ربط معالج المشاركة السريعة `shareToWhatsApp` وتوجيه المحادثة مباشرة إلى رقم هاتف المريض في واتساب ولصق صورة التقرير تلقائياً عبر الحافظة بحيث يكتفي المستخدم بالضغط على إرسال (Enter) في `UnifiedActionBar.tsx` و `WhatsAppFormsModal.tsx`.
- **11. تعديل أسعار التحاليل من الشاشة الرئيسية مباشرة:**
  - إتاحة النقر المباشر على سعر الفحص في الكتالوج بالشاشة الرئيسية `CatalogCartPanel.tsx` مع حقل إدخال وزري "حفظ" و "إلغاء"، وحفظ السعر فوراً في قاعدة البيانات وتحديث الذاكرة وسلة الطلب عبر `updateCatalogTestPrice`.
- **12. معالجة إقلاع مثبت النسخة القديمة (Legacy Edition - Windows 7/8/10 32-bit):**
  - إزالة معامل `--disable-software-rasterizer` الذي كان يعطل الرندرة البرمجية لـ Chromium بالكامل عند تعطيل GPU في Windows 7 ويجمد النافذة.
  - رفع مهلة فحص TCP المحلي من 40ms إلى 250ms مع مسار احتياطي للتحقق المباشر من مسار `/ready` لتفادي ظهور شاشة "تأخر استجابة المحرك المحلي" على الأجهزة البطيئة.
  - تحرير المنفذ 8080 تلقائياً بأوامر `netstat` و `taskkill` الأصلية المتوافقة مع كافة إصدارات ويندوز لمنع تعارض العمليات السابقة.
  - إضافة تسجيل كامل ومستمر لمخرجات محرك Node.js في ملف `logs/engine.log`، وإعادة بناء وحزم النسخة القديمة v1.5.7 وتحديث الملف على سطح المكتب مع بصمة SHA-256.

## [الإصدار 1.5.7] - 2026-10-17 (الحزمة السريرية الخماسية: ضبط طباعة الدهون، إزالة التعليقات النصية، 5 فورمات تخصصية جديدة، المطابقة الديناميكية للقيم الطبيعية، وتوحيد 14 نمط ترويسة بالاسم)
- **1. منع ظهور الفحوصات الإضافية غير المطلوبة في الطباعة والواتساب + فتح الإدخال اليدوي المباشر:**
  - إزالة الحقن التلقائي للفحوصات الافتراضية غير المطلوبة (`Non-HDL`, `TC/HDL Ratio`, `LDL/HDL Ratio`, `VLDL`) من `PrintBody.ts` ومن رسائل الواتساب في `results/page.tsx` بحيث يُطبع فقط ما طلبه المستخدم وأدخله فعلياً.
  - فتح الإدخال اليدوي المباشر لحقول الفحوصات المحسوبة (`LDL`, `VLDL`, `eGFR`) في `ResultsGridPanel.tsx` بدون قفل (`disabled`)، مع التفعيل التلقائي لـ `isDirectOverride` في `useUnifiedWorkspace.ts` عند الكتابة اليدوية والعودة للحساب التلقائي عند تفريغ الحقل.
- **2. إزالة كافة التعليقات النصية بجانب النتائج والاكتفاء باللون والأسهم:**
  - إيقاف توليد وعرض النصوص التوصيفية بجانب النتائج (`مرتفع عن (...)`، `منخفض عن (...)`، `ضمن (...)`، `قريب`، `calculated`، `▲ High`، `▼ Low`) في كلٍ من الواجهة (`ResultsGridPanel.tsx`, `results/page.tsx`) والتقارير المطبوعة (`PrintBody.ts`).
  - الاكتفاء فقط بتغيير لون النتيجة والأسهم القياسية (`↑` للمرتفع، `↓` للمنخفض) عند وجود قيم غير طبيعية.
- **3. ضبط مصنّف الفورمات، إثراء الكتالوج (325 فحصاً)، وإطلاق 5 فورمات عمل وطباعة تخصصية جديدة:**
  - ضبط دوال `isGueTest` و `isGseTest` و `isSfaTest` في `testClassifier.ts` لمنع الفحوصات المفردة (مثل `HP-AG` جرثومة المعدة بالخروج، `FOBT` الدم الخفي، `U-PROT-24H` بروتين إدرار 24 ساعة، وفحوصات السموم) من فتح فورمة الإدرار أو الخروج الكاملة بالخطأ.
  - إضافة 12 فحصاً سريرياً جديداً إلى الكتالوج (`catalogData.ts`) وبناء مكون الفورمات التخصصية الموحد `ClinicalFormWorkstationModal.tsx` مع قوالب طباعة A4 مستقلة في `PrintBody.ts` لـ 5 فورمات جديدة:
    1. `BLOOD_FILM` (فحص مسحة الدم المحيطية `Peripheral Blood Smear Morphology`).
    2. `BODY_FLUID` (تحليل سوائل الجسم: `CSF` السائل الشوكي، `Pleural` الجنبي، `Ascitic` الاستسقاء، `Synovial` المفصلي).
    3. `STONE_ANALYSIS` (تحليل حصى الكلى والمسالك البولية الفيزيائي والكيميائي).
    4. `COAG_PROFILE` (ملف تخثر الدم الشامل `PT / Control / ISI / INR / aPTT / BT / CT` مع حساب `INR` تلقائياً).
    5. `OGTT_CURVE` (منحنى تحمل السكر الفموي المتسلسل في الدم والإدرار مع مخطط بياني `SVG` مدمج).
- **4. المطابقة الديناميكية لحالة المريض التشخيصية في عمود `Reference Range` بناءً على النتيجة وتعديلات الكتالوج:**
  - تطوير `resolveDynamicReferenceRange` في `rangeClassification.ts` و `resolveReferenceRange` في `orderHelpers.ts` و `PrintBody.ts` لمطابقة قيمة نتيجة المريض المدخلة مع الشرائح التشخيصية المتعددة في الكتالوج (سواء بدون قيد جنس/عمر `sex: 'any'` كما في `HbA1c` أو ضمن نفس الفئة):
    - عند إدخال `4` في `HbA1c` ➔ يظهر في عمود `REFERENCE RANGE`: `Non-diabetic (4 - 5.6)`.
    - عند إدخال `6` في `HbA1c` ➔ يظهر في عمود `REFERENCE RANGE`: `Pre-diabetic (5.7 - 6.4)` مع تلوين النتيجة والسهم `6 ↑`.
    - عند إدخال `8` في `HbA1c` ➔ يظهر في عمود `REFERENCE RANGE`: `Diabetic (>= 6.5)` مع تلوين النتيجة والسهم `8 ↑`.
  - ربط مسار الطباعة `/api/samples/[id]/print/route.ts` بأحدث تعريفات الكتالوج الحية لينعكس أي تعديل يجريه المستخدم في الكتالوج فوراً على الشاشة والطباعة.
- **5. حذف معرض القوالب المصور وتوحيد 14 نمط ترويسة بالاسم فقط مع استجابة فورية 100% في المعاينة والطباعة:**
  - إزالة تبويب وبطاقات معرض القوالب (`TEMPLATES` / `PRESETS`) من `PaperDesignerV2.tsx`.
  - تصفية الترويسات المكررة وإدراج 14 نمط ترويسة مميزاً بالاسم فقط داخل `نمط الترويسة (Header Style)` (`default`, `regal_box`, `dual_wing`, `gradient_banner`, `minimal_pure`, `compact_strip`, `gold_frame`, `smart_digital`, `accredited_badge`, `bauhaus_grid`, `aurora_wave`, `executive_dark`, `vertical_accent`, `glass_capsule`)، وربطها بالكامل في المعاينة الحية `PaperDesignerV2.tsx` ومحرك الطباعة `PrintHeader.ts`.

## [الإصدار 1.5.6] - 2026-10-16 (حزمة التعديلات السريرية السبعة الشاملة: تقسيم الصفحات، الخيارات الكيفية، تحسس الفئات، وأعمار الرضع)
- **1. تقسيم صفحات A4 المتعددة للفحوصات الكثيرة (Multi-Page A4 Pagination):**
  - خوارزمية ذكية لاحتساب أوزان صفوف الفحوصات وترويسات الأقسام والمعدلات الطبيعية متعددة الأسطر مع مراعاة كثافة الجدول (`tableRowSpacing`).
  - تقسيم تلقائي للفحوصات الكثيرة (25-30 فحصاً أو أكثر) إلى صفحات A4 متتالية ونظيفة، مع تكرار كامل للترويسة الطبية وصندوق بيانات المريض وترويسة الجدول وشارة الترقيم `Page X of Y` في كل صفحة لضمان عدم تشوه أو اقتطاع أي نتيجة.
  - تطبيق فواصل الصفحات الصارمة `page-break` في كل من المعاينة الحية والطباعة الفيزيائية.
- **2. الخيارات السريعة للنتائج النصية والكيفية (Qualitative Test Options Engine):**
  - محرك ذكي (`qualitativeResultOptions.ts`) للتعرف التلقائي على الفحوصات الكيفية (فصائل الدم ABO/Rh، الأمصال والفيروسات، عيارات التراص Widal و Brucella، وشرائط الفحص السريع).
  - إظهار أزرار اختيار سريعة لكبسولات `Negative` و `Positive` وقوائم منسدلة تفاعلية مباشرة داخل خلية النتيجة في شاشات الاستقبال والنتائج، مع الاحتفاظ بإمكانية الكتابة اليدوية الحرة.
- **3. التحكم في حجم خط الفورمات السريرية الجاهزة (Specialized Forms Font Size Control):**
  - إضافة شريط تحكم مخصص في مصمم النماذج `PaperDesignerV2` يتيح تكبير أو تصغير خط الفورمات الجاهزة (GUE, GSE, SFA, CBC, AMH, BHCG) بمدى يتراوح من `10px` إلى `18px`.
  - تطبيق المقياس فوراً في مصمم التقارير ومحرك الطباعة مع توسيع أبعاد الصناديق لتظل النصوص واضحة وسهلة القراءة.
- **4. طباعة وتوثيق عمر المريض بالشهور والأيام (Patient Age Months & Days):**
  - دعم كامل لأعمار الرضع وحديثي الولادة بالشهور والأيام (`ageMonths`, `ageDays`) في `ageUtils.ts` وحفظها واسترجاعها في قاعدة البيانات.
  - طباعة الأعمار بدقة فائقة باللغتين الإنجليزية والعربية (مثل `5 Months 12 Days` أو `12 Days`) بدلاً من ظهور شرطة فارغة أو حساب صفري.
- **5. التحسس الدقيق للمعدلات الطبيعية وفئات المريض وعزل Bidi (Custom Category Sensing & Bidi Isolation):**
  - تحسس الشرائح التشخيصية المخصصة (مثل `طبيعي: 70 - 140` وشرائح ما قبل السكري والسكري أو الثلث الحملي) واستخراج ملخص حالة المريض السريرية (`patientStateSummary`).
  - حل مشكلة الانقلاب ثنائي الاتجاه (Bidi) عبر عزل النصوص والأرقام بتقنية `unicode-bidi: isolate`، مما يضمن عرض وطباعة `طبيعي: 70 - 140` باتجاهها الصحيح دون أن تنقلب إلى `140 - 70 : طبيعي`.
- **6. الفورمة الفارغة بكامل الترويسة والنموذج المعتمد (Blank Form Full Lab Layout):**
  - إعادة كتابة مسار طباعة الفورمة الفارغة (`/api/templates/blank/print/route.ts`) ليعتمد القالب الرسمي المعتمد للمختبر (من بين 20 قالباً)، شاملاً الترويسة الرقمية الكاملة، وصندوق المريض، وجدول الفحوصات الرسمي، والعلامة المائية، وتذييل التقرير مع التواقيع والأختام.
- **7. الحفظ التلقائي الصامت عند نقر طباعة التقرير (Auto-Save on Print Report Click):**
  - تمكين زر طباعة التقرير فور إدخال اسم المريض والفحوصات، وتنفيذ الحفظ التلقائي الصامت ومزامنة النتائج لحظياً قبل فتح المعاينة دون إظهار أي تنبيه تحذيري يربك سير العمل.
- **8. وضوح وتباين خطوط التنبيهات الحمراء وأشرطة التحذير السريرية (High-Contrast Alert Strips):**
  - حل مشكلة بهتان نصوص التنبيهات الحمراء في شريط القفزة الحادة (`Delta Check Breach`) وشريط العينات المرفوضة (`ISO 15189`) وأشرطة فحص الحدود الحرجة (`Panic`) والتحذيرات في الكتالوج.
  - إضافة متغيرات الثيم السريرية عالية التباين (`--alert-danger-bg`, `--alert-danger-title`, `--alert-danger-text`, `--alert-warning-bg`, `--alert-warning-title`) لضمان قراءة النصوص والتحذيرات بلون داكن وبارز (`#991b1b` / `#b91c1c`) ومقروء بنسبة 100% في الثيم الفاتح والوردي الساطع في الثيم المظلم.
- **الفحوصات وضمان الجودة:**
  - إنشاء حزمة اختبارات تكاملية شاملة (`tests/integration/test_seven_modifications.ts`) واجتياز **18/18 فحصاً بنجاح 100%**.
  - اجتياز جميع الاختبارات الذهبية 6/6 بدون أي انحدار، وفحص الأنواع (0 أخطاء)، وفحص الحدود المعمارية FSD (0 انتهاكات).

## [الإصدار 1.5.5] - 2026-10-16 (تفعيل الثيم المظلم الكامل في الواجهة الرئيسية للاستقبال والتشخيص)
- **دعم الثيم المظلم في الواجهة الرئيسية (`UnifiedWorkspace`):**
  - استبدال كافة الألوان البيضاء والفاتحة الثابتة (`#ffffff`، `#eef2f5`، `#14202b`، `#d9e1e8`) في شريحة الاستقبال الموحدة (`UnifiedWorkspace`، `ReceptionSidebar`، `ReceptionHeader`، `PatientCardPanel`، `CatalogCartPanel`، `ResultsGridPanel`، `UnifiedActionBar`) بمتغيرات الثيم القياسية (`var(--bg-primary)`، `var(--bg-card)`، `var(--bg-input)`، `var(--text-main)`، `var(--text-muted)`، `var(--border-color)`).
  - ضمان التبديل اللحظي والسلس بين الثيم الفاتح والثيم المظلم (`Soft Slate Navy Pro`) في الواجهة الرئيسية تماماً كبقية أقسام البرنامج مع الحفاظ على وضوح مؤشرات الفحوصات (`H ↑` / `L ↓`) والباقات والأنابيب.

## [الإصدار 1.5.4] - 2026-10-16 (تفاعل أنماط الترويسة وتأطير الاسم في المعاينة الحية والفورمة الفارغة بدون خطوط)
- **التفاعل الفوري لأنماط الترويسة وتأطير الاسم في المعاينة والطباعة (Dynamic Header & Name Style Interactivity):**
  - ربط أزرار نمط الترويسة الستة (`regal_box`، `dual_wing`، `gradient_banner`، `minimal_pure`، `compact_strip`، `default`) في مصمم الليجو مباشرة مع مكون المعاينة الحية للورقة A4، بحيث يتغير شكل الترويسة فور النقر على أي نمط.
  - تعميم تفاعل **نمط وتأطير الاسم** (`DEFAULT` كلاسيكي، `BOLD` عريض بارز، `MODERN_BADGE` شارة حديثة، `ELEGANT_BORDER` إطار رسمي) ومحاذاة وحجم ولون الاسم عبر **جميع أنماط الترويسات الستة** في المعاينة الحية (`renderStyledLabName` في `PaperDesignerV2.tsx`) وفي محرك الطباعة (`getLabNameStyleCss` في `PrintHeader.ts`)، وإضافة أزرار سريعة لنمط وتأطير الاسم مباشرة داخل مصمم الليجو في التبويب الأول إلى جانب التبويب الثالث.
  - التحويل التلقائي لنمط الرأس إلى الوضع الرقمي (`DIGITAL`) وتفعيل إظهار اسم المختبر عند اختيار أي نمط ترويسة أو نمط تأطير اسم لضمان ظهور التفاعل فوراً في المعاينة.
  - إعادة بناء ومزامنة حزم المحرك المستقل (`standalone`) وإعادة تشغيل خادم التطبيق على المنفذ `8080` لتنعكس كافة التحديثات فوراً في الواجهة المفتوحة.
- **الفورمة الفارغة القابلة للطباعة بدون خطوط نهائياً (100% Unlined Printable Blank Canvas):**
  - إزالة كافة الخطوط الأفقية والتسطير المنقط وجداول الكتابة اليدوية من مسار طباعة الفورمة الفارغة (`/api/templates/blank/print/route.ts`) وتحويلها إلى كانفاس أبيض نقي ومفتوح مخصص لإرفاق الفحوصات والتقارير أو التوقيع المباشر بدون خطوط.
  - إلغاء التسطير المنقط من حقول بيانات المريض في الفورمة الفارغة.
  - تحديث وضع محاكاة الفورمة الفارغة في `PaperDesignerV2` ليعرض مساحة نقية بدون أي جداول أو خطوط منقطة مع زر مباشر لطباعة الفورمة الفارغة A4 بدون خطوط.
- **التوافقية وفحوصات الانحدار:**
  - اجتياز اختبارات الانحدار الذهبية 6/6 وفحص الأنواع `typecheck` (0 أخطاء) وفحص الحدود المعمارية FSD (0 انتهاكات).

## [الإصدار 1.5.3] - 2026-10-16 (الترتيب السريري الذكي للفحوصات وقائمة الأكثر استخداماً ذاتية التعلم)
- **الترتيب السريري الذكي للفحوصات في صدارة الأقسام (Clinical Prioritization by Importance):**
  - ترتيب الفحوصات الطبية الأساسية والحيوية (وفق القائمة العراقية والدولية للفحوصات الأساسية EDL) لتتصدر تلقائياً واجهة الكتالوج في كل تخصص بمجرد فتح القسم.
  - في قسم الكيمياء الحيوية (Biochemistry): ظهور السكر الصائم (`FBS`)، اليوريا (`UREA`)، السكر التراكمي (`HBA1C`)، الكرياتينين (`CREAT`)، الكولسترول والدهون الثلاثية (`CHOL`, `TG`, `HDL`, `LDL`)، إنزيمات الكبد (`GPT/ALT`, `GOT/AST`)، وحامض اليوريك (`URIC`) في صدارة القائمة مباشرة.
  - تصحيح خوارزمية تصنيف الأقسام السريرية (`normalizeCategory`) لتعطي الأولوية لفحوصات الكيمياء والدهون ووظائف الأعضاء وتمنع تداخلها مع فحوصات أمراض الدم العامة.
  - دعم قاموس المرادفات الطبية (`CODE_ALIASES`) لربط الأكواد البديلة تلقائياً بأولويات الترتيب السريري (`ALT/GPT`، `AST/GOT`، `UREA/BUN`، إلخ).
- **القائمة الذكية ذاتية التعلم للفحوصات الأكثر استخداماً (Auto-Learned Most Used Tests):**
  - إضافة تبويب "الأكثر استخداماً" الذكي مع شارة `تلقائي` مميزة وتوضيح معيار الترتيب السريري.
  - احتساب تكرار طلب الفحوصات الفعلي في المختبر ديناميكياً من واقع قاعدة البيانات وسجل العينات السابق (`/api/tests/route.ts`).
  - التعلم المستمر واللحظي من اختيارات واستخدامات الفني وموظف الاستقبال وحفظها محلياً (`recordTestUsage` و `labryo_test_frequencies`).
  - خوارزمية فرز مزدوجة ومرنة تدمج التكرار الفعلي مع الأهمية السريرية لضمان تصدر الفحوصات الأكثر طلباً للمختبر فوراً بدون أي تكرار للفحوصات.
- **التوافقية والفحوصات:**
  - اجتياز اختبارات الانحدار الذهبية 6/6 واختبارات E2E والـ typecheck (0 أخطاء) وفحص حدود FSD (0 انتهاكات).

## [الإصدار 1.5.2] - 2026-10-16 (معرض الثيمات السريرية الشامل 20 قالباً وباني القوالب بنمط الليجو مع المحاكاة الحية واستخراج ألوان الهوية)
- **معرض القوالب الطبية الجاهزة (20 Clinical Themes Gallery):**
  - إضافة 20 قالباً طبياً سريرياً متكاملاً موزعاً على 6 فئات رئيسية (`ROYAL`، `INTERNATIONAL`، `MODERN`، `COMPACT`، `SPECIALIZED`، `STATIONERY`).
  - تضمين وصف سريري وصورة باليت وتناسق كامل لكل قالب ليناسب كافة أذواق واستخدامات المختبرات بدون أي حاجة لخبرة في التصميم.
- **باني القوالب السريع بنمط قطع الليجو (Modular Lego Section Swapper):**
  - إمكانية التبديل المستقل لأي قسم في ورقة التقرير: شكل الترويسة (Header Style)، نمط صندوق بيانات المريض (Patient Demographics: Grid، Cards، Compact، Classic Box)، نمط جدول النتائج (Table Style: Clean Lines، Zebra، Grid، Compact)، وعلامات التوثيق والأمان (Security & Badges).
- **الاستخراج الذكي لألوان الهوية المخبرية (Smart Brand Color Extractor):**
  - استخراج تلقائي لحظي لألوان الهوية المخبرية من ملف الشعار المرفوع أو الملتقط بالكاميرا باستخدام HTML5 Canvas وتقديم باليت فورية بنقرة واحدة.
  - إضافة 12 باليت طبية متناسقة جاهزة تشمل وضع طابعة الليزر أبيض وأسود 100% لتوفير الأحبار.
- **محاكي الورقة الحية (Interactive A4 Simulation Modes):**
  - إضافة مفتاح تبديل أوضاع المحاكاة أعلى الورقة: `عادي (5 فحوصات)`، `كثيف (25+ فحصاً مع CBC ووظائف الكلى والكبد والدهون)`، و `فورمة فارغة مخططة للكتابة اليدوية`.
  - دعم خلفية الورق المروّس المخصص كصورة بدقة عالية مع ضبط الهوامش بالمليمتر.
- **تطابق محرك الطباعة مع المعاينة 100%:**
  - تحديث `PrintHeader.ts` و `route.ts` مع دعم أنماط `BAGHDAD_ROYAL_DUAL` و `ACADEMIC_HOSPITAL` و `MAYO_EXECUTIVE` وأنماط الجداول `tableStyle`.
  - اجتياز اختبارات الانحدار الذهبية 6/6 بنجاح تام وخلو التقارير من أي نصوص عربية خارج البيانات الحرة، و0 أخطاء في فحص الأنواع وفحص الحدود المعمارية FSD.

## [الإصدار 1.5.1] - 2026-10-15 (حصر باقات التحاليل بالباقات الرسمية الـ 5 ودعم إضافة باقات مخصصة يدوياً)
- **حصر باقات النظام وحذف الباقات الزائدة:**
  - تنظيف قاعدة البيانات `lab.db` ومستودعات البيانات `lab_store.json` و `INITIAL_PANELS` وحصر الباقات في الـ 5 المعتمدة بالصورة: `Lipid` (دهون الدم وصحة القلب)، `Kidney` (وظائف الكلى والأملاح الشاملة)، `Liver` (وظائف الكبد والمرارة الكاملة)، `Diabetes` (متابعة مرضى السكري)، و `Thyroid` (الغدة الدرقية الكاملة).
  - حذف 23 باقة قديمة غير مطابقة وإعادة تنظيم الأكواد والفحوصات لكل باقة لتطابق الفحوصات الفعلية بدقة.
- **إضافة باقات يدوية مخصصة (Custom Diagnostic Packages):**
  - دعم إضافة باقات مخصصة جديدة من اختيار المستخدم عبر زر تفاعلي `+ إضافة باقة` ومودال سريع وسهل مباشرة من شريط باقات شاشة الاستقبال `CatalogCartPanel`.
  - إمكانية تحديد اسم الباقة، تحديد سعرها مع حساب تلقائي لمجموع أسعار الفحوصات، واختيار الفحوصات مع شريط بحث سريع.
  - إظهار الباقات المخصصة الجديدة كأزرار سريعة جنباً إلى جنب مع الباقات الرسمية الـ 5 في شاشة الاستقبال.
  - النقر على أي باقة مخصصة يضيف كافة فحوصاتها إلى السلة فوراً، مع إمكانية حذف الباقة المخصصة بزر حذف سريع عند التمرير.
  - التحديث اللحظي لجميع الباقات عبر `catalogCache` ومزامنتها التلقائية مع قاعدة البيانات.
- **معالجة وحماية الفحوصات من التكرار (Strict Deduplication & Atomic Updates):**
  - حل مشكلة تكرار الفحوصات عند النقر على الباقات المخصصة أو الرسمية: إعادة بناء `applyPanel` و `applyBundle` لتعمل كعمليات ذرية (Atomic Batch) تجمع المعرفات والأكواد الفريدة في Sets قبل الإضافة.
  - تعزيز `addTestToCart` ومحددات الفحوصات بمنع التكرار المزدوج اللحظي داخل دالة التحديث `setSelectedTests((prev) => ...)` لضمان عدم تكرار أي فحص (مثل اليوريا أو غيرها) نهائياً حتى في حال تكرار النقر أو تكرار استدعاء الباقة.
- **الفحوصات الشاملة والتوافقية:**
  - اجتياز اختبارات الانحدار الذهبية 6/6 وفحص الأنواع 0 أخطاء وفحص FSD وحدود المعمارية 0 انتهاكات واختبارات E2E الشاملة 170/170 وبناء Next.js بنجاح تام.

## [الإصدار 1.5.0] - 2026-10-15 (معمارية الاتصال الشبكي الموحدة - السيرفر المركزي وأجهزة PWA العميلة)
- **إعادة بناء قسم الاتصال الشبكي (Centralized LAN & PWA Architecture):**
  - اعتماد السيرفر المركزي كمصدر حقيقة وحيد للبيانات والـ backend دون تخزين دائم على الأجهزة الأخرى.
  - إطلاق محرك البث اللحظي الخفيف `SSE` (`/api/network/events`) مع Ring Buffer لآخر 100 حدث لضمان استئناف التحديثات الفائتة فور إعادة الاتصال عبر `Last-Event-ID`.
  - بث تغييرات السجلات فقط (`SAMPLE`, `PATIENT`, `RESULT`) في أقل من 50ms وتحديث شاشات العمل تلقائياً بدون إعادة تحميل الصفحة.
- **أمان واقتران الأجهزة (Device Pairing Security):**
  - منع أي جهاز شبكي غير مقترن من القراءة أو الكتابة وتوجيهه تلقائياً إلى صفحة الاقتران.
  - توليد رمز اقتران مؤقت (6 أرقام مثل `482-915`) لكل جهاز جديد لاعتماده من شاشة السيرفر بواسطة المدير.
  - إصدار توكن مشفر دائم للجهاز المقترن وحفظه محلياً في `localStorage` مع كوكيز التوثيق.
- **صفحة الربط والتثبيت PWA (`/connect`):**
  - صفحة متجاوبة تتضمن عنوان الخادم المباشر، رمز QR بدقة عالية، زر تثبيت التطبيق PWA، وتحميل اختصار ويندوز المباشر `.url`.
  - أدلة إرشادية مصورة ومبسطة لكل نظام تشغيل (Windows, Android, iOS).
- **واجهة الاتصال الشبكي المتكاملة بـ 4 تبويبات:**
  - `حالة السيرفر`: عرض العنوان، المنفذ `8080`، وقت التشغيل، عدد الأجهزة المتصلة، وتنبيه تثبيت الـ IP من الراوتر، والتشغيل التلقائي مع الويندوز.
  - `ربط جهاز`: رمز الـ QR والرابط المباشر وقائمة طلبات الاقتران المعلقة مع أزرار القبول والرفض.
  - `الأجهزة المتصلة`: جدول تفاعلي للأجهزة المقترنة يعرض الاسم، الـ IP، المنصة، زمن الاستجابة، وحظر وفصل وحذف الجهاز.
  - `التشخيص`: قياس زمن الاستجابة الفعلي بالمللي ثانية، زر اختبار بث حدث تجريبي، وسجل مباشر لأحداث الاتصال والاقتران.
- **حماية ثبات الاتصال (Offline Stability Guard):**
  - هوك `useNetworkSync` مع إعادة اتصال بتأخير تصاعدي وشريط عائم أحمر عند انقطاع الاتصال مع تجميد أزرار التعديل والحفظ لمنع التضارب.
  - اجتياز اختبارات التكامل 10/10 والاختبارات الذهبية 6/6 وفحص الأنواع 0 أخطاء بنجاح تام.

## [الإصدار 1.4.9] - 2026-10-14 (استوديو تصميم الفورمات المرن وقوالب المختبرات الهندية المتطورة)
- **إطلاق معيار المختبرات الهندية التشخيصية الفائقة (Indian Diagnostic Reference Standard):**
  - إضافة قوالب ترويسات سريرية مستوحاة من كبرى المختبرات الهندية المعتمدة (Dr Lal PathLabs & Metropolis Healthcare):
    - `INDIAN_DUAL_WING` (الجناح المزدوج المتطور - ترويسة متناظرة مع ختم الاعتماد المركزي).
    - `METROPOLIS_TEAL` (الميتروبوليس السريري - تدرج فيروزي تخصصي مع خلايا شريطية مدمجة).
    - `REGAL_GOLD_FRAME` (الإطار الزمردي والذهبي الملكي الاستشاري).
    - `MINIMAL_PURE_LINE` (الخط التشخيصي النقي موفر الأحبار).
    - `COMPACT_MICRO_STRIP` (الشريط فائق الكثافة لاستيعاب أكثر من 35 فحصاً بالصفحة).
  - دعم شبكة بيانات المريض السريرية الثلاثية (3-Row Demographics Grid) المتضمنة باركود العينة المرجعي SID والتواريخ الثلاثية (سحب العينة، التسجيل، وإصدار التقرير).
- **أيقونات وشعارات التخصص المخبري السريرية (Lab Emblems & Specialty Icons):**
  - دعم 6 أيقونات تخصصية بدقة متجهات SVG عالية الوضوح: المجهر الطبي (Microscope)، أنابيب الفحص الكيميائي (Test Tubes)، الحمض النووي (DNA Helix)، شارة الاعتماد والجودة (ISO Quality Badge)، قطرة الدم (Blood Drop)، وبدون أيقونة.
  - إمكانية التحكم بموضع ظهور الأيقونة: في زاوية الترويسة، بجوار الشعار الرئيسي، كعلامة مائية بالخلفية، أو في كلا الموضعين.
- **تخصيص الألوان المتقدم وتنسيق الأعمدة والمعدلات:**
  - إضافة التحكم باللون الثانوي واللمسات التزيينية (`secondaryColor`) بجانب اللون الأساسي.
  - توفير 6 باقات ألوان تشخيصية متناسقة جاهزة للتطبيق الفوري بنقرة واحدة.
  - إضافة عمود تقنية وطريقة الفحص (`method`: Method / Technology) إلى خيارات أعمدة جدول الفحوصات `tableColumns` متوافقاً مع معايير الأرشفة العالمية.
  - إضافة شريط الرسم البياني الملون للمعدلات الطبيعية المرئية (`showRangeBar`).
  - التحديث المباشر للمعاينة الحية A4 ومحرك الطباعة `PrintHeader.ts` ومسار الطباعة الرسمي `route.ts`.
  - اجتياز اختبارات الانحدار الذهبية 6/6 بنجاح تام، وفحص الأنواع `typecheck` 0 أخطاء، وفحص الحدود المعمارية `lint:boundaries` 0 انتهاكات.

## [الإصدار 1.4.8] - 2026-10-13 (محطات العمل السريرية التخصصية - فورمات AMH و Total β-HCG المخصصة)
- **محطة عمل فحص هرمون AMH (Anti-Müllerian Hormone / مخزون المبيض):**
  - إنشاء نافذة تفاعلية مخصصة `AmhFormModal` تتيح إدخال نتيجة الفحص، تحديد الأسلوب/الجهاز (VIDAS Autoanalyzer وغيره)، مع مطابقة عمرية تلقائية لمدى الخصوبة وتحديد المؤشرات (H/L/Normal).
  - توفير جدول تفسيري تفصيلي للفئات العمرية (12-17، 18-24، 25-29، 30-34، 35-39، 40-44، وما فوق 45 سنة) متوافق مع معايير الجمعيات الطبية.
- **محطة عمل فحص الحمل الرقمي β-HCG (Total β-HCG Quantitative Assay):**
  - إنشاء نافذة تفاعلية مخصصة `BhcgFormModal` لإدخال القيمة الكمية الرقمية لتركيز هرمون الحمل (mIU/mL).
  - التفسير التلقائي الفوري لأسابيع الحمل منذ آخر دورة شهرية (Weeks since LMP من الأسبوع 3 حتى 40) والتمييز الدقيق بين الحالات غير الحوامل والحوامل مع أزرار سريعة للقيم الشائعة.
- **التكامل الشامل مع كونسول الاستقبال والنتائج والطباعة والواتساب:**
  - تفعيل التعرف التلقائي وأزرار التحرير المخصصة في مساحة العمل الموحدة `UnifiedWorkspace` وشبكة النتائج `results/page.tsx`.
  - مواءمة محرك الطباعة `PrintBody.ts` ومسارات الطباعة والواتساب لإنتاج تقارير إنجليزية حصرية مطابقة 100% للأصل المخبري دون خرق قاعدة (Zero-Arabic Report Rule).
  - اجتياز كافة الفحوصات الذهبية الستة (`test:golden` 6/6) وخلو الكود من أي أخطاء (`typecheck` 0 أخطاء و `lint:boundaries` 0 انتهاكات).

## [الإصدار 1.4.7] - 2026-10-12 (حزمة الإصلاح الشامل - الدفعة الثالثة Batch 3 وإتمام كافة بنود التدقيق التقني)
- **توحيد غلاف التطبيق في التخطيط الجذري (Root Layout AppShell Refactoring):**
  - نقل مكوّن `AppShell` إلى التخطيط العام `apps/web/src/app/layout.tsx` وتجريد الصفحات الـ 14 من التغليف المكرر.
  - استثناء مسارات `/` (الاستقبال المستقل)، `/login`، `/showcase`، و `/verify/*` عبر حارس `hideShell` المدمج.
  - الحفاظ على ثبات مدخلات `GlobalQuickBar` بين التنقلات دون إعادة بناء، واشتراك شريط إشعارات التحديث `UpdateNotificationBanner` مرة واحدة فقط.
- **التدوير التلقائي لمفاتيح الأجهزة وإلغاء الافتراضات المكشوفة (Device API Keys Auto-Rotation & Hardening):**
  - إضافة آلية التدوير التلقائي `ensureDeviceApiKeys` بمفاتيح تشفير آمنة 48 محرفاً (Hex) عبر `crypto.randomBytes(24)` لجميع أجهزة التحليل.
  - إزالة كافة المفاتيح الافتراضية المكشوفة في الكود (`dev_mindray_bc5000_live`, `dev_roche_cobas311_live`, `dev_biolyte_2000_live`).
  - دعم تمرير `?deviceId=` في مسار تنزيل كود الوكيل `/api/devices/agent-code` لغرس المفتاح المشفر الخاص بكل جهاز ديناميكياً.
  - إيقاف الـ fallback النصي في `lis-agent.js` و `deviceBridgeService.js` والاعتماد الحصري على المفاتيح المولدة و `process.env.DEVICE_API_KEY`.
- **تحديث ومزامنة المحرك المستقل لسطح المكتب (Desktop Standalone Engine Sync & Sanitization):**
  - تنظيف وتصحيح مسارات المزامنة في `tools/sync-engine-standalone.js` وإزالة المسارات الزائدة لتفادي أخطاء النسخ الذاتي.
  - إعادة بناء حزمة الإنتاج `npm run build:web` بنجاح كامل لجميع المسارات الـ 46 وتوليد المخرجات المستقلة.
  - مزامنة كافة أصول ومخرجات الخادم `engine/standalone` وتحديث حزمة `win-unpacked` لتطابق أحدث كود للواجهة والخادم.
  - اجتياز التحقق الشامل `npm run verify` بنجاح 100%.
- **معالجة التقريب المالي بالدينار العراقي (Financial Integer Rounding):**
  - إلزام تقريب كافة الحسابات المالية (الإجمالي، الخصم، الصافي، المدفوع، المتبقي، ومبالغ الدفع المباشر) إلى أعداد صحيحة عبر `Math.round()` في `apps/server/src/routes/samples.ts` و `apps/web/src/lib/serverStore.ts` لمنع الكسور غير المعمول بها في الدينار العراقي.
- **إدارة مساحة التخزين وصيانة النسخ الاحتياطية (Storage & Backup Hygiene):**
  - تضمين دالة التنظيف الآلي للقطات الاحتياطية `pruneBackupSnapshots(15)` للاحتفاظ بأحدث 15 لقطة دورية فقط وحذف الملفات الزائدة والمخلفات التالفة آلياً لحماية قرص التخزين من الامتلاء.
- **تعريب متكامل للواجهات وتصحيح الاتجاه (UI/UX Arabic Localization & RTL):**
  - تعريب كامل لترويسة الاستقبال السريري `ReceptionHeader.tsx` وإزالة نصوص الإنجليزية وتصحيح اتجاه القراءة إلى اليمين (RTL).
  - تعريب رسائل استجابات الخطأ 404 في واجهة التحقق الرقمي `apps/web/src/app/api/verify/[id]/route.ts`.
  - تصحيح مصطلحات الجنس وتفاصيل الانتظار في شاشات العينات والنتائج.
- **تحسين أداء المتصفح وضبط الاقتراع (Optimized Polling & Resource Consumption):**
  - تمديد فترة التحديث الدوري (Polling interval) من 4 ثوانٍ إلى 15 ثانية في شاشات العينات والنتائج لمنع الضغط غير المبرر على الخادم وتوفير استهلاك الذاكرة.
- **حماية وتتبع السندات المالية (Audit Traceability for Financial Ledgers):**
  - إضافة تسجيل صريح في جدول الرقابة والتدقيق `auditLog` داخل المعاملة المحاسبية عند حذف المصروفات أو السندات المالية في `expenses.ts` و `financials.ts` لمنع ثقب التسلسل الدفتري.
- **تحديث التوثيق الهندسي وحزمة الفحوصات:**
  - تحديث أدلة `README.md` للأجهزة والعينات وربطها بالوحدات النشطة الحقيقية.
  - اجتياز شامل لكافة الفحوصات الذهبية (6/6) واختبارات E2E الطبية (170/170) وصفر أخطاء Typecheck وLint.

## [الإصدار 1.4.6] - 2026-10-11 (حزمة الإصلاح الأمني والمعماري - الدفعة الثانية Batch 2)
- **استقرار بيئة سطح المكتب ومحرك Electron:**
  - تأمين مسار إقلاع السيرفر المستقل `standalone` بفحص صريح يمنع الانهيار بخطأ `TypeError` ويفعل مسارات الـ fallback التلقائية بنجاح.
  - تعزيز فحص جاهزية الخادم المحلي بالتحقق من استجابة `/ready` وهوية تطبيق Labryo.
  - إيقاف سباق العمليات في إعادة تشغيل المحرك لمنع إغلاق الخادم الجديد بعد إطلاقه.
  - قفل أدوات المطورين `DevTools` واختصار F12 في بيئة الإنتاج والتوزيعات المجمعة.
- **تحسين أداء الواجهة وتقليل استهلاك الموارد:**
  - تحرير مسار الانتقال بين الصفحات بإلغاء استدعاء فحص الترخيص المتكرر في `TrialLockGuard.tsx` واستبداله بفحص دوري ذكي ومجدول كل 5 دقائق.
  - تثبيت وميمزة سياق المختبر `LabContext` باستخدام `useMemo` لمنع إعادة تصيير شجرة المكونات بلا داعٍ.
- **استمرارية خدمة واتساب والأجهزة والتحديثات:**
  - تطبيق التراجع الأسي (Exponential Backoff) في إعادة اتصال واتساب بسقف 30 ثانية وتصفير العداد فور نجاح الاتصال.
  - مطابقة إعدادات الأجهزة المخبرية `devicePresets.ts` ووكيل الربط `lis-agent.js` مع الـ 150 فحصاً المعتمدة في الكتالوج الموحد.
  - تأمين مسار التحميل اليدوي للتحديثات في `updateService.js` بفحص نمطي صارم لإصدارات Semver.

## [الإصدار 1.4.5] - 2026-10-11 (حزمة الإصلاح الأمني والمعماري - الدفعة الأولى Batch 1)
- **الأمان وحماية مسارات النسخ الاحتياطي:**
  - إنشاء `apps/web/src/middleware.ts` ووحدة `apps/web/src/lib/backupSecurity.ts` لحظر وصول أي طلب من خارج الـ Loopback (`127.0.0.1` / `::1`) إلى مسارات النسخ الاحتياطي الحساسة `/api/backup/*`.
  - معالجة ثغرة `origin === ''` وثغرة تزوير `Host` في مسار الاسترجاع `restore` وتأمين مسار التصدير `export`.
- **سلامة بيانات الأجهزة المخبرية وحظر المحاكاة بالإنتاج:**
  - حظر مسار محاكاة الأجهزة `/api/devices/[id]/test-simulate` في بيئة الإنتاج برمز `403 Forbidden` لإلزام الربط الفيزيائي الحقيقي.
  - إزالة التجاوزات التلقائية (`default` و `auto`) في دالة `processDeviceIngest` وإلزام مطابقة مفتاح الـ API الحقيقي للجهاز لمنع حقن نتائج عشوائية.
- **توحيد المخططات وحماية الكتالوج من التراجع:**
  - توحيد مخططي `Prisma` بنسبة 100% بين `apps/web` و `apps/server` (إرجاع `tubeType` و `crystals` وقيد التفرد `@@unique([sampleId, testId])`).
  - حذف الملف الصفري غير المستخدم `apps/web/prisma/lab.db` (0 بايت).
  - إضافة حماية صارمة في `seed.ts` و `serverStore.ts` تمنع الكتابة فوق الكتالوج إذا كان عدد الفحوصات النشطة المعتمدة $\ge 140$.
- **الأرشفة الآمنة ومنع الحذف التدميري:**
  - حفظ لقطة متكاملة `sampleSnapshot` لكامل بيانات العينة (المالية، السريرية، المريض، الطبيب) عند الأرشفة مع استحداث مسار الاستعادة `POST /archive/restore/:id`.
  - منع حذف الأطباء المرتبطين بعينات وفحوصات في النظام لحماية السجلات المالية والتاريخية للمختبر.

- **خدمة الجسر الآلي للأجهزة المخبرية (Automated Desktop Device Bridge Daemon):**
  - إنشاء وتضمين خدمة الجسر الخلفية `apps/desktop/services/deviceBridgeService.js` المدمجة مباشرة في دورة حياة تطبيق سطح المكتب (`apps/desktop/main.js`).
  - فتح الاستماع على كافة واجهات الشبكة `0.0.0.0:5000` لتمكين أجهزة التحليل الطبية المتصلة عبر شبكة الـ LAN (مثل أجهزة Mindray و Sysmex و Cobas) من الاتصال المباشر دون وسيط خارجي.
  - دعم المعالجة الصارمة لبروتوكولات `ASTM E1381/E1394` و `HL7 v2 MLLP` مع التحقق الدقيق من الـ `Checksum` والرد التلقائي بـ `ACK` ورفض الفريمات المشوهة بـ `NAK` (0x15).
  - ترحيل تلقائي فوري للنتائج السليمة إلى محرك الويب المكتبي الداخلي `/api/devices/ingest`، مع المطابقة التلقائية لرقم العينة والباركود وتنزيل النتائج مباشرة وحفظها بحالة `APPLIED` وتحديث حالة العينة فوراً إلى `READY`.
  - اجتياز شامل لحزمة الاختبارات التكاملية لربط الأجهزة، وفحص المتصفح الحي (Puppeteer)، وحزم الـ Golden Tests الستة بنسبة 100%.

## [الإصدار 1.4.3] - 2026-10-10 (تسريع إقلاع البرنامج الفوري وظهور الواجهة خلال أقل من ثانيتين)
- **محرك الإقلاع الفوري وغلاف التحميل المباشر (Instant Startup App Shell):**
  - إظهار النافذة الرئيسية فوراً بحجمها الكامل وغلافها التحميلي المتناسق في أقل من **280ms** من نقر الأيقونة، ثم الانتقال السلس إلى الواجهة الرئيسية فور استجابة نقطة الجاهزية السريعة `/ready`.
  - كاش ختم الترخيص التشفيري الآمن (`HMAC-SHA256 HWID Seal`) في `.hwid_seal.json` لتقليص زمن فحص الترخيص من **520ms** إلى **0.15ms** مع الحفاظ على الأمان والتشفير 100%.
  - تخطي استعلامات ترحيل قاعدة البيانات المتكررة عبر فحص `PRAGMA user_version >= 142` في **0.05ms**.
  - تأجيل الخدمات الثقيلة (مقابس Baileys واتساب، بث mDNS، وتحمية متصفح Puppeteer في الخلفية) إلى ما بعد الإقلاع لتحرير مسار التشغيل الحرج.
  - استبدال استيراد خطوط Google Fonts برزمة خطوط النظام المحلية وتفعيل التحميل الكسول (`next/dynamic`) للمودالات الثقيلة.
  - فحص واعتماد كافة الميزات السريرية (170/170 E2E و 6/6 Golden tests) وتوثيق الشاشات الـ 11 عبر Puppeteer دون أي تراجع.

## [الإصدار 1.4.2] - 2026-10-09 (إصلاح ظهور الفحوصات والنتائج بالطباعة الرسمية وأزرار الفورمات التخصصية التفاعلية)
- **إصلاح تقارير الطباعة الرسمية (Print Reports Fix):**
  - حل مشكلة اختفاء الفحوصات والنتائج السريرية في التقرير الطبي المطبوع (`No tests recorded for this sample.`) عبر دعم استلام مصفوفة المعرفات النصية في دالة `addSample` بخادم النظام ومزامنة `testIds` تلقائياً مع نقطة نهاية تحديث النتائج `/api/samples/[id]/results`.
  - التحقق من ظهور كافة التحاليل العامة والتخصصية والنتائج والأعلام بدقة في صفحة الطباعة الرسمية.
- **أزرار تفاعلية للفورمات التخصصية في شبكة النتائج (Specialized Workstation Buttons):**
  - استبدال حقل الإدخال النصي العادي في عمود النتيجة `Result` بزر تفاعلي مباشر للفحوصات التخصصية (الإدرار `GUE`، الخروج `GSE`، صورة الدم `CBC`، والسائل المنوي `SFA`).
  - عرض حالة الفحص بوضوح: زر `[ 📋 ملء الفورمة ]` باللون التركوازي عند عدم الإدخال، وزر `[ ✔ مكتمل (تعديل) ]` الأخضر عند اكتمال البيانات لسهولة التعديل.
  - دعم التعرف الشامل على كافة التسميات والصيغ الطبية بالإنجليزية والعربية (إدرار، ادرار، بول، خروج، براز، غائط، صورة دم، تعداد دم، سائل منوي).
  - إزالة الصف الفرعي المكرر وتوحيد عرض شبكة النتائج بتنسيق طبي احترافي عالي الدقة.

## [الإصدار 1.4.1] - 2026-10-09 (إعادة بناء شاشة الاستقبال الموحدة 1:1 مع موكاب التصميم ودعم الثيم الليلي)
- **شاشة الاستقبال السريرية المعتمدة (Reception Redesign):**
  - مطابقة هيكلية وبصرية 1:1 مع صور الموكاب المرجعية المعتمدة (`labryo-reception-rtl-1-working.png` و `labryo-reception-rtl-2-empty.png`).
  - شريط الأقسام السبعة الثابت على الحافة اليمنى (`ReceptionSidebar`) مع مؤشر التحديد (Teal bar) وزر التبديل للثيم الليلي (`Dark mode`).
  - هيكلة اللوحات الثلاث بالاتجاه الطبيعي RTL:
    1. لوحة المريض (~312px) مع إدخال ثلاثي للعمر (سنة / شهر / يوم)، وإلزامية تحديد الجنس لربط المدى الطبيعي، والإضافة السريعة للطبيب المحيل، والتجميع السريري لأنابيب السحب.
    2. لوحة الكتالوج مع شريط البحث واختصار `/`، وصف الباقات السريعة (Profiles)، وسكة التصنيفات (Category rail) مع عدادات الفحوصات وترتيب الأكثر استخداماً.
    3. لوحة النتائج السريرية (~588px تتمدد وتتقلص إلى شريط 68px عند عدم وجود فحوصات) مع 4 أعمدة حصراً (`Test`, `Result`, `Unit`, `Reference range`).
  - توحيد دالة احتساب المدى ومؤشرات `H ↑` و `L ↓` عبر كافة مستويات النظام (الشاشة، التقرير المطبوع، والواتساب).
  - عزل الأرقام والأسعار والمديات ووحدات القياس بـ `LTR bidi isolation` لمنع تشوه القراءات الطبية.
  - شريط الإجراءات السفلي مع اختصارات F1/F2/F8/F9/F10 وإلغاء الخصم كلياً.
- **إصلاح خطأ انهيار React ومعالجة محاذاة التصميم (Reception Patch):**
  - حل خطأ `Minified React error #310` (Hook ordering violation) في `ResultsGridPanel.tsx` بنقل استدعاء `useMemo` قبل الشرط المسبق لتجنب استدعاء الهوكس الشرطي عند إضافة التحاليل.
  - تثبيت ميزانية العرض الصارم لبطاقة المريض `PatientCardPanel` (312px) لمنع تمددها وضغط مساحة كتالوج التحاليل.
  - تصحيح اتجاه النصوص ثنائية الاتجاه (Bidi) في عناصر الكتالوج وسلة الفحوصات وشريط الإجمالي لمنع انقلاب النقطتين واقتطاع أسماء الفحوصات الإنجليزية من بدايتها.
  - مزامنة كافة مسارات محرك تشغيل سطح المكتب المستقل وتشغيل المعاينة الحية بنجاح.

## [الإصدار 1.4.0] - 2026-10-07 (تطوير شاشة الاستقبال الموحدة والتنظيم السريري الشامل)
- **شاشة الاستقبال والكونسول السريري الموحد (Unified Workspace):**
  - إعادة توزيع الأعمدة الثلاثية لتناسب بيئة العمل (تسجيل المريض باليمين، الكتالوج والسلة بالوسط، وشبكة النتائج باليسار).
  - تعريب واجهة إدخال المريض والإعدادات وأزرار الإجراءات السريعة بالكامل لتسهيل العمل اليومي لموظفي الاستقبال.
  - إبقاء أسماء الفحوصات الطبية بالإنجليزية حصراً في الكتالوج وشبكة النتائج والطباعة لمنع رؤية المريض لأي نصوص عربية في النتائج عدا اسمه.
  - تكامل النماذج التخصصية (GUE, GSE, CBC, SFA) بأزرار وصول مباشر مع الفتح التلقائي عند اختيار التحليل.
  - إضافة القائمة الجانبية السريعة (Modules Drawer) بكافة أقسام المنظومة العشرة في أقصى اليمين.
  - إلغاء الواجهة القديمة وحذف نظام الخصم بصرياً وبرمجياً واستغلال المساحة المتاحة لتكبير عناصر الواجهة.

## [غير مُصدَر] - 2026-10-06 (تحول سطح-مكتب فقط + تحكم واتساب)
- **إكمال التحول 100%:**
  - حذف صفحة `pairing` وإزالة بطاقة `LAN` من الإعدادات، وتوحيد `QR` على `127.0.0.1:8080` عند غياب النطاق المخصص.
  - إزالة عنصر `Tray` الشبكي وتبييض `print-document` على `127.0.0.1:8080` فقط.
  - تشديد `backup/restore`: رفض غير المحلي + حد `50MB`.
  - تقييد `TCP` الأجهزة (`5000` و `agent 5100`) على `127.0.0.1` وتعطيل `mDNS` افتراضياً (`LABRYO_ENABLE_MDNS=1` للتفعيل).
- **حذف النشر السحابي:** حذف `vercel.json` و `netlify.toml` و `render.yaml` و `Dockerfile` نهائياً (بناء `Electron NSIS` فقط).
- **تقييد الربط محلياً:** `HOSTNAME` في `apps/desktop/main.js` و `apps/server/src/index.ts` أصبح `127.0.0.1` بدل `0.0.0.0`، وتوحيد كل عناوين الديسكتوب على `http://127.0.0.1:8080`.
- **مفتاح الإرسال التلقائي:** إضافة `whatsappAutoSendEnabled (افتراضي false)` و `autoUpdateEnabled (افتراضي true)` في `LabSettings` و `LabProfile`، وبوابة `403` في `/api/whatsapp/send-result` عند التعطيل، مع بطاقة تحكم في تبويب `NETWORK` بالإعدادات. رابط `wa.me + PDF` يعمل دائماً.
- **إبقاء التحديث التلقائي:** فحص `30s` وكل `4h` عبر `GitHub Releases` يبقى مفعلاً افتراضياً وقابلاً للإيقاف من نفس البطاقة.

## [الإصدار 1.3.1] - 2026-10-06 (تحديث استقرار الكتالوج وتكامل مسارات النتائج والتحديث التلقائي)
- **إصلاح مسارات الكتالوج والفحوصات في حزم التثبيت الرسمية:**
  - معالجة السبب الجذري لخطأ 500 في حزم سطح المكتب، واسترجاع مسارات `/api/tests` و `/api/samples/[id]/tests` في حزمة التثبيت بحذف الفلتر المستبعد غير المقصود.
  - تعزيز مسارات الفحوصات والكتالوج بـ `export const dynamic = 'force-dynamic'` لمنع التخزين المؤقت العقيم.
- **منع تكرار التحاليل لنفس العينة:**
  - إضافة فحص استباقي في الواجهة وفي مسار API لمنع اختيار أو حفظ نفس الفحص مرتين لنفس العينة مع إرجاع كود 409 برسالة عربية واضحة.
  - تطبيق قيد التفرّد الصارم `@@unique([sampleId, testId])` على مستوى SQLite.
- **إصلاح وأمان حذف التحليل في إدخال النتائج:**
  - حذف التحليل ونتائجه المرتبطة داخل معاملة ذرية Transaction وتحديث إجمالي الفاتورة آلياً، مع تأكيد واضح للمستخدم وتحديث القائمة فورياً.
- **حقل العمر السريري متعدد الوحدات:**
  - تحسين إدخال العمر بوحدات (سنة / شهر / يوم) مع حساب المديات السريرية المرجعية بدقة متناهية للأطفال والبالغين.
- **تحسينات الحزم وتطهير قاعدة البيانات وتخفيض البصمة التخزينية (Phases 0-2):**
  - إنشاء أداة قياس البصمة التخزينية `tools/measure-footprint.js` لتوليد تقارير هيكلية دقيقة لحجم المحرك والمكتبات.
  - تطبيق آلية تطهير قواعد البيانات الآلية (Clean Seed Sanitization) مع فحوصات صارمة تضمن خلو بيانات العميل الجديد من أي مرضى أو عينات أو تراخيص سابقة مع الحفاظ على الكتالوج كاملاً.
  - تقليم حزم محرك الديسكتوب واستبعاد ثنائيات لينكس وحزم `@prisma/engines` ومكتبات التطوير مما خفّض حجم المحرك بنسبة 55.5% (توفير 177 MB).
  - تفعيل بوابة فحص الدخان الآلية (Automated Smoke Test Gate) على المنفذ 8198 للتحقق من استجابة `/health` و `/api/tests` بنسبة 100% قبل الشروع في التجميع.
- **تفعيل التحديث التلقائي الشامل:**
  - ترقية رقم الإصدار إلى `1.3.1` لتمكين التحديث الصامت والتلقائي لجميع مستخدمي المنظومة دون الحاجة لأي تدخل يدوي.

## [غير مُصدَر] - 2026-10-02 (تجميع الفحوصات حسب الاختصاص + التحكم بالشعار)
- **التجميع حسب الاختصاص (اختياري):** دالة نقية `groupTests` في `packages/domain/src/grouping.ts` (اختصاص ← مجموعة ← فحص) تُستخدم في استقبال العينات وإدخال النتائج والتقرير المطبوع، وتُفعَّل من خيار جديد تحت "تجميع الفحوصات حسب الفئة" في المصمم. الافتراضي `category` يعطي مخرجات مطابقة تماماً للسابق.
- **التحكم بالشعار (اختياري):** مكوّن `LogoSettingsControl` (العرض بالمم، المحاذاة، الإزاحة X/Y، إعادة للوضع التلقائي) مع معاينة حية، وتطبيقه في `PrintHeader.ts`. القيم `null` تعني الشكل السابق تماماً.
- مزامنة `apps/web/prisma/schema.prisma` مع حقول الاختصاص/المجموعة/الشعار (إضافية وقابلة للإفراغ).

## [الإصدار 1.2.4] - 2026-10-01 (مجموعة التحسينات الخمسة المنسقة)

### 1. مؤشرات الارتفاع والانخفاض في الشاشة والتقرير المطبوع (High/Low Indicators)
- **الإصلاح والتنفيذ:**
  - إنشاء محرك موحد نقي `classifyResultRange` في `packages/domain/src/rangeClassification.ts` وتطبيقه على شاشة إدخال النتائج وقالب الطباعة لضمان التطابق التام.
  - إظهار مؤشرات `High/Low` بالأسهم (`↑` / `↓`) والألوان الطبية المعتمدة والخط العريض (`bold`) في التقرير المطبوع وعلى الشاشة.
  - تطبيق المؤشرات على الفحوصات الفردية، قيم باقة الدهون المحسوبة (`LDL`, `VLDL`, `Non-HDL`, `Ratios`)، وعمود النتائج السابقة (`Previous`).
  - عزل النتائج النوعية والفحوصات عديمة المديات عن التنبيهات.

### 2. إدخال العمر المتعدد بالسنوات والشهور والأيام ومطابقة المواليد (Multi-Unit Clinical Age)
- **الإصلاح والتنفيذ:**
  - استبدال حقل العمر الفردي بمكون تفاعلي مستقر `ClinicalAgeInput` يتيح إدخال السنوات، الشهور، والأيام بالتوازي أو اختيار تاريخ الميلاد `DOB`.
  - تطبيع تاريخ الميلاد بدقة وتخزين `birthDate` و `birthDateEstimated` مع بقاء حقل العمر القديم كما هو دون أي مساس ببيانات المرضى القدامى.
  - دعم مطابقة المديات المرجعية بدقة اليوم والشهر للأطفال وحديثي الولادة (`newborn ranges`).
  - توحيد صيغة العرض السريرية المختصرة في كافة الشاشات والتقارير (`12 D`, `5 M`, `3 Y 2 M`, `45 Y`).

### 3. ثبات أزرار الحفظ في المديات المرجعية المتعددة (Sticky Actions & Multi-Ranges)
- **الإصلاح والتنفيذ:**
  - تثبيت ذيل النموذج (`Sticky Footer`) لشاشة إضافة وتعديل الفحوصات في الكتالوج لضمان بقاء زري "حفظ" و"إلغاء" ظاهرين دائماً في كافة درجات الدقة ومقاييس التكبير (125% و 150%) وفي نمط RTL.
  - حفظ الفحص وجميع مدياته دفعة واحدة في مسودة موحدة بدلاً من حفظ الأسطر الفردية عشوائياً.
  - إضافة مؤشر التغييرات غير المحفوظة، التحذير عند الإغلاق دون حفظ، ودعم اختصار `Ctrl+S`.

### 4. إدارة الأطباء المحيلين ومكون الاختيار المستقل (Referring Doctors Management)
- **الإصلاح والتنفيذ:**
  - إنشاء شاشة مخصصة لإدارة الأطباء المحيلين في `/doctors` مع البحث، التفعيل والتعطيل (`isActive`)، ومنع الحذف النهائي للطبيب المرتبط بعينات سابقة.
  - بناء مكون مستقل `ReferringDoctorSelect` من نوع Typeahead Combobox مع إمكانية إضافة طبيب فوري.
  - ترحيل وتطبيع أسماء الأطباء النصية الحرة السابقة إلى سجلات رسمية دون تكرار.

### 5. التقرير الطبي المطبوع بالإنجليزية بالكامل وباتجاه LTR (All-English Clinical Report)
- **الإصلاح والتنفيذ:**
  - تحويل قالب التقرير الطبي المطبوع ليعتمد اتجاه `LTR` واللغة الإنجليزية في كافة العناوين، الجداول، التصنيفات، الوحدات، النتائج النوعية، وتذييل التقرير.
  - اعتماد الأسماء الإنجليزية للفحوصات دائماً مع استخدام كود التحليل كبديل احتياطي ومنع ظهور النصوص العربية في ترويسات الفحوصات.
  - الحفاظ على البيانات الحرة المدخلة من المختبر (اسم المريض، اسم الطبيب، اسم وترويسة المختبر، الملاحظات) كما أُدخلت نصياً.

## [غير مُصدَر] - 2026-10-01 (refactor/structure)
- **التحاليل المكررة:** دمج 5 مجموعات مكررة (Hb, Mg, CK-MB, Progesterone, Free PSA) وحذف 4 سجلات تجريبية بلا مراجع، مع سكريبت تراجع `tools/undo_merge_20261001.json`. البذور أصبحت `upsert` بمفاتيح ثابتة، وأضيف رفض 409 للأسماء المكررة، وتحذير في واجهة الكتالوج، وفحص عند الإقلاع.
- **الهيكلة:** نقل الكتالوج إلى `packages/data` والحسابات السريرية إلى `packages/domain` (مع إعادة تصدير في المسارات القديمة). إنشاء هياكل `forms`, `design`, `reports`, `messaging`.
- **الحجم:** إيقاف source maps في الإنتاج، ضغط أقصى للمثبت، استبعاد ملفات غير لازمة.
- لا تغيير على الميزات أو البيانات أو الإعدادات أو قوالب الطباعة.

## [الإصدار 1.2.3] - 2026-10-01

### 1. إصلاح جذري لمؤشر الكتابة والتركيز (Input Focus & Caret Stability)
- **المشكلة السابقة:** في نموذج تحليل الإدرار (`UrineFormModal`) ونماذج الخروج والسائل المنوي، كان حقلا الإدخال الحر "Pus" و "RBC" يفقدان مؤشر الكتابة (`caret/focus loss`) بعد كل نقرة مفتاح أو مسح بسبب إعادة إنشاء مكونات `PillSelector` داخل جسم دالة التصيير (`render body`) مما يسبب `remount` مستمر لعقدة الـ DOM.
- **الإصلاح والتغييرات:**
  - رفع (`hoist`) تعريف كافة مكونات الإدخال والاختيار السريري (`PillSelector`, `CrystalSelectorRow`, `StoolElementRow`) إلى نطاق الموديول المستقل (`module scope`) لضمان هوية مرجعية مستقرة (`stable component identity`) وبقاء نفس عقدة الـ DOM أثناء الكتابة المستمرة مع تسجيل 0 عمليات unmount.
  - ضبط استبدال النص التلقائي ("full slide" 🠚 "Full Field") ليعمل حصرياً عند مغادرة الحقل (`onBlur`) أو الحفظ، ومنع أي تعديل على النص أثناء الكتابة المستمرة في `onChange`.
  - تطبيق واجتياز اختبار قبول مؤتمت صارم (`tests/urine_pus_rbc_focus.test.ts`) لثبات الـ DOM ومؤشر التركيز واستمرار المسح بالـ Backspace.

### 2. استقرار منظومة النماذج السريرية وتحديث محرك الفحوصات
- ضمان ثبات المديات المرجعية، الكتالوج، وإعدادات مصمم التقارير المطبوعة (`PaperDesignerV2`) بنسبة 100% دون أي انحدار.

---

## [الإصدار 1.2.1] - 2026-09-30

### 1. استعادة كتالوج التحاليل الطبية وحماية البيانات (Data Recovery & Integrity)
- **المشكلة السابقة:** انخفاض عدد التحاليل في الكتالوج من 142 إلى 72 تحليلاً بعد آخر ترقية بسبب استرجاع لقطة احتياطية قديمة عشوائياً بواسطة دالة `loadStoreFromFile`، وتضمن كود التهيئة القديم لدوال `deleteMany()` و `seed` تحوي 85 تحليلاً فقط.
- **الإصلاح والتغييرات:**
  - تم استرجاع كافة التحاليل الـ 70 المفقودة باستخدام سكربت دمج idempotent موثوق (`tools/restore_catalog_idempotent.js`) ارتفع بموجبه عدد الفحوصات الطبية إلى **145 تحليلاً نشطاً وفريداً** في كل من SQLite و JSON.
  - إزالة كافة استدعاءات `deleteMany()` التدميرية من ملف التهيئة `apps/server/prisma/seed.ts`.
  - تحويل منطق التهيئة (`seed.ts`) إلى منطق "أضف إن لم يوجد فقط" (`insert-if-missing` / `upsert`) مع قفل صارم يمنع لمس أو إعادة توليد بيانات المرضى والعينات إذا كانت قاعدة البيانات تحتوي على سجلات مسبقة.
  - إضافة صمام أمان هيكلي في `apps/web/src/lib/serverStore.ts` يمنع استرجاع أي نسخة احتياطية أو لقطة تحوي أقل من 140 تحليلاً.
  - حماية التزامن مع SQLite بحيث لا يتم تخفيض عدد التحاليل في الذاكرة نهائياً في حال وجود قاعدة بيانات مجتزأة.

### 2. إعادة قسم التحديثات وإصلاح ظهوره (Settings Version & Updates Section)
- **المشكلة السابقة:** اختفاء قسم التحديثات من صفحة الإعدادات في بيئة المتصفح / خدمة الويندوز / الشبكة المحلية بسبب تقييد العرض بشرط `updaterState` الذي يعتمد حصرياً على واجهة `electronDesktop` غير المعرّفة خارج تطبيق الديسكتوب.
- **الإصلاح والتغييرات:**
  - تحديث `apps/web/src/app/settings/page.tsx` لتهيئة حالة التحديثات تلقائياً عبر استدعاء `/api/version/check` عند العمل في بيئة المتصفح أو الشبكة المحلية.
  - إظهار بطاقة حالة الإصدار دائماً وبشكل لائق مع تمييز دقيق بين حالة "النظام محدث ومستقر 100%" (شعار أخضر) وحالة "يتوفر تحديث جديد" (شعار أزرق مع ملاحظات الإصدار ورابط التحميل المباشر).
  - إتاحة زر "فحص التحديثات الآن (Check for Updates)" وإمكانية التحديث التلقائي في الديسكتوب أو التنزيل المباشر لحزم التحديث في بيئة الويب.

### 3. إصلاح محرك البحث والتطبيع العربي (Instant Search & Arabic Normalization)
- **المشكلة السابقة:**
  - عدم ظهور التحاليل الجديدة أو المعدلة فوراً عند البحث.
  - حرمان البحث في واجهة الاستقبال (`apps/web/src/app/page.tsx`) من حقل الاسم العربي (`arabicName`).
  - عدم وجود تطبيع للأحرف العربية (الهمزات أ/إ/آ، التاء المربوطة والهاء ة/ه، الياء والألف المقصورة ي/ى، وعلامات التشكيل).
  - بقاء كاش المتصفح لمدة 60 ثانية دون إبطال فوري عند الإضافة أو التعديل.
- **الإصلاح والتغييرات:**
  - تطبيق دالة تطبيع النص العربي `cleanArabic` في كل من واجهة الاستقبال (`page.tsx`) وصفحة كتالوج الفحوصات (`catalog/page.tsx`).
  - تضمين حقول الاسم العلمي الإنجليزي (`name`)، الاسم العربي (`arabicName`)، كود واختصار التحليل (`code`)، والتصنيف السريري (`category`) في فلتر البحث.
  - ترقية `apps/web/src/lib/catalogCache.ts` بإضافة دالة `invalidate()` الفورية وإضافة مستمع لأحداث التخزين المحلي (`storage event listener`) للمزامنة اللحظية بين النوافذ والتبويبات، وإعادة الإنعاش التلقائي عند التركيز على النافذة (`focus`).
  - التأكد من أن تعديل أو إضافة أي تحليل يظهر في شريط البحث خلال أجزاء من الثانية دون الحاجة لإعادة تشغيل البرنامج.

### 4. حماية وتأمين مسار البيانات (Data & App Decoupling)
- ضبط آليات استكشاف قاعدة البيانات في `apps/web/src/lib/prisma.ts` و `serverStore.ts` لتعطي الأولوية القصوى لمجلد البيانات المستقل الخارجي (`%APPDATA%/@lab-manager/desktop/data` و `ProgramData/Labryo/data`) مما يضمن بقاء كافة قواعد بيانات المرضى والنتائج والديون معزولة تماماً عن ملفات البرنامج والترقيات المستقبلية.

---

## سجل الاختبارات والتحقق
- تم تشغيل حزمة اختبارات الانحدار الكاملة (`tools/regression_tests.js`) وتأكيد نجاح 100% من الاختبارات:
  - التحاليل النشطة: 145 تحليلاً (أكبر من الحد الأدنى 142).
  - البحث بالاسم العربي، الإنجليزي، الكود، والتطبيع: ناجح بالكامل.
  - الإضافة الفورية والتعديل المباشر: ناجح بالكامل.
  - سلامة كافة الجداول السريرية والمالية (المرضى، العينات، النتائج، الأجهزة، الديون): سليمة 100% ودون أي فقدان.

