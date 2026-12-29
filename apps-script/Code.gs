/**
 * WEZTY — إشعارات FCM عبر Google Apps Script (مجاني، بدون Cloud Functions)
 * ==========================================================================
 * مشروع Firebase: zozo-41d24
 * التطبيق: WEZTY — تطبيق خاص لشخصين فقط (Admin + Viewer).
 *
 * كيف يعمل:
 *  1. التطبيق (Android فقط) يسجّل توكن FCM لكل حساب في
 *     Firestore: wezty_push_tokens/{uid} — راجع setupWeztyPush() في index.html
 *     وقاعدة firestore.rules الخاصة بهذه المجموعة.
 *  2. هذا السكربت يعمل كل دقيقة (Time-driven trigger) ويفحص Firestore
 *     عبر REST API باستخدام ScriptApp.getOAuthToken() — لا يوجد أي
 *     Service Account JSON هنا، ولا يُخزَّن أي مفتاح في الكود.
 *  3. عند حدث جديد يرسل إشعار FCM HTTP v1 إلى الطرف الآخر،
 *     ما عدا الرسالة اليومية فتُرسل للطرفين:
 *     - رسالة جديدة في الشات الخاص (private_messages)
 *     - تغيير الرسالة اليومية (wezty_admin/content) أو دخول يوم جديد — للطرفين
 *     - جولة جديدة أو إجابة جديدة في لعبة "اعرفيني أكتر"
 *       (shared_games/zozo_know_game)
 *     - تسجيل قراءة رسالة النهارده (message_reads) — يُرسل للطرف
 *       الآخر اسم القارئ ورقم الرسالة ووقت تسجيل القراءة بتوقيت القاهرة
 *     - عداد قلوب وحشتيني (shared_pets/miss_you_hearts) — إشعار
 *       للطرف التاني لما العداد يزيد
 *     - رسائل افتحي لما (shared_pets/open_when_opens) — إشعار
 *       للأدمن لما وزه تفتح رسالة، فيه القسم ووقت الفتح
 *     - دخول وزه الأبلكيشن (shared_pets/app_opens) — إشعار للأدمن
 *       بالوقت كل ما وزه تفتح الأبلكيشن أو ترجعله
 *  4. منع التكرار يتم عبر PropertiesService (Script Properties):
 *     آخر رسالة شات شوهدت، وآخر hash للرسائل اليومية، وآخر حالة للعبة.
 *
 * التثبيت والاختبار: راجع apps-script/README_AR.md في نفس المجلد.
 * لا تشغّل نسختين من هذا السكربت (ولا Trigger مكرر) وإلا وصلت
 * الإشعارات مرتين.
 */

var PROJECT_ID = 'zozo-41d24';
var ADMIN_UID = 'DmbbqyG9t2SauNcV2v9LJGFXvYE3';
var VIEWER_UID = 'eKw6zaBwDXP5g6wMyhbhoUBXf2D2';
var ADMIN_NAME = 'عبدالرحمن';
var VIEWER_NAME = 'وزتي';

// بداية عدّاد الرسائل اليومية في التطبيق (new Date(2026, 11, 5) في index.html).
var DAILY_START = new Date(2026, 11, 5);
var FIRESTORE_BASE = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID + '/databases/(default)/documents';
var FCM_URL = 'https://fcm.googleapis.com/v1/projects/' + PROJECT_ID + '/messages:send';
var CHANNEL_ID = 'wezty_updates';
// قناة اهتزاز مميز لرسائل وزتي في الشات (تتنشأ في التطبيق نفسه).
var HER_CHAT_CHANNEL_ID = 'wezty_her_chat';
var LISTEN_RING_CHANNEL_ID = 'wezty_listen_ring';

function otherUid(uid) {
  return uid === ADMIN_UID ? VIEWER_UID : ADMIN_UID;
}

function displayName(uid) {
  return uid === ADMIN_UID ? ADMIN_NAME : VIEWER_NAME;
}

function props() {
  return PropertiesService.getScriptProperties();
}

function getProp(key, fallback) {
  var v = props().getProperty(key);
  return v === null || v === undefined ? fallback : v;
}

function setProp(key, value) {
  props().setProperty(key, value);
}

/** طلب HTTP موحّد إلى Google APIs بتوكن صاحب السكربت. */
function googleFetch(url, method, payload) {
  var options = {
    method: method,
    muteHttpExceptions: true,
    headers: {
      Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
      'Content-Type': 'application/json'
    }
  };
  if (payload) options.payload = JSON.stringify(payload);
  var res = UrlFetchApp.fetch(url, options);
  return { code: res.getResponseCode(), body: res.getContentText() };
}

function parseJson(text) {
  try { return JSON.parse(text); } catch (e) { return null; }
}

/** فكّ قيمة Firestore REST (stringValue / timestampValue / integerValue / arrayValue / mapValue / booleanValue). */
function fsValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return parseInt(v.integerValue, 10);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue === true;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) {
    var out = [];
    (v.arrayValue.values || []).forEach(function (item) { out.push(fsValue(item)); });
    return out;
  }
  if ('mapValue' in v) return fsFields(v.mapValue.fields || {});
  return null;
}

function fsFields(fields) {
  var out = {};
  Object.keys(fields || {}).forEach(function (k) { out[k] = fsValue(fields[k]); });
  return out;
}

/** قراءة مستند Firestore واحد. ترجع كائن الحقول أو null لو غير موجود. */
function getDocument(path) {
  var res = googleFetch(FIRESTORE_BASE + '/' + path, 'get');
  if (res.code === 404) return null;
  if (res.code !== 200) {
    Logger.log('Firestore GET ' + path + ' failed: ' + res.code + ' ' + res.body);
    return null;
  }
  var doc = parseJson(res.body);
  if (!doc || !doc.fields) return {};
  return fsFields(doc.fields);
}

/** قراءة توكن FCM لحساب معيّن. لا تطبع التوكن أبداً في السجلات. */
function getToken(uid) {
  var doc = getDocument('wezty_push_tokens/' + uid);
  if (!doc || typeof doc.token !== 'string' || !doc.token) {
    Logger.log('No FCM token for uid ' + uid + ' — افتح التطبيق على جهازه واسمح بالإشعارات، ثم تأكد من مستند wezty_push_tokens/' + uid);
    return null;
  }
  return doc.token;
}

/** إرسال إشعار FCM واحد. data بدون أي بيانات حساسة. */
function sendFcm(token, title, body, data, channelId) {
  var payload = {
    message: {
      token: token,
      notification: { title: title, body: body },
      data: data || {},
      android: {
        priority: 'high',
        notification: { channelId: channelId || CHANNEL_ID, sound: 'default' }
      }
    }
  };
  var res = googleFetch(FCM_URL, 'post', payload);
  if (res.code === 200 || res.code === 201) {
    Logger.log('FCM sent: ' + title);
    return true;
  }
  Logger.log('FCM send failed: ' + res.code + ' ' + res.body);
  return false;
}

function snippet(text, maxLen) {
  var t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length > maxLen) t = t.substring(0, maxLen - 1) + '…';
  return t;
}

function sha256Hex(text) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return digest.map(function (b) {
    var v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

function cairoDateString(date) {
  return Utilities.formatDate(date, 'Africa/Cairo', 'yyyy-MM-dd');
}

function daysSince(date, start) {
  var utcDay = function (d) {
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  };
  return utcDay(date) - utcDay(start);
}

/* ------------------------------------------------------------------ */
/* 1) الشات الخاص: private_messages                                     */
/* ------------------------------------------------------------------ */

function checkPrivateMessages() {
  var res = googleFetch(
    FIRESTORE_BASE + '/private_messages?pageSize=10&orderBy=' + encodeURIComponent('createdAt desc'),
    'get'
  );
  if (res.code !== 200) {
    Logger.log('List private_messages failed: ' + res.code + ' ' + res.body);
    return;
  }
  var list = parseJson(res.body);
  var docs = (list && list.documents) || [];
  if (!docs.length) return;

  // أول تشغيل: لا نرسل عن رسائل قديمة، نبدأ المراقبة من أحدث رسالة فقط.
  var watermark = getProp('wezty_last_private_created_at', '');
  var notified = [];
  try { notified = JSON.parse(getProp('wezty_notified_private_ids', '[]')); } catch (e) { notified = []; }

  var parsed = docs.map(function (d) {
    var fields = fsFields(d.fields || {});
    var id = String(d.name || '').split('/').pop();
    return { id: id, senderUid: fields.senderUid, text: fields.text, createdAt: fields.createdAt || '' };
  }).filter(function (m) { return m.id && m.senderUid && m.text; });

  parsed.sort(function (a, b) { return String(a.createdAt).localeCompare(String(b.createdAt)); });

  if (!watermark) {
    var latest = parsed[parsed.length - 1];
    setProp('wezty_last_private_created_at', latest.createdAt);
    setProp('wezty_notified_private_ids', JSON.stringify(parsed.map(function (m) { return m.id; }).slice(-50)));
    Logger.log('Private chat: first run, baseline set at ' + latest.createdAt + ', no old messages notified.');
    return;
  }

  var maxSeen = watermark;
  var changed = false;
  parsed.forEach(function (m) {
    if (String(m.createdAt) <= watermark) return;
    if (notified.indexOf(m.id) !== -1) return;
    var recipient = otherUid(m.senderUid);
    var token = getToken(recipient);
    var senderName = displayName(m.senderUid);
    var ok = false;
    if (token) {
      ok = sendFcm(token, 'رسالة جديدة من ' + senderName + ' 💌', snippet(m.text, 120), {
        type: 'private_message',
        messageId: m.id,
        senderUid: m.senderUid
      }, recipient === ADMIN_UID ? HER_CHAT_CHANNEL_ID : CHANNEL_ID);
    }
    if (ok || !token) {
      // لو لا يوجد توكن لا نعلّم الرسالة كمُبلَّغ عنها، لنعيد المحاولة
      // في الدقيقة التالية بعد أن يفتح الطرف الآخر التطبيق.
      if (ok) {
        notified.push(m.id);
        changed = true;
      }
    }
    if (String(m.createdAt) > maxSeen) maxSeen = String(m.createdAt);
  });

  if (changed) {
    setProp('wezty_last_private_created_at', maxSeen);
    setProp('wezty_notified_private_ids', JSON.stringify(notified.slice(-50)));
  } else if (String(maxSeen) > watermark) {
    // رسائل شوهدت لكن لم يُرسل لها إشعار (لا توكن): لا نتقدم بالـ watermark.
    Logger.log('Private chat: new messages found but recipient has no FCM token yet.');
  }
}

/* ------------------------------------------------------------------ */
/* 2) الرسالة اليومية: wezty_admin/content                             */
/* ------------------------------------------------------------------ */

function checkDailyMessage() {
  var content = getDocument('wezty_admin/content');
  if (!content || !Array.isArray(content.messages) || !content.messages.length) {
    Logger.log('Daily message: wezty_admin/content has no messages array.');
    return;
  }
  var messages = content.messages;
  var today = new Date();
  var dateKey = cairoDateString(today);
  var cairoToday = new Date(Utilities.formatDate(today, 'Africa/Cairo', 'yyyy-MM-dd') + 'T12:00:00');
  var index = Math.max(0, daysSince(cairoToday, DAILY_START)) % messages.length;
  var todaysMessage = messages[index];
  var hash = sha256Hex(JSON.stringify(messages));

  var storedHash = getProp('wezty_daily_hash', '');
  var storedDate = getProp('wezty_daily_date', '');
  var storedIndex = getProp('wezty_daily_index', '');

  if (!storedHash) {
    // أول تشغيل: ثبّت الحالة الحالية بدون إشعار عن رسائل قديمة.
    setProp('wezty_daily_hash', hash);
    setProp('wezty_daily_date', dateKey);
    setProp('wezty_daily_index', String(index));
    Logger.log('Daily message: first run, baseline set for ' + dateKey + ' (message ' + (index + 1) + '/' + messages.length + ').');
    return;
  }

  var hashChanged = hash !== storedHash;
  var dayChanged = dateKey !== storedDate;
  if (!hashChanged && !dayChanged) return;

  // أُرسل إشعار واحد فقط لكل طرف حتى لو تغيّر الـ hash واليوم معاً.
  // رسالة الساعة 12 بتظهر للطرفين، مش للـ Viewer بس.
  var reason = hashChanged ? 'تغيّرت قائمة الرسائل' : 'رسالة يوم جديد';
  var notifyKey = dateKey + '|' + hash.substring(0, 12);
  var recipients = [];
  if (getProp('wezty_daily_notified_admin', '') !== notifyKey) recipients.push(ADMIN_UID);
  if (getProp('wezty_daily_notified_viewer', '') !== notifyKey) recipients.push(VIEWER_UID);
  var allOk = true;
  recipients.forEach(function (uid) {
    var token = getToken(uid);
    if (!token) { allOk = false; return; }
    var ok = sendFcm(
      token,
      'رسالة النهارده 💗',
      'رسالة رقم ' + (index + 1) + ' من ' + messages.length + ': ' + snippet(todaysMessage, 100),
      { type: 'daily_message', date: dateKey, index: String(index), reason: hashChanged ? 'messages_changed' : 'new_day' }
    );
    if (ok) {
      setProp(uid === ADMIN_UID ? 'wezty_daily_notified_admin' : 'wezty_daily_notified_viewer', notifyKey);
    } else {
      allOk = false;
    }
  });
  // الحالة الرئيسية تتقدم بس لما الطرفين يتبعتلهم (أو يكونوا اتبعتوا قبل كده)،
  // ولو توكن طرف لسه مش موجود، هنعيد المحاولة في الدقيقة التالية من غير تكرار للي اتبعتله.
  if (allOk && getProp('wezty_daily_notified_admin', '') === notifyKey && getProp('wezty_daily_notified_viewer', '') === notifyKey) {
    setProp('wezty_daily_hash', hash);
    setProp('wezty_daily_date', dateKey);
    setProp('wezty_daily_index', String(index));
    Logger.log('Daily message notified (' + reason + ') for ' + dateKey + ' to both.');
  }
}

/* ------------------------------------------------------------------ */
/* 2ب) تسجيل قراءة رسالة النهارده: message_reads                      */
/* ------------------------------------------------------------------ */

/** عند تسجيل أحد الطرفين قراءة رسالة النهارده، يُرسل للطرف الآخر
 *  اسم القارئ ورقم الرسالة ووقت تسجيل القراءة بتوقيت القاهرة.
 *  المستندات: message_reads/{yyyy-MM-dd}_her و {yyyy-MM-dd}_me
 *  (person, messageNumber, read=true, updatedAt=serverTimestamp).
 *  أول تشغيل يثبّت قراءات النهارده الحالية بدون إشعار عنها. */
function checkReadReceipts() {
  var dateKey = cairoDateString(new Date());
  var persons = ['her', 'me'];
  var storedRaw = getProp('wezty_read_notified', '');
  var notified = [];
  var isFirstRun = !storedRaw;
  if (!isFirstRun) {
    try { notified = JSON.parse(storedRaw); } catch (e) { notified = []; }
  }
  var changed = false;
  persons.forEach(function (person) {
    var docId = dateKey + '_' + person;
    var readDoc = getDocument('message_reads/' + docId);
    if (!readDoc || readDoc.read !== true) return;
    if (notified.indexOf(docId) !== -1) return;
    if (isFirstRun) {
      // قراءة مسجلة قبل تفعيل هذه الميزة: ثبّتها بدون إشعار.
      notified.push(docId);
      changed = true;
      Logger.log('Read receipt: first run, baselined ' + docId + ' without notification.');
      return;
    }
    var readerUid = person === 'her' ? VIEWER_UID : ADMIN_UID;
    var recipient = otherUid(readerUid);
    var token = getToken(recipient);
    if (!token) return; // لا نعلّمها كمُبلَّغ عنها، لنعيد المحاولة في الدقيقة التالية.
    var readTime = '';
    if (readDoc.updatedAt) {
      try { readTime = Utilities.formatDate(new Date(readDoc.updatedAt), 'Africa/Cairo', 'h:mm a'); } catch (e) { readTime = ''; }
    }
    var msgNo = typeof readDoc.messageNumber === 'number' ? readDoc.messageNumber : '';
    var body = displayName(readerUid) + ' سجّل قراءة رسالة النهارده' +
      (msgNo ? ' (رقم ' + msgNo + ')' : '') +
      (readTime ? ' الساعة ' + readTime : '') + ' \u2764\ufe0f';
    var ok = sendFcm(token, 'قراءة رسالة النهارده \u2764\ufe0f', body, {
      type: 'daily_read',
      date: dateKey,
      person: person,
      readerUid: readerUid,
      messageNumber: String(msgNo),
      readTime: readTime
    });
    if (ok) {
      notified.push(docId);
      changed = true;
      Logger.log('Read receipt notified: ' + docId + ' at ' + readTime + '.');
    }
  });
  if (changed) setProp('wezty_read_notified', JSON.stringify(notified.slice(-100)));
}

/* ------------------------------------------------------------------ */
/* 3) لعبة "اعرفيني أكتر": shared_games/zozo_know_game                */
/* ------------------------------------------------------------------ */

function checkKnowGame() {
  var game = getDocument('shared_games/zozo_know_game');
  if (!game || !game.status) return;

  var answers = Array.isArray(game.answers) ? game.answers : [];
  var state = {
    status: game.status,
    turn: typeof game.turn === 'number' ? game.turn : 0,
    answersCount: answers.length,
    updatedAt: game.updatedAt || ''
  };
  var storedRaw = getProp('wezty_game_state', '');
  if (!storedRaw) {
    // أول تشغيل: ثبّت الحالة الحالية بدون إشعار عن جولة قديمة.
    setProp('wezty_game_state', JSON.stringify(state));
    Logger.log('Know game: first run, baseline set: ' + JSON.stringify(state));
    return;
  }
  var prev = {};
  try { prev = JSON.parse(storedRaw); } catch (e) { prev = {}; }
  if (prev.status === state.status && prev.turn === state.turn && prev.answersCount === state.answersCount) return;

  var recipient = null;
  var title = 'اعرفيني أكتر 🧩';
  var body = '';

  var isNewRound = state.status === 'active' && state.turn === 0 && state.answersCount === 0 &&
    (prev.status !== 'active' || prev.answersCount > 0);
  if (isNewRound) {
    // الدور الأول دائماً للطرف الآخر ("her" = Viewer) حسب التطبيق.
    recipient = VIEWER_UID;
    body = 'جولة جديدة بدأت — دورك تجاوبي أول سؤال 💗';
  } else if (state.answersCount > (prev.answersCount || 0)) {
    var last = answers[answers.length - 1] || {};
    var lastUid = last.who === 'عبدالرحمن' ? ADMIN_UID : VIEWER_UID;
    recipient = otherUid(lastUid);
    if (state.status === 'done') {
      body = displayName(lastUid) + ' جاوب وخلّصت الجولة! شوفوا إجابات بعض 🎉';
    } else {
      body = displayName(lastUid) + ' جاوب — دورك دلوقتي 💗';
    }
  } else {
    // تغيير آخر (مثلاً بدء جولة بعد انتهاء السابقة بدون إجابات جديدة):
    // حدّث الحالة فقط بدون إشعار.
    setProp('wezty_game_state', JSON.stringify(state));
    return;
  }

  if (!recipient) return;
  var token = getToken(recipient);
  if (!token) return; // الحالة لا تتقدم، لنعيد المحاولة في الدقيقة التالية.
  var ok = sendFcm(token, title, body, {
    type: 'know_game',
    status: state.status,
    turn: String(state.turn),
    answersCount: String(state.answersCount)
  });
  if (ok) setProp('wezty_game_state', JSON.stringify(state));
}

/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* 4) سباق المذاكرة: study_race_progress / study_race_daily            */
/* ------------------------------------------------------------------ */

var STUDY_RACE_LECTURES = [
  { id: 'imm-0', section: 'Immunology', label: 'Immunology 1' },
  { id: 'imm-1', section: 'Immunology', label: 'Immunology 2' },
  { id: 'imm-2', section: 'Immunology', label: 'Immunology 3' },
  { id: 'imm-3', section: 'Immunology', label: 'Immunology 4' },
  { id: 'imm-4', section: 'Immunology', label: 'Immunology 5' },
  { id: 'org-0', section: 'Organic', label: 'Organic 1' },
  { id: 'org-1', section: 'Organic', label: 'Organic 2' },
  { id: 'org-2', section: 'Organic', label: 'Organic 3' },
  { id: 'org-3', section: 'Organic', label: 'Organic 4' },
  { id: 'org-4', section: 'Organic', label: 'Organic 5' },
  { id: 'org-5', section: 'Organic', label: 'Organic 6' },
  { id: 'org-6', section: 'Organic', label: 'Organic 7' },
  { id: 'org-7', section: 'Organic', label: 'Organic 8' },
  { id: 'ceu-0', section: 'السيوتكس', label: 'Suspension 1' },
  { id: 'ceu-1', section: 'السيوتكس', label: 'Suspension 2' },
  { id: 'ceu-2', section: 'السيوتكس', label: 'Suspension 3' },
  { id: 'ceu-3', section: 'السيوتكس', label: 'Suspension 4' },
  { id: 'ceu-4', section: 'السيوتكس', label: 'Suspension 5' },
  { id: 'ceu-5', section: 'السيوتكس', label: 'Emulsion 1' },
  { id: 'ceu-6', section: 'السيوتكس', label: 'Incompatibility 1' },
  { id: 'ana-0', section: 'Analytical', label: 'Analytical 1' },
  { id: 'ana-1', section: 'Analytical', label: 'Analytical 2' },
  { id: 'ana-2', section: 'Analytical', label: 'Analytical 3' },
  { id: 'ana-3', section: 'Analytical', label: 'Analytical 4' },
  { id: 'ana-4', section: 'Analytical', label: 'Analytical 5' }
];
var STUDY_RACE_TOTAL = 25;

/** قراءة كل مستندات مجموعة Firestore. ترجع [{id, fields}]. */
function listCollection(path) {
  var res = googleFetch(FIRESTORE_BASE + '/' + path, 'get');
  if (res.code !== 200) {
    Logger.log('Firestore LIST ' + path + ' failed: ' + res.code + ' ' + res.body);
    return [];
  }
  var data = parseJson(res.body);
  var out = [];
  (data.documents || []).forEach(function (d) {
    var parts = String(d.name || '').split('/');
    out.push({ id: parts[parts.length - 1], fields: fsFields(d.fields || {}) });
  });
  return out;
}

function studyRaceCounts(progress) {
  var c = {};
  c[ADMIN_UID] = 0;
  c[VIEWER_UID] = 0;
  STUDY_RACE_LECTURES.forEach(function (lec) {
    var p = progress[lec.id] || {};
    if (p.adminDone === true) c[ADMIN_UID]++;
    if (p.viewerDone === true) c[VIEWER_UID]++;
  });
  return c;
}

function checkStudyRace() {
  var docs = listCollection('study_race_progress');
  var progress = {};
  docs.forEach(function (d) { progress[d.id] = d.fields; });
  var counts = studyRaceCounts(progress);

  /* 1) محاضرة خلصت: إشعار للطرف التاني. */
  var seenRaw = getProp('study_race_seen', '');
  var seen = {};
  var isFirstRun = !seenRaw;
  if (!isFirstRun) { try { seen = JSON.parse(seenRaw); } catch (e) { seen = {}; } }
  var seenChanged = false;
  [ADMIN_UID, VIEWER_UID].forEach(function (uid) {
    var key = uid === ADMIN_UID ? 'admin' : 'viewer';
    STUDY_RACE_LECTURES.forEach(function (lec) {
      var p = progress[lec.id] || {};
      if (p[key + 'Done'] !== true) return;
      var skey = lec.id + '_' + uid;
      if (seen[skey]) return;
      if (isFirstRun) { seen[skey] = true; seenChanged = true; return; }
      var recipient = otherUid(uid);
      var token = getToken(recipient);
      if (!token) return; // بدون تعليم: نعيد المحاولة في الدقيقة التالية.
      var body = displayName(uid) + ' خلصت محاضرة ' + lec.label + ' في ' + lec.section + '! انت لسه \uD83C\uDFC3';
      var ok = sendFcm(token, 'سباق المذاكرة \uD83D\uDCDa', body, { type: 'study_race', event: 'lecture_done', lectureId: lec.id, uid: uid });
      if (ok) { seen[skey] = true; seenChanged = true; }
    });
  });
  if (seenChanged) setProp('study_race_seen', JSON.stringify(seen));

  /* 2) قسم كامل خلص: إشعار للطرف التاني. */
  var sectionSeenRaw = getProp('study_race_section_seen', '');
  var sectionSeen = {};
  var sectionFirstRun = !sectionSeenRaw;
  if (!sectionFirstRun) { try { sectionSeen = JSON.parse(sectionSeenRaw); } catch (e) { sectionSeen = {}; } }
  var sectionChanged = false;
  var sections = {};
  STUDY_RACE_LECTURES.forEach(function (lec) {
    if (!sections[lec.section]) sections[lec.section] = [];
    sections[lec.section].push(lec.id);
  });
  Object.keys(sections).forEach(function (sectionName) {
    [ADMIN_UID, VIEWER_UID].forEach(function (uid) {
      var key = uid === ADMIN_UID ? 'admin' : 'viewer';
      var allDone = sections[sectionName].every(function (id) { return (progress[id] || {})[key + 'Done'] === true; });
      if (!allDone) return;
      var skey = sectionName + '_' + uid;
      if (sectionSeen[skey]) return;
      if (sectionFirstRun) { sectionSeen[skey] = true; sectionChanged = true; return; }
      var recipient = otherUid(uid);
      var token = getToken(recipient);
      if (!token) return;
      var body = displayName(uid) + ' خلصت قسم ' + sectionName + ' كله! \u2705';
      var ok = sendFcm(token, 'سباق المذاكرة \uD83D\uDCDa', body, { type: 'study_race', event: 'section_done', section: sectionName, uid: uid });
      if (ok) { sectionSeen[skey] = true; sectionChanged = true; }
    });
  });
  if (sectionChanged) setProp('study_race_section_seen', JSON.stringify(sectionSeen));

  /* 3) حد عدّى التاني في النقط: إشعار للمغلوب. */
  var leaderNow = counts[ADMIN_UID] === counts[VIEWER_UID] ? 'tie' : (counts[ADMIN_UID] > counts[VIEWER_UID] ? ADMIN_UID : VIEWER_UID);
  var prevLeader = getProp('study_race_leader', '');
  if (!prevLeader) {
    setProp('study_race_leader', leaderNow);
  } else if (prevLeader !== leaderNow) {
    var notified = true;
    if (prevLeader !== 'tie' && leaderNow !== 'tie') {
      var diff = Math.abs(counts[ADMIN_UID] - counts[VIEWER_UID]);
      var leaderToken = getToken(prevLeader);
      if (!leaderToken) {
        notified = false;
      } else {
        notified = sendFcm(leaderToken, 'سباق المذاكرة \uD83D\uDCDa', displayName(leaderNow) + ' عدّاك! بقى سابق بـ ' + diff + ' محاضرات \uD83D\uDC51', { type: 'study_race', event: 'overtake', leader: leaderNow });
      }
    }
    if (notified) setProp('study_race_leader', leaderNow);
  }

  /* 4) حد خلص كل المحاضرات وكسب السباق. */
  if (!getProp('study_race_won_uid', '')) {
    var winner = null;
    if (counts[ADMIN_UID] >= STUDY_RACE_TOTAL) winner = ADMIN_UID;
    else if (counts[VIEWER_UID] >= STUDY_RACE_TOTAL) winner = VIEWER_UID;
    if (winner) {
      var winToken = getToken(otherUid(winner));
      if (winToken) {
        var winOk = sendFcm(winToken, 'سباق المذاكرة \uD83D\uDCDa', displayName(winner) + ' خلصت كل المحاضرات وكسبت سباق المذاكرة! \uD83C\uDFC6', { type: 'study_race', event: 'race_won', uid: winner });
        if (winOk) setProp('study_race_won_uid', winner);
      }
    }
  }

  /* 5) خسران امبارح: إشعار للاتنين مرة واحدة. */
  var yesterday = cairoDateString(new Date(Date.now() - 86400000));
  var notifiedKey = 'study_loser_notified_' + yesterday;
  if (!getProp(notifiedKey, '')) {
    var daily = getDocument('study_race_daily/' + yesterday);
    if (daily && daily.loserUid) {
      var loserBody = '\uD83D\uDE02 خسران ' + yesterday + ' هو ' + displayName(daily.loserUid) + (daily.forfeit ? ' — العقاب: ' + daily.forfeit : '');
      var sent = false;
      [ADMIN_UID, VIEWER_UID].forEach(function (uid) {
        var loserToken = getToken(uid);
        if (loserToken && sendFcm(loserToken, 'خسران النهارده \uD83D\uDE02', loserBody, { type: 'study_race', event: 'daily_loser', date: yesterday, loserUid: daily.loserUid })) sent = true;
      });
      if (sent) setProp(notifiedKey, '1');
    }
  }
}

/* عداد قلوب وحشتيني: إشعار للطرف التاني لما العداد يزيد. */
function checkMissYouHearts() {
  var doc = getDocument('shared_pets/miss_you_hearts');
  if (!doc) return;
  var sides = [
    { count: Number(doc.adminCount || 0), prop: 'miss_hearts_notified_admin', to: VIEWER_UID, title: 'وحشتيني 💗', from: ADMIN_NAME + ' بعتلك' },
    { count: Number(doc.viewerCount || 0), prop: 'miss_hearts_notified_viewer', to: ADMIN_UID, title: 'وحشتني 💗', from: VIEWER_NAME + ' بعتتلك' }
  ];
  sides.forEach(function (side) {
    var notified = Number(getProp(side.prop, '0')) || 0;
    if (side.count <= notified) return;
    var token = getToken(side.to);
    if (!token) return;
    var delta = side.count - notified;
    var word = delta === 1 ? 'قلب' : delta === 2 ? 'قلبين' : delta <= 10 ? 'قلوب' : 'قلب';
    var body = side.from + ' ' + delta + ' ' + word + ' 💗 — العداد وصل ' + side.count;
    if (sendFcm(token, side.title, body, { type: 'miss_hearts', count: String(side.count) })) {
      setProp(side.prop, String(side.count));
    }
  });
}

/* رسائل افتحي لما: إشعار للأدمن لما وزه تفتح رسالة، بالقسم والوقت.
 * التطبيق يسجّل كل فتح (للحساب viewer فقط) في
 * shared_pets/open_when_opens كقائمة events، وكل حدث فيه id وemoji
 * وtitle (القسم) وopenedAtMs. منع التكرار بمعرّفات الأحداث في
 * Script Property، وأول تشغيل يثبّت الفتحات الموجودة بدون إشعار. */
function checkOpenWhenOpens() {
  var doc = getDocument('shared_pets/open_when_opens');
  var events = (doc && Array.isArray(doc.events)) ? doc.events : [];
  var storedRaw = getProp('open_when_notified_ids', '');
  var notified = [];
  if (storedRaw) {
    try { notified = JSON.parse(storedRaw); } catch (e) { notified = []; }
    if (!Array.isArray(notified)) notified = [];
  }
  var opens = events.filter(function (ev) {
    return ev && ev.id && (ev.role === 'viewer' || ev.uid === VIEWER_UID);
  });
  if (!storedRaw) {
    // أول تشغيل: ثبّت الموجود بدون إشعار (حتى لو فاضي، عشان أول
    // فتح حقيقي بعد كده يوصل إشعاره).
    setProp('open_when_notified_ids', JSON.stringify(opens.map(function (ev) { return String(ev.id); }).slice(-200)));
    Logger.log('Open-when: first run, baselined ' + opens.length + ' open(s) without notification.');
    return;
  }
  var fresh = opens.filter(function (ev) { return notified.indexOf(String(ev.id)) === -1; });
  if (!fresh.length) return;
  fresh.sort(function (a, b) { return Number(a.openedAtMs || 0) - Number(b.openedAtMs || 0); });
  var token = getToken(ADMIN_UID);
  if (!token) return; // لا نعلّمها كمُبلَّغ عنها، لنعيد المحاولة في الدقيقة التالية.
  var todayKey = cairoDateString(new Date());
  var changed = false;
  fresh.forEach(function (ev) {
    var when = new Date(Number(ev.openedAtMs || 0));
    var timeText = '';
    if (!isNaN(when.getTime()) && Number(ev.openedAtMs || 0) > 0) {
      var hour24 = Number(Utilities.formatDate(when, 'Africa/Cairo', 'H'));
      timeText = Utilities.formatDate(when, 'Africa/Cairo', 'h:mm') + ' ' + (hour24 < 12 ? 'صباحًا' : 'مساءً');
      if (cairoDateString(when) !== todayKey) {
        timeText += ' يوم ' + Utilities.formatDate(when, 'Africa/Cairo', 'd/M/yyyy');
      }
    }
    var section = ((ev.emoji || '💌') + ' ' + (ev.title || 'افتحي لما...')).trim();
    var body = 'وزه فتحت رسالة «' + section + '»' + (timeText ? ' الساعة ' + timeText : '') + ' 💌';
    var ok = sendFcm(token, 'افتحي لما 💌', body, {
      type: 'open_when_open',
      section: String(ev.title || ''),
      openedAtMs: String(ev.openedAtMs || '')
    });
    if (ok) {
      notified.push(String(ev.id));
      changed = true;
      Logger.log('Open-when open notified: ' + section + ' at ' + timeText + '.');
    }
  });
  if (changed) setProp('open_when_notified_ids', JSON.stringify(notified.slice(-200)));
}


/* نقطة الدخول + أدوات يدوية                                           */
/* ------------------------------------------------------------------ */

/** تُستدعى كل دقيقة من الـ Trigger. كل فحص معزول عن الآخر. */

function cairoTimeText(ms) {
  var when = new Date(Number(ms || 0));
  if (isNaN(when.getTime()) || Number(ms || 0) <= 0) return '';
  var hour24 = Number(Utilities.formatDate(when, 'Africa/Cairo', 'H'));
  var t = Utilities.formatDate(when, 'Africa/Cairo', 'h:mm') + ' ' + (hour24 < 12 ? 'صباحًا' : 'مساءً');
  if (cairoDateString(when) !== cairoDateString(new Date())) {
    t += ' يوم ' + Utilities.formatDate(when, 'Africa/Cairo', 'd/M/yyyy');
  }
  return t;
}

/** دخول وزه الأبلكيشن: إشعار للأدمن بالوقت، dedupe بوقت آخر دخول مُبلَّغ. */
function checkAppOpens() {
  var doc = getDocument('shared_pets/app_opens');
  if (!doc) return;
  var events = Array.isArray(doc.events) ? doc.events : [];
  var opens = events.filter(function (ev) {
    return ev && Number(ev.openedAtMs || 0) > 0;
  }).sort(function (a, b) { return Number(a.openedAtMs) - Number(b.openedAtMs); });
  var lastMs = opens.length ? Number(opens[opens.length - 1].openedAtMs)
    : Number(doc.lastOpenedAtMs || 0);
  var storedRaw = getProp('app_opens_notified_last_ms', '');
  if (!storedRaw) {
    // أول تشغيل: ثبّت آخر دخول موجود بدون إشعار.
    setProp('app_opens_notified_last_ms', String(lastMs || 0));
    Logger.log('App opens: first run, baselined lastOpenedAtMs=' + lastMs + ' without notification.');
    return;
  }
  var notifiedMs = Number(storedRaw) || 0;
  var fresh = opens.filter(function (ev) { return Number(ev.openedAtMs) > notifiedMs; });
  if (!fresh.length) {
    if (lastMs > notifiedMs && !opens.length) {
      // احتياط: مفيش events لكن lastOpenedAtMs اتقدم.
      fresh = [{ openedAtMs: lastMs }];
    } else return;
  }
  var token = getToken(ADMIN_UID);
  if (!token) return; // نعيد المحاولة الدقيقة الجاية.
  var maxNotified = notifiedMs;
  fresh.forEach(function (ev) {
    var ms = Number(ev.openedAtMs);
    var timeText = cairoTimeText(ms);
    var body = 'وزه فتحت الأبلكيشن' + (timeText ? ' الساعة ' + timeText : '') + ' 👀💗';
    if (sendFcm(token, 'وزه دخلت WEZTY 👀', body, { type: 'app_open' })) {
      if (ms > maxNotified) maxNotified = ms;
    }
  });
  if (maxNotified > notifiedMs) setProp('app_opens_notified_last_ms', String(maxNotified));
}

// Instant ping (optional web-app deploy): runs fast checks on event instead of
// waiting for the minute trigger. Rate-limited to once per 20s to protect quota.
// NOT live until deployed as a web app; minute trigger remains the fallback.
/** الخط الزمني: إشعار للطرفين في يوم كل تاريخ (بتوقيت القاهرة). */
function checkTimeline() {
  var doc = getDocument('shared_pets/timeline');
  if (!doc) return;
  var entries = Array.isArray(doc.entries) ? doc.entries : [];
  var today = cairoDateString(new Date());
  var storedRaw = getProp('timeline_notified_keys', '');
  var notified = [];
  try { notified = JSON.parse(storedRaw || '[]'); } catch (e) { notified = []; }
  if (!storedRaw) {
    // أول تشغيل: التواريخ اللي فاتت أو النهارده الموجودة أصلًا لا تُبلَّغ.
    entries.forEach(function (e) {
      if (e && e.id && String(e.date || '') <= today) {
        notified.push(e.id + '|' + e.date + '|' + ADMIN_UID);
        notified.push(e.id + '|' + e.date + '|' + VIEWER_UID);
      }
    });
    setProp('timeline_notified_keys', JSON.stringify(notified.slice(-400)));
    Logger.log('Timeline: first run, baselined ' + notified.length + ' keys without notification.');
    return;
  }
  var due = entries.filter(function (e) { return e && e.id && e.date === today && e.message; });
  if (!due.length) return;
  var changed = false;
  due.forEach(function (e) {
    [ADMIN_UID, VIEWER_UID].forEach(function (uid) {
      var key = e.id + '|' + e.date + '|' + uid;
      if (notified.indexOf(key) !== -1) return;
      var token = getToken(uid);
      if (!token) return; // نعيد المحاولة في الفحص الجاي.
      if (sendFcm(token, '📅 النهارده يوم مميز في WEZTY 💗', snippet(e.message, 180), { type: 'timeline', entryId: String(e.id) })) {
        notified.push(key); changed = true;
      }
    });
  });
  if (changed) setProp('timeline_notified_keys', JSON.stringify(notified.slice(-400)));
}


/** تفاعلات الشات: إشعار للطرف التاني لما حد يعمل/يغيّر تفاعل على رسالة.
 *  فحص سريع كل دقيقة، لكن خفيف على الكوتا: أحدث 5 تفاعلات من كل طرف بس
 *  (ترتيب بحقل وقت التفاعل)، ومنع تكرار بمفتاح رسالة+فاعل+إيموجي+وقت.
 *  أول تشغيل بيأسس التفاعلات الموجودة من غير إزعاج، وشيل التفاعل ما بيبعتش. */
function checkChatReactions() {
  var sides = [
    { emojiField: 'reactionAdmin', atField: 'reactionAdminAtMs', actor: ADMIN_UID },
    { emojiField: 'reactionViewer', atField: 'reactionViewerAtMs', actor: VIEWER_UID }
  ];
  var events = [];
  sides.forEach(function (side) {
    var res = googleFetch(
      FIRESTORE_BASE + '/private_messages?pageSize=5&orderBy=' + encodeURIComponent(side.atField + ' desc'),
      'get'
    );
    if (res.code !== 200) {
      Logger.log('List chat reactions (' + side.atField + ') failed: ' + res.code + ' ' + res.body);
      return;
    }
    var docs = (parseJson(res.body) || {}).documents || [];
    docs.forEach(function (d) {
      var f = fsFields(d.fields || {});
      var emoji = f[side.emojiField];
      var atMs = f[side.atField];
      if (!emoji || !atMs) return; // شيل التفاعل (emoji فاضي) ما بيبعتش إشعار.
      events.push({
        id: String(d.name || '').split('/').pop(),
        actor: side.actor,
        emoji: emoji,
        atMs: atMs,
        text: f.text || ''
      });
    });
  });
  if (!events.length) return;
  events.sort(function (a, b) { return a.atMs - b.atMs; });

  var storedRaw = getProp('chat_reaction_notified_keys', '');
  var notified = [];
  try { notified = JSON.parse(storedRaw || '[]'); } catch (e) { notified = []; }
  var keyOf = function (e) { return e.id + '|' + e.actor + '|' + e.emoji + '|' + e.atMs; };

  if (!storedRaw) {
    setProp('chat_reaction_notified_keys', JSON.stringify(events.map(keyOf).slice(-100)));
    Logger.log('Chat reactions: first run, baselined ' + events.length + ' reactions without notification.');
    return;
  }

  var changed = false;
  events.forEach(function (e) {
    var key = keyOf(e);
    if (notified.indexOf(key) !== -1) return;
    var token = getToken(otherUid(e.actor));
    if (!token) return; // نعيد المحاولة في الفحص الجاي.
    var title = displayName(e.actor) + (e.actor === ADMIN_UID ? ' عمل ' : ' عملت ') + e.emoji + ' على رسالتك';
    if (sendFcm(token, title, snippet(e.text, 120), { type: 'chat_reaction', messageId: e.id, emoji: e.emoji })) {
      notified.push(key);
      changed = true;
    }
  });
  if (changed) setProp('chat_reaction_notified_keys', JSON.stringify(notified.slice(-100)));
}


function doPost(e) {
  var props = PropertiesService.getScriptProperties();
  var now = Date.now();
  var last = Number(props.getProperty('instant_ping_last_ms') || 0);
  if (now - last < 20000) return ContentService.createTextOutput('rate-limited');
  props.setProperty('instant_ping_last_ms', String(now));
  try { checkCallSignal(); } catch (err) {}
  try { checkListenInvite(); } catch (err) {}
  try { checkDomino(); } catch (err) {}
  try { checkPrivateMessages(); } catch (err) {}
  try { checkChatReactions(); } catch (err) {}
  try { checkReadReceipts(); } catch (err) {}
  try { checkAppOpens(); } catch (err) {}
  return ContentService.createTextOutput('ok');
}

function checkWeztyNotifications() {
  // Quota tiers (Spark 50k reads/day): fast checks every minute,
  // slow checks every 5 minutes. Private list 25->10.
  var slow = (new Date().getMinutes() % 5 === 0);
  try { checkCallSignal(); } catch (e) { Logger.log('checkCallSignal error: ' + e); }
  try { checkListenInvite(); } catch (e) { Logger.log('checkListenInvite error: ' + e); }
  try { checkDomino(); } catch (e) { Logger.log('checkDomino error: ' + e); }
  try { checkPrivateMessages(); } catch (e) { Logger.log('checkPrivateMessages error: ' + e); }
  try { checkChatReactions(); } catch (e) { Logger.log('checkChatReactions error: ' + e); }
  try { checkReadReceipts(); } catch (e) { Logger.log('checkReadReceipts error: ' + e); }
  try { checkAppOpens(); } catch (e) { Logger.log('checkAppOpens error: ' + e); }
  try { checkDailyMessage(); } catch (e) { Logger.log('checkDailyMessage error: ' + e); }
  if (!slow) return;
  try { checkKnowGame(); } catch (e) { Logger.log('checkKnowGame error: ' + e); }
  try { checkStudyRace(); } catch (e) { Logger.log('checkStudyRace error: ' + e); }
  try { checkMissYouHearts(); } catch (e) { Logger.log('checkMissYouHearts error: ' + e); }
  try { checkOpenWhenOpens(); } catch (e) { Logger.log('checkOpenWhenOpens error: ' + e); }
  try { checkTimeline(); } catch (e) { Logger.log('checkTimeline error: ' + e); }
}

/** إرسال إشعار تجريبي إلى Viewer. شغّلها يدوياً من محرر Apps Script. */
function sendTestNotification() {
  sendTestNotificationTo(VIEWER_UID);
}

/** إرسال إشعار تجريبي إلى Admin. شغّلها يدوياً من محرر Apps Script. */
function sendTestNotificationToAdmin() {
  sendTestNotificationTo(ADMIN_UID);
}

function sendTestNotificationTo(uid) {
  var token = getToken(uid);
  if (!token) {
    Logger.log('Test: no token for ' + uid);
    return;
  }
  var ok = sendFcm(token, 'WEZTY — اختبار الإشعارات 💗', 'لو وصلتك دي، الإشعارات شغالة.', { type: 'test' });
  Logger.log('Test notification to ' + uid + ': ' + (ok ? 'sent' : 'failed'));
}

/**
 * إنشاء Trigger كل دقيقة (بديل لإنشائه من واجهة Triggers).
 * شغّلها مرة واحدة فقط؛ تحذف أي Trigger سابق لنفس الدالة أولاً.
 */
function createMinuteTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'checkWeztyNotifications') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('checkWeztyNotifications').timeBased().everyMinutes(1).create();
  Logger.log('Minute trigger created for checkWeztyNotifications.');
}

/** مسح حالة منع التكرار (للاختبار فقط). بعدها ستُعامل الرسائل الحالية كقديمة ولن يُرسل عنها. */
function resetWeztyState() {
  ['wezty_last_private_created_at', 'wezty_notified_private_ids', 'wezty_daily_hash', 'wezty_daily_date', 'wezty_daily_index', 'wezty_daily_notified_admin', 'wezty_daily_notified_viewer', 'wezty_game_state', 'wezty_read_notified', 'study_race_seen', 'study_race_section_seen', 'study_race_leader', 'study_race_won_uid', 'miss_hearts_notified_admin', 'miss_hearts_notified_viewer', 'open_when_notified_ids', 'app_opens_notified_last_ms', 'timeline_notified_keys', 'chat_reaction_notified_keys', 'wezty_listen_notified_at', 'domino_notified_key']
    .forEach(function (k) { props().deleteProperty(k); });
  Logger.log('WEZTY dedupe state cleared.');
}

/** إشعار مكالمة واردة: لما حالة المكالمة ringing نبعت للطرف التاني. */
function checkCallSignal() {
  var doc = getDocument('shared_pets/call_signal');
  if (!doc || doc.state !== 'ringing' || !doc.caller) return;
  var at = Number(doc.at || 0);
  if (!at || Date.now() - at > 60000) return;
  var seenKey = 'wezty_call_notified_at';
  if (String(getProp(seenKey, '')) === String(at)) return;
  var recipient = doc.caller === 'admin' ? VIEWER_UID : ADMIN_UID;
  var token = getToken(recipient);
  if (!token) return;
  var callerName = doc.caller === 'admin' ? ADMIN_NAME : VIEWER_NAME;
  var ok = sendFcm(token, '📞 ' + callerName + ' بيتصل بيك في WEZTY',
    'افتح الأبلكيشن ورد على المكالمة 💗',
    { type: 'voice_call', caller: String(doc.caller) },
    recipient === ADMIN_UID ? HER_CHAT_CHANNEL_ID : CHANNEL_ID);
  if (ok) setProp(seenKey, String(at));
}


/** إشعار رنين نسمع سوا: نغمة تليفون + اهتزاز، دوسة تفتح وتقبل. */
function checkListenInvite() {
  var doc = getDocument('shared_pets/listen_invite');
  if (!doc || doc.state !== 'ringing' || !doc.from) return;
  var at = Number(doc.at || 0);
  if (!at || Date.now() - at > 60000) return;
  var seenKey = 'wezty_listen_notified_at';
  if (String(getProp(seenKey, '')) === String(at)) return;
  var recipient = doc.from === 'admin' ? VIEWER_UID : ADMIN_UID;
  var token = getToken(recipient);
  if (!token) return;
  var fromName = doc.from === 'admin' ? ADMIN_NAME : VIEWER_NAME;
  var ok = sendFcm(token, '🎧 ' + fromName + ' عايز تسمعوا سوا',
    'افتح WEZTY ودوس يلا نسمع 💗',
    { type: 'listen_invite', from: String(doc.from) },
    LISTEN_RING_CHANNEL_ID);
  if (ok) setProp(seenKey, String(at));
}


/** إشعار الدومينو: لما حركة تخلّي الدور على الطرف التاني، أو جولة
 *  جديدة تبدأ، أو جولة تخلص. الحالة في shared_pets/domino وكل حركة
 *  ليها moveSeq بيزيد على طول (حتى عبر الجولات). منع التكرار بمفتاح
 *  roundId:moveSeq في Script Property، وأول تشغيل يثبّت الحركة
 *  الموجودة بدون إشعار. السحب من الكومة مش بيبعت إشعار (الدور لسه
 *  عند نفس اللاعب) لكنه بيعلّم المفتاح كمُبلَّغ عشان ما يتعادش. */
function checkDomino() {
  var doc = getDocument('shared_pets/domino');
  if (!doc || !doc.lastMove || !doc.lastMove.by) return;
  var key = String(doc.roundId || '') + ':' + String(doc.moveSeq || 0);
  var seenKey = 'domino_notified_key';
  var seen = getProp(seenKey, '');
  if (!seen) {
    setProp(seenKey, key);
    Logger.log('Domino: first run, baselined ' + key + ' without notification.');
    return;
  }
  if (seen === key) return;
  var lm = doc.lastMove;
  var byUid = lm.by === 'admin' ? ADMIN_UID : VIEWER_UID;
  var byName = lm.by === 'admin' ? ADMIN_NAME : VIEWER_NAME;
  var female = lm.by === 'viewer';
  var recipient = null;
  var title = 'الدومينو 🎲';
  var body = '';
  var scores = doc.scores || {};
  var scoreText = 'الماتش: ' + ADMIN_NAME + ' ' + Number(scores.admin || 0)
    + ' — ' + Number(scores.viewer || 0) + ' ' + VIEWER_NAME;
  if (doc.phase === 'roundOver') {
    recipient = otherUid(byUid);
    if (doc.winner === 'tie') {
      body = 'اتقفلت جولة الدومينو وتعادلتوا 🤝 ' + scoreText + ' — العبوا جولة كمان 🎲';
    } else {
      var winnerName = doc.winner === 'admin' ? ADMIN_NAME : VIEWER_NAME;
      body = (doc.winReason === 'blocked' ? 'اتقفلت الجولة 🔒 ' : '')
        + winnerName + (doc.winner === 'viewer' ? ' كسبت' : ' كسب')
        + ' جولة الدومينو وخد' + (doc.winner === 'viewer' ? 'ت' : '') + ' '
        + Number(doc.roundPoints || 0) + ' نقطة 🏆 ' + scoreText;
    }
  } else if (lm.type === 'deal') {
    recipient = otherUid(byUid);
    var starterName = doc.starter === 'admin' ? ADMIN_NAME : VIEWER_NAME;
    body = byName + (female ? ' بدأت' : ' بدأ') + ' جولة دومينو جديدة 🎲 '
      + starterName + (doc.starter === 'viewer' ? ' هتبدأ' : ' هيبدأ') + ' اللعب. ' + scoreText;
  } else if ((lm.type === 'play' || lm.type === 'pass') && doc.turn && doc.turn !== lm.by) {
    recipient = doc.turn === 'admin' ? ADMIN_UID : VIEWER_UID;
    if (lm.type === 'play' && lm.tile) {
      var tileText = Array.isArray(lm.tile) ? lm.tile[0] + '|' + lm.tile[1]
        : String(lm.tile).replace('-', '|');
      body = byName + (female ? ' لعبت ' : ' لعب ') + tileText
        + ' — دورك في الدومينو 🎲';
    } else {
      body = byName + (female ? ' عدّت' : ' عدّى') + ' الدور في الدومينو — دورك 🎲';
    }
  } else {
    // سحب من الكومة أو حركة مش محتاجة إشعار: علّمها وخلاص.
    setProp(seenKey, key);
    return;
  }
  var token = getToken(recipient);
  if (!token) return; // لا نعلّمها كمُبلَّغ عنها، لنعيد المحاولة في الدقيقة التالية.
  var ok = sendFcm(token, title, body, {
    type: 'domino',
    roundId: String(doc.roundId || ''),
    moveSeq: String(doc.moveSeq || 0)
  }, recipient === ADMIN_UID ? HER_CHAT_CHANNEL_ID : CHANNEL_ID);
  if (ok) setProp(seenKey, key);
}
