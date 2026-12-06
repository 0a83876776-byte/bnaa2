# Universal Blueprint Builder System (Giant Warden Edition)

نظام عالمي مطوّر مبني على محرك **HoloPrint 1.2.5** لتحويل مود **THE GIANT WARDEN** من بناء واحد ثابت إلى **مكتبة بناءات مفتوحة قابلة للتوسع** لـ **Minecraft Bedrock Edition**، مع تطبيق ويب تفاعلي ثلاثي الأبعاد وأداة استيراد تدعم صيغ البناء الشائعة.

---

## المحتويات والتسليمات (Deliverables)

| الملف / المجلد | الوصف |
|---|---|
| `THE_GIANT_WARDEN_UNIVERSAL.mcpack` | حزمة الموارد المطورة (Universal HoloPrint Resource Pack) وتضم جميع البناءات مع الحفاظ الكامل على **THE GIANT WARDEN** كالبناء رقم 1 و**Fallen Angel Statue** كالبناء رقم 2. |
| `THE_GIANT_WARDEN_UNIVERSAL.mcaddon` | الحزمة الكاملة (Resource Pack + Behavior Pack مع Script API `@minecraft/server` و `@minecraft/server-ui`) لتوفير القوائم التفاعلية داخل اللعبة وفحص الحقيبة وتقدم البناء. |
| `Blueprint_Importer/import.ts` | أداة الاستيراد والتحويل وإعادة بناء المود تلقائياً من سطر الأوامر. |
| `Blueprint_Library/` | المكتبة المنظمة (مجلد مستقل لكل بناء يحتوي على `manifest.json`، `structure.mcstructure`، `materials.json`، `preview.png`، وسجل `registry.json`). |
| `backup/` | نسخة احتياطية أصلية غير معدلة لـ `THE GIANT WARDEN.holoprint.mcpack` وملف `ChDqfBXeGvARbmdz.litematic`. |
| `CONVERSION_COMPATIBILITY_REPORT.md` | تقرير التحويل والتوافق الكامل من Java `.litematic` إلى Bedrock `.mcstructure`. |
| `TEST_REPORT.md` | نتائج الاختبارات الفعلية المنفذة على جميع المتطلبات. |

---

## المكتبة الحالية (Current Blueprint Library)

1. **THE GIANT WARDEN** *(Original — Preserved Bit-for-Bit at Index 0)*
   - الأبعاد: `36 × 54 × 12` · إجمالي البلوكات: `3,802` · عدد أنواع المواد: `13`
2. **Fallen Angel Statue** *(Imported from `ChDqfBXeGvARbmdz.litematic` — Index 1)*
   - الأبعاد: `136 × 134 × 72` (إطار أصلي `144 × 144 × 80`) · إجمالي البلوكات: `19,173` · عدد أنواع المواد: `9`

---

## طريقة إضافة أي بناء جديد (Adding New Blueprints)

### الطريقة 1: عبر تطبيق الاستوديو التفاعلي (Web Studio — Port 3000)
1. شغّل الاستوديو (`npm run dev`) وافتح المتصفح.
2. اضغط **Import Build** وارفع أي ملف بناء (`.mcstructure`, `.litematic`, `.schem`, `.schematic`, `.holoprint.mcpack`, `.json`).
3. يعرض الاستوديو فوراً المعاينة ثلاثية الأبعاد الحقيقية، الأبعاد، وقائمة المواد الدقيقة.
4. يمكنك إعادة التسمية، التصنيف، الحذف، تصفح الطبقات 3D/2D، وتتبع المواد المملوكة.
5. افتح **Export Pack** لتحميل `THE_GIANT_WARDEN_UNIVERSAL.mcpack` أو `THE_GIANT_WARDEN_UNIVERSAL.mcaddon` محدثاً تلقائياً بكل بناءاتك.

### الطريقة 2: عبر أداة سطر الأوامر (`Blueprint_Importer`)
```bash
npx tsx Blueprint_Importer/import.ts path/to/castle.litematic --name "Medieval Castle" --category "Castles"
```
تقوم الأداة تلقائياً بتحليل الملف، تحويله إلى `.mcstructure` متوافق مع Bedrock، إنشاء صورة معاينة ثلاثية الأبعاد حقيقية `preview.png`، تحديث `Blueprint_Library/`، وإعادة بناء `THE_GIANT_WARDEN_UNIVERSAL.mcpack` و `THE_GIANT_WARDEN_UNIVERSAL.mcaddon`.

---

## طريقة الاستخدام داخل Minecraft Bedrock (الإصدار v4.0 — HOLO-FORGE Custom UI + حفظ دائم)

1. قم باستيراد **`THE_GIANT_WARDEN_UNIVERSAL.mcaddon`** (الموصى به).
2. فعّل **كلتا الحزمتين** في إعدادات العالم (يتطلب Minecraft Bedrock `1.21.20+` بدون الحاجة لأي تجارب Experiments):
   - **Universal Blueprint Builder [RP]** في Resource Packs
   - **Universal Blueprint Builder [BP]** في Behavior Packs
3. **الحصول على آيتم البناء الجديد (`Blueprint Builder` / `ubp:blueprint_builder`)**:
   - يُعطى لك تلقائياً في حقيبتك فور دخول العالم.
   - أو تجده في قائمة **Creative → Equipment**، أو اصنعه من **Paper + Compass**، أو بالأمر `/give @s ubp:blueprint_builder`.
4. **المميزات الخرافية في v4.0 (HOLO-FORGE)**:
   - **واجهة Custom JSON UI احترافية بالكامل (`ui/server_form.json` + `ui/hud_screen.json`)**: نوافذ زجاجية داكنة بإطارات نيون سماوية وزوايا ذهبية (`9-slice`)، شريط عنوان مضيء، زر إغلاق مخصص، أزرار مضيئة عند التمرير، و17 أيقونة بكسل آرت مصممة خصيصاً مع إطارات لعرض صور المجسمات ثلاثية الأبعاد وأيقونات بلوكات ماينكرافت الأصلية.
   - **حفظ تلقائي دائم عند الخروج من العالم + استعادة ذاتية للهولوغرام**: إذا خرجت من العالم لأي سبب (حتى لو طفت اللعبة أو أُعيد تشغيل السيرفر)، يبقى الهولوغرام بمكانه تماماً ويُحفظ تقدمك في البناء لحظياً، وبمجرد دخولك ترجع القائمة الجانبية فوراً بنفس التقدم المحفوظ، وإذا فقدت أي قطعة هولوغرام يعيد المود استدعاءها تلقائياً بمكانها وإعداداتها!
   - **هولوغرامات مستقلة متعددة**: كل لاعب يقدر يضع أكثر من هولوغرام بنفس الوقت بدون ما يختفي الأول.
   - **قائمة بلوكات حية على يمين الشاشة (بإطار زجاجي مخصص وشريط تقدم)**: تظهر فقط لصاحب الهولوغرام بأيقونات البلوكات الواضحة وعداد `الموضوع / الإجمالي` الحي + تنبيه فوري بالصوت والـ Particles عند وضع بلوكة خاطئة.
   - **بناء فوري في Creative بضغطة زر**: يبني المجسم بالكامل تلقائياً بدون طلب بلوكات حتى للمجسمات العملاقة.


