# enkidu-ai
Enkidu AI Chat App
a4

## ملفات الرسائل (KV)

الصور والفيديو والملفات المرسلة في القنوات والرسائل الخاصة تُحفظ في Cloudflare KV، في مساحة اسمها `enkidu-ai-media` مربوطة باسم `MEDIA`. ينشئها النشر الأول وحده، فلا تنشئها يدوياً بالاسم نفسه وإلا يفشل النشر.

الخطة المجانية حدها 1GB، لذلك يتوقف الرفع عند 900MB لكل التطبيق (`MEDIA_SPACE` في `worker.js`).

## تطبيق أندرويد

مجلد `android/` غلاف بـ Capacitor يفتح الموقع المنشور مباشرة، فأي تحديث للموقع يظهر بالتطبيق بلا بناء جديد.

- **تنزيل APK:** تبويب Actions ← Build Android APK ← آخر تشغيل ناجح ← Artifacts ← `enkidu-ai.apk` (يلزم تسجيل الدخول إلى GitHub).
- **توقيع APK:** من السر `ANDROID_KEY` في Settings ← Secrets and variables ← Actions. ضياعه يعني أن كل مستخدم يحذف التطبيق قبل تثبيت نسخة جديدة، فاحتفظ بنسخة منه.
- **إشعارات التطبيق:** يفحصها التطبيق نفسه كل 15 دقيقة (`NoticesWorker.java`). أي تغيير في ملفات Java يحتاج توزيع APK جديد.
- **تغيير الأيقونة:** استبدل ملفات `ic_launcher_foreground.webp` في مجلدات `android/app/src/main/res/mipmap-*`.
- **تغيير رابط الموقع أو الاسم:** `capacitor.config.json` (واسم التطبيق الظاهر في `android/app/src/main/res/values/strings.xml`).
