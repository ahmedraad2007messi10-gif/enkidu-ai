# enkidu-ai
Enkidu AI Chat App
a4

## ملفات الرسائل (R2)

الصور والفيديو والملفات المرسلة في القنوات والرسائل الخاصة تُحفظ في Cloudflare R2، في bucket اسمه `enkidu-media`، مربوط باسم `MEDIA` في `wrangler.jsonc`. يجب إنشاء الـ bucket قبل النشر وإلا يفشل النشر. أبقه خاصاً: لا تفعّل له Public access ولا نطاقاً عاماً.

## تطبيق أندرويد

مجلد `android/` غلاف بـ Capacitor يفتح الموقع المنشور مباشرة، فأي تحديث للموقع يظهر بالتطبيق بلا بناء جديد.

- **تنزيل APK:** تبويب Actions ← Build Android APK ← آخر تشغيل ناجح ← Artifacts ← `enkidu-ai.apk` (يلزم تسجيل الدخول إلى GitHub).
- **توقيع APK:** من السر `ANDROID_KEY` في Settings ← Secrets and variables ← Actions. ضياعه يعني أن كل مستخدم يحذف التطبيق قبل تثبيت نسخة جديدة، فاحتفظ بنسخة منه.
- **إشعارات التطبيق:** يفحصها التطبيق نفسه كل 15 دقيقة (`NoticesWorker.java`). أي تغيير في ملفات Java يحتاج توزيع APK جديد.
- **تغيير الأيقونة:** استبدل ملفات `ic_launcher_foreground.webp` في مجلدات `android/app/src/main/res/mipmap-*`.
- **تغيير رابط الموقع أو الاسم:** `capacitor.config.json` (واسم التطبيق الظاهر في `android/app/src/main/res/values/strings.xml`).
