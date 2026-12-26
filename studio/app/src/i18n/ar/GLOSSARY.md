# Arabic words: glossary and rules

Shawarma in Arabic is written in natural Saudi "white" dialect for the app and the site (understood
across the Gulf, not heavy slang), and in simple formal Arabic for the Terms and the Privacy policy. Short, plain
sentences. Second person, masculine singular imperative (the usual Saudi UI form): «اكتب»، «اسمع»، «سوّ».

## Hard rules

- "track" is «لحن» (plural «ألحان»). "beat" is «إيقاع» where it reads better. **Never «أغنية»** or any of its
  forms (أغاني، أغنيتك، أغنيتي، الأغنية …): a test fails on them.
- Never «بدون حقوق» / «خالية من الحقوق» (royalty-free).
- Never name the music engine (the pattern language behind the code). Say «لغة أنماط» or «الكود».
- No server, hosting, country or IP details. On the Privacy page the host is «مزوّد الاستضافة لدينا» ("our hosting provider"), never its name. Do not name people.
- **The brand in Arabic text is «شاورما»**. The logo, the `<title>` suffix (« · Shawarma») and
  English stay "Shawarma". A test fails on Latin "Shawarma" inside an Arabic sentence.
- Keep in Latin: code, sound names in code (`darbuka_doum`, `gm_flute`), tool names (`make_song`), keyboard keys
  (Ctrl, ⌘, Enter, Space, Esc), file formats (WAV, MP3, MIDI, JSON), units (BPM, MB), and other brand names:
  Pro, Suno, Udio, Claude, ChatGPT, Cursor, MCP, API, TikTok, YouTube, D&D, Polar, Google, GitHub.
- Keep every `{name}` placeholder and every `<tag>…</tag>` exactly as in English (same names, same tags; you may
  move them inside the sentence).
- Western digits (0–9) only, never ٠–٩.
- Arabic punctuation: «،» comma, «؟» question mark, «؛» semicolon. Quotes «…». Keep "…" for "loading…".
- Where a count appears (`{count}`), give the forms Intl.PluralRules('ar') needs:
  `{ zero, one, two, few, many, other }`. `few` is 3–10, `many` is 11–99, `other` is 100+ and fractions.
  Example for tracks:
  `{ zero: 'ما فيه ألحان', one: 'لحن واحد', two: 'لحنين', few: '{count} ألحان', many: '{count} لحن', other: '{count} لحن' }`
  At least one form must keep `{count}`.

## Written fresh, not translated

The Arabic is not a key-for-key translation of the English. Write it from the idea: a string may change its order,
its image or its length to sound like a Saudi friend talking, as long as the facts (prices, limits, numbers) stay the
same. If the Arabic keeps the English word order, the colon and the metaphor, rewrite it. Translate buttons,
errors and numbers; write headlines, the home page, emails and the Made-for pages fresh. Drop «حقك» where Saudi
speech drops it («اوصف الفيديو», not «اوصف الفيديو حقك»).

## Bidi: Latin inside Arabic (a test checks these)

- Never start an Arabic line, heading or `<title>` with a Latin word: «باقة Pro…», not «Pro يضيف…»;
  «موسيقى لوكيلك عبر MCP · Shawarma», not «API موسيقى…».
- Never glue «و» «بـ» «لـ» «فـ» to a Latin word: «WAV و MP3»، «لـ TikTok»، «بـ Google».
- No "Latin word + colon" heading in Arabic («بديل Udio: …» → «تدوّر بديل لـ Udio؟ …»).
- Prices: «12$»، «بـ{month}».

## Tone (the app and the site)

Natural Saudi words where they fit, not forced: «وش» (what), «تبغى» (want), «الحين» (now), «سوّ» (make/do),
«شوي» (a bit), «مرة ثانية» (again), «خلّ» (let). Buttons are short verbs. Errors say what happened and what to do,
calmly: «ما قدرنا نحفظ. جرّب مرة ثانية.» No office MSA in the UI, the site or emails (fine in legal): «يُرجى»،
«قم بـ»، «لاحقًا»، «صالح لمدة»، «يتولّى»، «تعتمد / اعتمده»، «صناعة»، «إذا انطبقت». No literary MSA either («نُزُل»).
A test fails on them outside the Terms and Privacy.

## The word list: one name per thing (the single source; copy.test.ts enforces it)

Read this before wording anything, in either language.

| Thing | English: use | English: avoid | Arabic: use | Arabic: avoid |
|---|---|---|---|---|
| what you make | **track**; **beat** (drums, casual) | song, sketch, scratch buffer | **لحن / ألحان**؛ **إيقاع** | أغنية، مسودة، مقطوعة |
| the AI, as a place | **the chat** ("type it in the chat") | the assistant, composer, Chat vs chat | **الشات** | المساعد، الدردشة |
| the AI, as who acts | **Shawarma** ("Shawarma changed the drums") | the AI (in UI) | **شاورما** | «آلة شاورما» (reads as the meat grill; "made by Shawarma's machine" is «سوّاه شاورما») |
| a piece of a track | **part** (drums, bass, melody) | layer, stem, expression, pattern (outside Learn) | **جزء** (الطبول، الباص، النغمة) | طبقة، تعبير، نمط (outside Learn) |
| a stretch in time | **section** (intro, drop, ending) | | **مقطع** | |
| repeating | "plays on repeat", "keeps playing" | "on a loop", "the loop" | «يعيد نفسه»، «يكمّل» | «بلا توقف» |
| accept a change | **Keep** | accept, Keep it | **خلّه** (button; «خلّها كلها» for "Keep all": the changes)، «احتفظ» in sentences | اعتمده، اقبله |
| undo a change | **Undo** | Reject, Revert | **تراجع** | ارفض |
| a saved state | **version** | save point, sketch | **نسخة** | مسودة |
| the editing screen | **the editor**; "the code" for the code | studio, track editor | **المحرر**؛ **الكود** | الاستوديو |
| sounds | **sounds**; Arabic instruments by name | samples (except upload), kit | **أصوات**؛ دربوكة، عود، ناي، رق | |
| getting audio files | **download** (MP3, WAV) | export, render | **نزّل** | صدّر، تصدير |
| paid AI use | "changes in the chat", "this month's chat use" | allowance, "share" | «تعديلات الشات»، «استخدام الشات هالشهر» | رصيد (vague) |
| the slow, careful AI mode | **Careful mode** | Think deeper | **وضع الدقة** | فكّر أعمق، تفكير أعمق |
| what you write to it | **a change** ("Type a change, like “more bass”") | prompt, message (in UI) | **تعديل** («اكتب تعديل، مثل «زيد الباص»») | |
| the app itself, offline | "You're offline" | server, runtime, hosted | «النت فاصل» | الخادم، المشغّل (for runtime) |

"project" stays only where it is a real container (storage and plan limits: "3 projects"). "assistant" stays only
in the Terms, where it is the legal name of the AI feature. The Learn guides and the Developers pages may use
the music-code words (layer, pattern, loop, expression, runtime) because they teach the code.

### Other words

| English | Arabic |
|---|---|
| your track / my tracks | لحنك / ألحاني |
| new track | لحن جديد |
| Make my track | سوّ لحني |
| melody, lead line | النغمة (never «لحن» for melody) |
| drums / bass / chords | الطبول / الباص / الكوردات |
| sample (audio file you upload) | عيّنة صوتية |
| tempo | السرعة (BPM) |
| key (of a track) / level (of a part) | المفتاح (أوطى / أعلى) / المستوى |
| play / stop / pause | شغّل / وقّف / إيقاف مؤقت |
| template | قالب |
| share / link | شارك / رابط |
| upload | ارفع (رفع) |
| save / delete / rename | احفظ / احذف / غيّر الاسم |
| cancel / close / redo | إلغاء / إغلاق / إعادة |
| settings / account | الإعدادات / الحساب |
| sign in / sign out | تسجيل الدخول (button: سجّل دخولك) / تسجيل الخروج |
| email (UI) / email (legal) | الإيميل / البريد الإلكتروني |
| code (sign-in code) | رمز الدخول |
| free / free trial | ببلاش، مجاني / تجربة مجانية |
| plan / subscription / billing | الباقة / الاشتراك / الدفع والفواتير |
| a month / a year | بالشهر / بالسنة |
| pricing | الأسعار |
| learn (the menu item: Learn the code) / guide / tutorial / cheat sheet | تعلّم (في القائمة: تعلّم الكود) / دليل / الدرس الأول / الدليل المختصر |
| developers / API key | المطوّرين / مفتاح API |
| contact | تواصل معنا |
| Terms / Privacy | الشروط / الخصوصية |
| dark mode / light | الوضع الداكن / الفاتح |
| Loading… | جاري التحميل… |
| Something went wrong | صار خطأ |
| Try again | جرّب مرة ثانية |
| You own what you make | اللي تسويه لك |

## Arabic sounds (lead with them where it fits)

The library really has: darbuka «دربوكة» (doum, tek, ka, slap), riq «رق», oud «عود», ney «ناي», and melodies in
maqam scales «مقامات» such as Hijaz «حجاز», with rhythms like maqsum «المقسوم». Say "many Arabic sounds", never
"the only tool".

## Genres and words that stay as Arabic loanwords

lo-fi «لوفاي»، house «هاوس»، synthwave «سينث ويف»، chiptune «تشيب تيون»، ambient «أمبينت»، boss fight «معركة الوحش الأخير» (never «زعيم»: a word-for-word "boss"; never «البوس»: written, it reads as kissing; 2026-12-03).
