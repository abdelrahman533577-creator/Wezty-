# إعداد إشعارات WEZTY — مشروع Android

## ما يتضمنه المشروع
- إضافة `@capacitor/push-notifications` المتوافق مع Capacitor 7.
- طلب إذن إشعارات Android وتسجيل FCM token لكل حساب معتمد في `wezty_push_tokens/{uid}`.
- قواعد Firestore تقصر قراءة/تحديث كل token على الحساب صاحب UID نفسه.
- إعداد GitHub Actions لنسخ `google-services.json` إلى `android/app/` وتفعيل Google Services Gradle plugin أثناء البناء.
- إبقاء نسخة الموقع في الجذر ونسخة التطبيق المحلية في `www/index.html` متطابقتين.

## قرار معماري مهم — تصحيح 2026-12-05
الفقرة السابقة في هذا الملف كانت تقول إن `server.url` أُزيل عمداً،
وهذا غير صحيح بالنسبة للملف الحالي: `capacitor.config.json` ما زال
يحتوي على `server.url` إلى GitHub Pages، و الـ Workflow يتحقق منه.
القرار الحالي: **يبقى `server.url` كما هو**، لأن التحديث الفوري
أولوية — أي تعديل على `index.html` في GitHub يظهر في التطبيق
فوراً بدون بناء APK جديد. تسجيل توكن الإشعارات يتم بعد تسجيل
الدخول فقط عندما يكون جسر Capacitor متاحاً (`isNativePlatform`)،
وإن لم يكن متاحاً يُتخطى التسجيل بهدوء دون منع الدخول.
راجع `apps-script/README_AR.md` لطريقة الإشعارات الحالية
(Apps Script كل دقيقة، بدون Cloud Functions).

## قبل التثبيت
1. انشر قواعد `firestore.rules` في Firebase Console > Firestore Database > Rules بعد مراجعتها.
2. تأكد أن `google-services.json` يعود إلى مشروع `zozo-41d24` وحزمة `com.wezty.app`.
3. شغّل GitHub Actions workflow باسم `Build WEZTY APK`.
4. لا تثبّت APK إلا بعد نجاح البناء ومراجعة سجل GitHub Actions.
5. ثبّت النسخة الجديدة على الجهازين، وافتح التطبيق وسجّل الدخول واسمح بالإشعارات.
6. بعد تسجيل الجهازين، اختبر إرسال إشعار تجريبي قبل الاعتماد على إشعارات الرسائل واللعبة والمنتصف الليلي.

## ملاحظات
- لم يتم تأكيد نجاح البناء أو وصول الإشعارات بعد؛ ذلك يتطلب تشغيل GitHub Actions والاختبار على الجهازين.
- لا ترفع أي Service Account private key إلى المستودع. `google-services.json` هو إعداد عميل Android وليس مفتاح Service Account.
- Apps Script يفحص Firestore كل دقيقة، لذلك قد تتأخر إشعارات الرسائل واللعبة حتى دقيقة أو أكثر قليلاً.
