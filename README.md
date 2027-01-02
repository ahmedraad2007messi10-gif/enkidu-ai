# enkidu-ai
Enkidu AI Chat App
a4

## تطبيق أندرويد

مجلد `android/` غلاف بـ Capacitor يفتح الموقع المنشور مباشرة، فأي تحديث للموقع يظهر بالتطبيق بلا بناء جديد.

- **تنزيل APK:** تبويب Actions ← Build Android APK ← آخر تشغيل ناجح ← Artifacts ← `enkidu-ai.apk` (يلزم تسجيل الدخول إلى GitHub).
- **تغيير الأيقونة:** استبدل `android/app/src/main/res/drawable/ic_launcher_foreground.xml`، ولون الخلفية في `android/app/src/main/res/values/ic_launcher_background.xml`.
- **تغيير رابط الموقع أو الاسم:** `capacitor.config.json` (واسم التطبيق الظاهر في `android/app/src/main/res/values/strings.xml`).
